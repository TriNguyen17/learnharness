import { defineConfig } from "@playwright/test";

const PORT = 4397;
const DATA = ".e2e-data";

// App chạy ở chế độ demo (engine giả, không gọi AI) trên bản build trong dist/, với thư mục dữ liệu riêng được dựng lại mỗi lần.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1300, height: 850 } },
  webServer: {
    command: `npx vite build && npx tsx e2e/seed.ts ${DATA} && LH_ENGINE=fake LH_PORT=${PORT} LH_DATA_DIR=${DATA} NODE_ENV=production npx tsx server/main.ts`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
