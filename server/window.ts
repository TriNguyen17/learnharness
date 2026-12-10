import { execFile } from "node:child_process";

/**
 * Lệnh PowerShell đóng cửa sổ app: tìm tiến trình trình duyệt chính (không có --type=) chạy với
 * thư mục hồ sơ riêng của LearnHarness, rồi gửi lệnh đóng bình thường (taskkill không /F),
 * nên không đụng tới các cửa sổ Edge/Chrome khác của người dùng.
 */
export function closeWindowScript(): string {
  return [
    "$ProgressPreference = 'SilentlyContinue'",
    "$p = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*LearnHarness\\browser*' -and $_.CommandLine -notlike '*--type=*' }",
    "foreach ($x in $p) { taskkill.exe /PID $x.ProcessId | Out-Null }",
  ].join("; ");
}

/** Chỉ chạy khi server nằm trong WSL (cửa sổ app là trình duyệt bên Windows). Lỗi thì bỏ qua. */
export function closeAppWindow(timeoutMs = 6000): Promise<void> {
  if (!process.env.WSL_DISTRO_NAME) return Promise.resolve();
  const encoded = Buffer.from(closeWindowScript(), "utf16le").toString("base64");
  return new Promise((done) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { timeout: timeoutMs, windowsHide: true }, () => done());
  });
}
