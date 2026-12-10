// Cài LearnHarness thành app desktop Electron trên Windows (không cần Edge hay Chrome),
// rồi tạo shortcut trên Desktop và Start Menu. Chạy: npm run install-app  ·  Gỡ: npm run uninstall-app
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Bản Electron dựng sẵn cho Windows được tải về (một lần, có cache). */
export const ELECTRON_VERSION = "45.7.0";
const APP_VERSION = "0.2.0";

export function appPackageJson(): string {
  return JSON.stringify({ name: "learnharness", productName: "LearnHarness", version: APP_VERSION, main: "main.cjs" }, null, 2);
}

const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Đoạn PowerShell tạo một file .lnk trỏ thẳng tới LearnHarness.exe. */
export function shortcutScript(o: { target: string; icon: string; lnkPath: string }): string {
  return [
    `$s = (New-Object -ComObject WScript.Shell).CreateShortcut(${psq(o.lnkPath)})`,
    `$s.TargetPath = ${psq(o.target)}`,
    `$s.WorkingDirectory = ${psq(o.target.replace(/\\[^\\]+$/, ""))}`,
    `$s.IconLocation = ${psq(`${o.icon},0`)}`,
    `$s.Description = 'LearnHarness: học cùng AI'`,
    `$s.Save()`,
  ].join("\n");
}

function powershell(script: string): string {
  const encoded = Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, "utf16le").toString("base64");
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { cwd: "/mnt/c", encoding: "utf8" }).trim();
}

const toWsl = (win: string) => execFileSync("wslpath", ["-u", win], { encoding: "utf8" }).trim();

/** Kiểm tra LearnHarness.exe có đang chạy không: đang chạy thì không ghi đè được file. */
function running(): boolean {
  return powershell("@(Get-Process -Name LearnHarness -ErrorAction SilentlyContinue).Count") !== "0";
}

async function main(uninstall: boolean) {
  const distro = process.env.WSL_DISTRO_NAME;
  if (!distro) throw new Error("Lệnh này cần chạy trong WSL.");
  const repo = resolve(dirname(import.meta.filename), "..");
  const [localAppData, desktop, programs] = powershell(
    "[Environment]::GetFolderPath('LocalApplicationData'); [Environment]::GetFolderPath('Desktop'); [Environment]::GetFolderPath('Programs')",
  ).split(/\r?\n/).map((x) => x.trim());
  const rootWin = `${localAppData}\\LearnHarness`;
  const root = toWsl(rootWin);
  const appDir = join(root, "app");
  const exeWin = `${rootWin}\\app\\LearnHarness.exe`;
  const links = [`${desktop}\\LearnHarness.lnk`, `${programs}\\LearnHarness.lnk`];
  if (running()) throw new Error("LearnHarness đang mở. Đóng cửa sổ app rồi chạy lại lệnh này.");

  // Dọn bản cũ mở bằng Edge (launcher + hồ sơ trình duyệt riêng của app).
  for (const old of ["launcher.ps1", "launcher.vbs", "icon.ico", "browser"]) rmSync(join(root, old), { recursive: true, force: true });

  if (uninstall) {
    powershell(links.map((l) => `Remove-Item -LiteralPath ${psq(l)} -ErrorAction SilentlyContinue`).join("\n"));
    rmSync(root, { recursive: true, force: true });
    console.log("Đã gỡ LearnHarness (shortcut và thư mục app). Dữ liệu học trong WSL vẫn giữ nguyên.");
    return;
  }

  if (!existsSync(join(repo, "dist/web/index.html"))) throw new Error("Chưa có bản build của web. Chạy npm run build trước.");
  const port = Number(process.env.LH_PORT ?? 4321);

  // 1. Electron cho Windows: chỉ giải nén lại khi đổi phiên bản.
  const marker = join(appDir, "electron-version.txt");
  if (!existsSync(marker) || readFileSync(marker, "utf8") !== ELECTRON_VERSION) {
    console.log(`Đang tải Electron ${ELECTRON_VERSION} cho Windows (khoảng 110 MB, chỉ lần đầu)…`);
    const { downloadArtifact } = await import("@electron/get");
    const zip = await downloadArtifact({ version: ELECTRON_VERSION, platform: "win32", arch: "x64", artifactName: "electron" });
    rmSync(appDir, { recursive: true, force: true });
    mkdirSync(appDir, { recursive: true });
    execFileSync("unzip", ["-q", "-o", zip, "-d", appDir]);
    renameSync(join(appDir, "electron.exe"), join(appDir, "LearnHarness.exe"));
    rmSync(join(appDir, "resources", "default_app.asar"), { force: true });
    writeFileSync(marker, ELECTRON_VERSION);
  }

  // 2. Mã app desktop + cấu hình (distro, repo, node, cổng) trong resources/app.
  const res = join(appDir, "resources", "app");
  rmSync(res, { recursive: true, force: true });
  mkdirSync(res, { recursive: true });
  for (const f of ["main.cjs", "preload.cjs", "lib.cjs"]) copyFileSync(join(repo, "desktop", f), join(res, f));
  copyFileSync(join(repo, "web/public/icon.ico"), join(res, "icon.ico"));
  writeFileSync(join(res, "package.json"), appPackageJson());
  writeFileSync(join(res, "config.json"), JSON.stringify({ distro, repo, port, node: process.execPath }, null, 2));

  // 3. Icon và tên cho LearnHarness.exe (rcedit là chương trình Windows, chạy qua WSL interop).
  const rcedit = join(root, "rcedit.exe");
  cpSync(join(repo, "node_modules/rcedit/bin/rcedit-x64.exe"), rcedit);
  execFileSync(rcedit, [exeWin, "--set-icon", `${rootWin}\\app\\resources\\app\\icon.ico`,
    "--set-version-string", "ProductName", "LearnHarness", "--set-version-string", "FileDescription", "LearnHarness",
    "--set-file-version", APP_VERSION, "--set-product-version", APP_VERSION], { cwd: root });
  rmSync(rcedit, { force: true });

  // 4. Shortcut.
  powershell(links.map((lnkPath) => shortcutScript({ target: exeWin, icon: exeWin, lnkPath })).join("\n"));
  console.log(`Đã cài LearnHarness:\n  App: ${exeWin}\n  Shortcut: ${links.join("\n            ")}\n  Cổng: ${port}`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv.includes("--uninstall")).catch((e) => {
    console.error(`Lỗi: ${(e as Error).message}`);
    process.exit(1);
  });
}
