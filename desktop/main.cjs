// LearnHarness desktop: cửa sổ Electron riêng, tự bật server trong WSL, đóng cửa sổ là tắt hẳn.
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { ensureServer: ensureServerWith, healthState, serveArgs, chromePath, chromeArgs, isExternal, isAppUrl, stopServer, lockRendererNetwork, voiceSessions } = require("./lib.cjs");

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8"));
const base = `http://127.0.0.1:${cfg.port}`;
const stateFile = path.join(app.getPath("userData"), "window.json");

app.setName("LearnHarness");
app.setAppUserModelId("LearnHarness");
lockRendererNetwork(app, cfg.port);
if (!app.requestSingleInstanceLock()) app.exit(0);

let win = null;
let quitting = false;
/** Server đang dùng do launcher của app bật (không phải server người học tự chạy): đóng app thì tắt nó. */
let ownsServer = false;

const SPLASH = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><title>LearnHarness</title><style>
html,body{margin:0;height:100%;background:#07080b;color:#7a8291;font:500 13px system-ui,sans-serif}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px}
svg{width:46px;height:46px;animation:p 1.6s ease-in-out infinite}@keyframes p{50%{opacity:.4}}</style></head><body>
<svg viewBox="0 0 32 32"><path d="M6 24 L13 9 L20 17 L26 6" fill="none" stroke="#d2a85b" stroke-opacity=".5" stroke-width="1.2"/><circle cx="6" cy="24" r="2" fill="#bfc4cd"/><circle cx="13" cy="9" r="2.2" fill="#bfc4cd"/><circle cx="20" cy="17" r="1.8" fill="#bfc4cd"/><circle cx="26" cy="6" r="3" fill="#d2a85b"/></svg>
Đang khởi động LearnHarness…</body></html>`)}`;

/** Server trả lời ra sao: xem healthState ("up", "starting", "foreign", "down"). */
async function probe() {
  try {
    const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) });
    const json = await r.json().catch(() => null);
    const state = healthState(r.status, json);
    // Server bản cũ không báo desktop: như trước, coi là của app.
    if (state === "up") ownsServer = json.desktop ?? true;
    return state;
  } catch {
    return "down";
  }
}

/** Bật server trong WSL nếu chưa chạy (đang khởi động thì chỉ chờ), chờ tối đa 45 giây. */
function ensureServer() {
  return ensureServerWith({
    probe,
    // Không dùng detached: tiến trình detached có console riêng nên Windows Terminal mở một tab cho nó.
    // Không detached thì wsl.exe chạy ẩn hoàn toàn, và Windows tự dừng nó nếu app bị đóng đột ngột.
    start: () => {
      const child = spawn("wsl.exe", serveArgs(cfg), { windowsHide: true, stdio: "ignore" });
      // wsl.exe chạy suốt đời server; nó thoát sớm nghĩa là server không lên được (Node hỏng, distro mất…).
      let exited = false;
      child.on("exit", () => { exited = true; });
      child.on("error", () => { exited = true; });
      return { exited: () => exited };
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  });
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return { width: 1440, height: 920, maximized: false };
  }
}

function saveState() {
  if (!win) return;
  const b = win.getNormalBounds();
  try {
    fs.writeFileSync(stateFile, JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch {}
}

async function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    width: st.width, height: st.height, x: st.x, y: st.y, minWidth: 1024, minHeight: 640,
    title: "LearnHarness", backgroundColor: "#07080b", show: false, autoHideMenuBar: true,
    icon: path.join(__dirname, "icon.ico"),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  if (st.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
  win.on("close", saveState);
  win.on("closed", () => { win = null; app.quit(); });

  // Link ra ngoài mở bằng trình duyệt mặc định; không cho trang trong app tự mở cửa sổ mới.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternal(url, base)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    // loadURL (màn hình chờ, trang app) không đi qua will-navigate; trang chỉ được tự chuyển trong chính app.
    if (isAppUrl(url, base)) return;
    e.preventDefault();
    if (isExternal(url, base)) shell.openExternal(url);
  });

  await win.loadURL(SPLASH);
  if (!(await ensureServer())) {
    dialog.showErrorBox("LearnHarness", (await probe()) === "foreign"
      ? `Cổng ${cfg.port} đang có một server khác (không phải LearnHarness có giao diện, ví dụ server dev). Tắt nó rồi mở lại app.`
      : `Không bật được server trong WSL (${cfg.distro}).\n\nXem log trong WSL: ~/.local/share/learnharness/server.log`);
    app.quit();
    return;
  }
  await win.loadURL(`${base}/`);
}

/** Nút mic: mở cửa sổ Chrome nhỏ nghe tiếng Việt, chờ chữ gửi về qua server. Chỉ một phiên nghe một lúc; nút micro bấm lần nữa thì hủy phiên. */
const cancelTicket = (id) => fetch(`${base}/api/voice/${id}/cancel`, { method: "POST" }).then(() => {}, () => {});
const voice = voiceSessions({
  create: async () => {
    const created = await fetch(`${base}/api/voice`, { method: "POST" });
    if (!created.ok) throw new Error("Không tạo được phiên nghe.");
    return (await created.json()).id;
  },
  cancel: cancelTicket,
});
ipcMain.handle("lh:cancelListen", () => voice.cancel());
ipcMain.handle("lh:listen", async () => {
  const chrome = chromePath(process.env, (p) => fs.existsSync(p));
  if (!chrome) throw new Error("Cần cài Google Chrome để nói thay vì gõ.");
  return voice.listen((id) => waitVoice(id, chrome));
});

async function waitVoice(id, chrome) {
  const profile = path.join(process.env.LOCALAPPDATA || app.getPath("userData"), "LearnHarness", "voice");
  const child = spawn(chrome, chromeArgs(`${base}/#/voice/${id}`, profile), { detached: true, stdio: "ignore" });
  // Chrome không chạy được (đang cập nhật, bị chặn…): hủy vé để vòng chờ dưới thoát ngay và báo lỗi, thay vì chờ đủ 3 phút.
  // Không có listener này thì lỗi của spawn thành ngoại lệ không ai bắt trong tiến trình main.
  let failed = null;
  child.on("error", (e) => { failed = e; void cancelTicket(id); });
  child.unref();
  const until = Date.now() + 180_000;
  while (Date.now() < until && !quitting) {
    const res = await fetch(`${base}/api/voice/${id}`).catch(() => null);
    if (!res || res.status === 404) return null;
    const r = await res.json();
    if (r.status === "done") { win?.focus(); return r.text; }
    if (r.status === "cancelled") {
      if (failed) throw new Error(`Không mở được Chrome: ${failed.message}`);
      win?.focus();
      return null;
    }
  }
  return null;
}

app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

// Đóng app là tắt hẳn: báo server tự tắt và chờ nó lưu xong rồi mới thoát (lỗi thì bỏ qua, ví dụ server đã tắt từ nút nguồn).
app.on("before-quit", (e) => {
  if (quitting) return;
  quitting = true;
  e.preventDefault();
  // Chỉ tắt server do launcher của app bật; server người học tự chạy (terminal, server dev) thì để nguyên.
  (ownsServer ? stopServer(base) : Promise.resolve()).catch(() => {}).finally(() => app.exit(0));
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
});
