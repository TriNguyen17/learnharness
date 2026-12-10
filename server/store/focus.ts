import { join } from "node:path";
import { z } from "zod";
import { readJson, writeJsonAtomic } from "./files";

export const FocusInput = z.strictObject({
  sessionId: z.string().nullable(),
  minutes: z.number().int().min(1, "Số phút không hợp lệ.").max(180, "Số phút không hợp lệ."),
  intention: z.string().max(500),
});
const Entry = FocusInput.extend({ at: z.string() });
export type FocusEntry = z.infer<typeof Entry>;
const File = z.strictObject({ version: z.literal(1), entries: z.array(Entry) });

/** Nhật ký các phiên tập trung đã xong, lưu ở <dir>/focus.json; chỉ giữ 400 phiên gần nhất. */
export class FocusStore {
  private readonly path: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(dir: string) {
    this.path = join(dir, "focus.json");
  }
  async all(): Promise<FocusEntry[]> {
    return (await readJson(this.path, File))?.entries ?? [];
  }
  add(i: z.infer<typeof FocusInput>): Promise<FocusEntry> {
    const run = this.queue.then(async () => {
      const entries = await this.all();
      const e: FocusEntry = { ...i, at: new Date().toISOString() };
      await writeJsonAtomic(this.path, { version: 1, entries: [...entries, e].slice(-400) });
      return e;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
