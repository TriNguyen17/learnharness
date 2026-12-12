import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { backupDaily } from "../server/store/backup";

// Móc vào copyFile để mô phỏng app ghi dữ liệu đúng lúc đang sao lưu.
const hook: { fn?: (from: string) => Promise<void> } = {};
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, copyFile: async (from: string, to: string, mode?: number) => { const r = await fs.copyFile(from, to, mode); await hook.fn?.(from); return r; } };
});

test("a backup never mixes files from before and after a write made while it was copying", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-bk-"));
  await writeFile(join(dir, "graph.json"), '{"v":"cũ"}');
  await writeFile(join(dir, "cards.json"), '{"v":"cũ"}');
  let once = true;
  // Chép xong graph.json thì một lần chấm thẻ ghi cả đồ thị lẫn thẻ.
  hook.fn = async (from) => {
    if (once && from.endsWith("graph.json")) {
      once = false;
      await writeFile(join(dir, "graph.json"), '{"v":"mới"}');
      await writeFile(join(dir, "cards.json"), '{"v":"mới"}');
    }
  };
  const day = await backupDaily(dir, 7, new Date("2026-12-12T10:00:00Z"));
  hook.fn = undefined;
  const g = await readFile(join(dir, "backups", day!, "graph.json"), "utf8");
  const c = await readFile(join(dir, "backups", day!, "cards.json"), "utf8");
  // Cả hai file cùng một thời điểm (sau lần ghi), không phải đồ thị cũ với thẻ mới.
  expect([g, c]).toEqual(['{"v":"mới"}', '{"v":"mới"}']);
});
