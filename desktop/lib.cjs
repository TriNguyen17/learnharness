// Hàm thuần cho tiến trình chính của Electron; tách riêng để test được bằng vitest.
const path = require("node:path").win32;

/** Tham số wsl.exe để bật server LearnHarness trong distro. */
function serveArgs(c) {
  return ["-d", c.distro, "--", "bash", `${c.repo}/scripts/serve.sh`, String(c.port), c.node];
}

/** Đường dẫn chrome.exe (chỉ Chrome, không dùng Edge); null nếu chưa cài. */
function chromePath(env, exists) {
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean);
  for (const r of roots) {
    const p = path.join(r, "Google", "Chrome", "Application", "chrome.exe");
    if (exists(p)) return p;
  }
  return null;
}

/** Cửa sổ Chrome nhỏ chỉ để nghe giọng nói, hồ sơ riêng để nhớ quyền micro. */
function chromeArgs(url, profile) {
  return [`--app=${url}`, `--user-data-dir=${profile}`, "--window-size=460,360", "--no-first-run", "--no-default-browser-check"];
}

/**
 * Link mở bằng ứng dụng ngoài: http(s) ra ngoài app (trình duyệt mặc định), và obsidian://open?… (mở note trong Obsidian).
 * Không cho các giao thức khác (file:, ms-…:), vì shell.openExternal chạy được cả chương trình trên máy.
 */
function isExternal(url, base) {
  try {
    const u = new URL(url);
    if (u.protocol === "obsidian:") return u.host === "open" && u.searchParams.has("file");
    return (u.protocol === "http:" || u.protocol === "https:") && u.origin !== new URL(base).origin;
  } catch {
    return false;
  }
}

/** Trang của chính app (cùng origin với server). So origin, không so tiền tố chuỗi: "http://127.0.0.1:4321@evil.example" không phải app. */
function isAppUrl(url, base) {
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

/**
 * Báo server tắt rồi chờ nó thoát hẳn (lượt AI đang chạy được lưu, note Obsidian ghi xong), tối đa waitMs.
 * Electron thoát sớm hơn thì Windows dừng luôn wsl.exe con, có thể cắt ngang lúc server đang lưu.
 * Trả true khi server đã tắt.
 */
async function stopServer(base, f = fetch, { waitMs = 4000, everyMs = 150 } = {}) {
  const ok = await f(`${base}/api/shutdown`, { method: "POST", signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
  if (!ok) return false;
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, everyMs));
    const alive = await f(`${base}/api/health`, { signal: AbortSignal.timeout(500) }).then(() => true, () => false);
    if (!alive) return true;
  }
  return false;
}

/**
 * Khóa mạng của cửa sổ app: trang chỉ nói chuyện với server của app (127.0.0.1:port); việc cần Internet (AI, tìm nguồn,
 * kiểm link) do server làm, link ngoài mở bằng trình duyệt mặc định. Demo do AI viết chạy trong iframe sandbox, nhưng
 * CSP không chặn được WebRTC (gói STUN qua UDP, TURN qua TCP mang dữ liệu trong tên đăng nhập), kể cả khi demo tự tạo
 * khung con. Nên khóa ở tầng trình duyệt (phải gọi trước khi app sẵn sàng):
 * - mọi kết nối đi qua một proxy không có thật nên thất bại, trừ server của app. `<-loopback>` bỏ luật mặc định cho
 *   mọi địa chỉ loopback đi thẳng, để demo không chạm được dịch vụ khác trên máy này qua TURN;
 * - không phân giải tên miền nào, nên không có truy vấn DNS nào rời máy: tên miền do demo đặt (trong dns-prefetch hay
 *   tên máy chủ TURN) cũng mang được dữ liệu;
 * - WebRTC không được gửi UDP ngoài proxy.
 */
