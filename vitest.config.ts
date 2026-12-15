import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./web/src", import.meta.url)) } },
  // Máy chậm (CI, container của act trên WSL) có thể chạy một test lâu hơn 5 giây mặc định.
  test: { include: ["tests/**/*.test.ts"], environment: "node", testTimeout: 20_000 },
});
