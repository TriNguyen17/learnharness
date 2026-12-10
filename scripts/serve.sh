#!/usr/bin/env bash
# Chạy server LearnHarness ở chế độ production; launcher trên Windows gọi file này qua wsl.exe.
# Tham số: $1 = cổng (mặc định 4321), $2 = đường dẫn node (mặc định node trên PATH).
set -euo pipefail
cd "$(dirname "$0")/.."
data="${LH_DATA_DIR:-$HOME/.local/share/learnharness}"
mkdir -p "$data"
exec env NODE_ENV=production LH_PORT="${1:-4321}" "${2:-node}" node_modules/tsx/dist/cli.mjs server/main.ts >>"$data/server.log" 2>&1
