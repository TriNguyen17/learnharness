#!/usr/bin/env bash
# Chạy server LearnHarness ở chế độ production; launcher trên Windows gọi file này qua wsl.exe.
# Tham số: $1 = cổng (mặc định 4321), $2 = đường dẫn node (mặc định node trên PATH).
set -euo pipefail
cd "$(dirname "$0")/.."
# Cùng thư mục với server (server/store/files.ts dataDir): chế độ demo (LH_ENGINE=fake) có thư mục riêng.
suffix=""; [ "${LH_ENGINE:-}" = "fake" ] && suffix="-demo"
data="${LH_DATA_DIR:-$HOME/.local/share/learnharness$suffix}"
mkdir -p "$data"
# Giữ log gọn: quá 5 MB thì chuyển sang server.log.1 (ghi đè bản cũ hơn) trước khi chạy.
if [ -f "$data/server.log" ] && [ "$(stat -c %s "$data/server.log")" -gt 5242880 ]; then
  mv -f "$data/server.log" "$data/server.log.1"
fi
exec env NODE_ENV=production LH_DESKTOP=1 LH_PORT="${1:-4321}" "${2:-node}" node_modules/tsx/dist/cli.mjs server/main.ts >>"$data/server.log" 2>&1
