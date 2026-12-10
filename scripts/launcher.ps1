# Launcher của LearnHarness trên Windows: bật server trong WSL nếu chưa chạy, rồi mở cửa sổ app.
param(
  [string]$Distro,
  [string]$Repo,
  [int]$Port = 4321,
  [string]$Browser,
  [string]$Node = "node"
)
$ErrorActionPreference = "Stop"
# Dùng 127.0.0.1, không dùng localhost: Windows thử IPv6 (::1) trước, mà WSL chỉ chuyển tiếp IPv4,
# nên mỗi request qua "localhost" mất thêm ~2 giây.
$url = "http://127.0.0.1:$Port"

# Bấm shortcut nhiều lần liên tiếp: chỉ một launcher chạy, các lần sau thoát ngay.
$mutex = New-Object System.Threading.Mutex($false, "Local\LearnHarnessLauncher")
if (-not $mutex.WaitOne(0)) { exit 0 }

function Test-Up {
  try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "$url/api/health").StatusCode -eq 200 } catch { return $false }
}

if (-not (Test-Up)) {
  $serve = "$Repo/scripts/serve.sh"
  Start-Process -FilePath "wsl.exe" -WindowStyle Hidden -ArgumentList "-d $Distro -- bash `"$serve`" $Port `"$Node`""
  $ok = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Up) { $ok = $true; break }
  }
  if (-not $ok) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show("Không bật được LearnHarness sau 30 giây.`nMở WSL và chạy: cd $Repo && npm start`nđể xem lỗi (nhật ký: ~/.local/share/learnharness/server.log).", "LearnHarness") | Out-Null
    exit 1
  }
}

$profileDir = Join-Path $env:LOCALAPPDATA "LearnHarness\browser"
Start-Process -FilePath $Browser -ArgumentList "--app=$url --user-data-dir=`"$profileDir`" --window-size=1440,920 --no-first-run --no-default-browser-check"