const DEAD_PROXY = "http://127.0.0.1:9";
const WEBRTC_POLICY = "disable_non_proxied_udp";
function lockRendererNetwork(app, port) {
  app.commandLine.appendSwitch("proxy-server", DEAD_PROXY);
  app.commandLine.appendSwitch("proxy-bypass-list", `<-loopback>;127.0.0.1:${port}`);
  app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
  app.on("web-contents-created", (_e, wc) => wc.setWebRTCIPHandlingPolicy(WEBRTC_POLICY));
}

/**
 * Nghe giọng nói qua cửa sổ Chrome, mỗi lúc một phiên. create() tạo vé nghe trên server và trả id; cancel(id) hủy vé
 * (cửa sổ Chrome thấy vé bị hủy thì tự đóng); listen(wait) chờ chữ qua wait(id), là hàm mở Chrome và hỏi server.
 * Phiên giữ chỗ ngay từ lúc bắt đầu tạo vé chứ không đợi có id. Nhờ vậy, trong lúc vé đang được tạo, bấm micro ở ô khác
 * bị từ chối, còn hủy (bấm lại micro, rời trang, gửi bài) vẫn có hiệu lực: vé vừa tạo bị hủy luôn, Chrome không mở.
 */
function voiceSessions({ create, cancel }) {
  let cur = null;
  return {
    async listen(wait) {
      if (cur) throw new Error("Đang nghe ở một cửa sổ khác.");
      const me = (cur = { id: null, cancelled: false });
      try {
        me.id = await create();
        if (me.cancelled) {
          await cancel(me.id);
          return null;
        }
        return await wait(me.id);
      } finally {
        cur = null;
      }
    },
    async cancel() {
      if (!cur) return;
      cur.cancelled = true;
      if (cur.id) await cancel(cur.id);
    },
  };
}

/**
 * Bật server nếu chưa có, chờ tới khi nó trả lời (tối đa tries lần thử, mỗi lần cách 500 ms). probe(): "up" (trả 200),
 * "starting" (server đang khởi động: trả 503), "down" (không ai trả lời). Server đang khởi động thì chỉ chờ, không bật thêm
 * một server (server thêm đó bị khóa dữ liệu từ chối và thoát, làm launcher tưởng là không lên được). Server vừa bật thoát
 * sớm (Node hỏng, distro mất, khóa dữ liệu) mà vẫn không ai trả lời thì báo lỗi ngay, không chờ hết giờ.
 */
/**
 * Trạng thái server theo /api/health: "up" chỉ khi đúng LearnHarness có giao diện; trả lời 200 mà không phải vậy (server dev
 * không phục vụ giao diện, chương trình khác chiếm cổng) là "foreign"; 503 là đang khởi động; còn lại "down".
 */
function healthState(status, json) {
  if (status === 200) {
    if (json && json.app === "learnharness") return json.ui ? "up" : "foreign";
    // Server LearnHarness bản cũ (chỉ trả { ok: true }) vẫn là server của app.
    return json && json.ok === true && !("app" in json) ? "up" : "foreign";
  }
  return status === 503 ? "starting" : "down";
}

/**
 * App desktop được tắt server khi đóng chỉ khi server tự báo là do launcher của app bật (desktop: true). Server bản cũ (không
 * báo) có thể do người học tự chạy từ terminal: dùng được nhưng không tắt nó.
 */
function ownsFrom(json) {
  return !!json && json.app === "learnharness" && json.desktop === true;
}

async function ensureServer({ probe, start, sleep, tries = 90 }) {
  let state = await probe();
  if (state === "up") return true;
  // Cổng đã có server khác: không bật thêm (sẽ không mở được cổng), báo lỗi ngay.
  if (state === "foreign") return false;
  const child = state === "down" ? start() : null;
  for (let i = 0; i < tries; i++) {
    await sleep(500);
    state = await probe();
    if (state === "up") return true;
    if (child?.exited() && state === "down") return false;
  }
  return false;
}

module.exports = { ensureServer, healthState, ownsFrom, serveArgs, chromePath, chromeArgs, isExternal, isAppUrl, stopServer, lockRendererNetwork, voiceSessions };
