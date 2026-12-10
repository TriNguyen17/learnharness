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

/** Link http(s) ra ngoài app thì mở bằng trình duyệt mặc định. */
function isExternal(url, base) {
  try {
    const u = new URL(url);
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

module.exports = { serveArgs, chromePath, chromeArgs, isExternal, isAppUrl };
