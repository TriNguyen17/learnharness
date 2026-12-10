// Tạo shortcut "LearnHarness" trên Desktop và Start Menu của Windows để mở app như một ứng dụng.
// Chạy: npm run install-app  ·  Gỡ: npm run uninstall-app
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export type LauncherOptions = { distro: string; repo: string; port: number; browser: string; node: string };

export function launcherArgs(o: LauncherOptions): string[] {
  return ["-Distro", o.distro, "-Repo", o.repo, "-Port", String(o.port), "-Browser", o.browser, "-Node", o.node];
}

/** Nội dung launcher.vbs: chạy PowerShell ẩn (không hiện cửa sổ đen). Chuỗi VBScript nhân đôi dấu ". */
export function vbsScript(ps1: string, args: string[]): string {
  const q = (s: string) => `""${s.replace(/"/g, "")}""`;
  const parts = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", q(ps1),
    ...args.map((a, i) => (i % 2 === 0 ? a : q(a)))];
  return `' LearnHarness launcher (tạo bởi npm run install-app)\r\nCreateObject("WScript.Shell").Run "${parts.join(" ")}", 0, False\r\n`;
}

const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Đoạn PowerShell tạo một file .lnk qua WScript.Shell. */
export function shortcutScript(o: { target: string; args: string; icon: string; lnkPath: string }): string {
  return [
    `$s = (New-Object -ComObject WScript.Shell).CreateShortcut(${psq(o.lnkPath)})`,
    `$s.TargetPath = ${psq(o.target)}`,
    `$s.Arguments = ${psq(o.args)}`,
    `$s.IconLocation = ${psq(o.icon)}`,
    `$s.Description = 'LearnHarness: học cùng AI'`,
    `$s.WindowStyle = 7`,
    `$s.Save()`,
  ].join("\n");
}

function powershell(script: string): string {
  const encoded = Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, "utf16le").toString("base64");
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { cwd: "/mnt/c", encoding: "utf8" }).trim();
}

const toWsl = (win: string) => execFileSync("wslpath", ["-u", win], { encoding: "utf8" }).trim();
const toWin = (p: string) => execFileSync("wslpath", ["-w", p], { encoding: "utf8" }).trim();

function findBrowser(localAppData: string): string | null {
  const candidates = [
    "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe",
    "/mnt/c/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    join(toWsl(localAppData), "Google/Chrome/Application/chrome.exe"),
  ];
  const hit = candidates.find((p) => existsSync(p));
  return hit ? toWin(hit) : null;
}

function main(uninstall: boolean) {
  const distro = process.env.WSL_DISTRO_NAME;
  if (!distro) throw new Error("Lệnh này cần chạy trong WSL.");
  const repo = resolve(dirname(import.meta.filename), "..");
  const [localAppData, desktop, programs] = powershell(
    "[Environment]::GetFolderPath('LocalApplicationData'); [Environment]::GetFolderPath('Desktop'); [Environment]::GetFolderPath('Programs')",
  ).split(/\r?\n/).map((x) => x.trim());
  const appDirWin = `${localAppData}\\LearnHarness`;
  const appDir = toWsl(appDirWin);
  const links = [`${desktop}\\LearnHarness.lnk`, `${programs}\\LearnHarness.lnk`];

  if (uninstall) {
    powershell(links.map((l) => `Remove-Item -LiteralPath ${psq(l)} -ErrorAction SilentlyContinue`).join("\n"));
    rmSync(appDir, { recursive: true, force: true });
    console.log("Đã gỡ shortcut LearnHarness và thư mục launcher.");
    return;
  }

  if (!existsSync(join(repo, "dist/web/index.html"))) throw new Error("Chưa có bản build của web. Chạy npm run build trước.");
  const browser = findBrowser(localAppData);
  if (!browser) throw new Error("Không tìm thấy Microsoft Edge hoặc Google Chrome trên Windows.");
  const port = Number(process.env.LH_PORT ?? 4321);

  mkdirSync(appDir, { recursive: true });
  const ps1 = readFileSync(join(repo, "scripts/launcher.ps1"), "utf8");
  writeFileSync(join(appDir, "launcher.ps1"), `\uFEFF${ps1.replace(/\r?\n/g, "\r\n")}`, "utf8");
  const vbs = vbsScript(`${appDirWin}\\launcher.ps1`, launcherArgs({ distro, repo, port, browser, node: process.execPath }));
  writeFileSync(join(appDir, "launcher.vbs"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(vbs, "utf16le")]));
  copyFileSync(join(repo, "web/public/icon.ico"), join(appDir, "icon.ico"));

  const wscript = "C:\\Windows\\System32\\wscript.exe";
  powershell(links.map((lnkPath) => shortcutScript({ target: wscript, args: `"${appDirWin}\\launcher.vbs"`, icon: `${appDirWin}\\icon.ico`, lnkPath })).join("\n"));
  console.log(`Đã tạo shortcut LearnHarness:\n  ${links.join("\n  ")}\nLauncher: ${appDirWin}\nTrình duyệt: ${browser}\nCổng: ${port}`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    main(process.argv.includes("--uninstall"));
  } catch (e) {
    console.error(`Lỗi: ${(e as Error).message}`);
    process.exit(1);
  }
}
