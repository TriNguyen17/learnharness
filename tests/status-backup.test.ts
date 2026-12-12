import { afterEach, expect, test, vi } from "vitest";
import { scheduleBackups } from "../server/store/backup";
import { cachedStatus } from "../server/status";

afterEach(() => { vi.useRealTimers(); });

test("the Claude status is checked once per few minutes, and calls made at the same time share one check", async () => {
  let n = 0;
  let t = 0;
  const get = cachedStatus(async () => ({ claude: { ok: true, version: String(++n), error: null } }), 300_000, () => t);
  const [a, b] = await Promise.all([get(), get()]);
  expect(n).toBe(1);
  expect(a).toEqual(b);
  t = 299_000;
  await get();
  expect(n).toBe(1);
  t = 301_000;
  expect((await get()).claude.version).toBe("2");
  expect(n).toBe(2);
});

test("a failed Claude check is not remembered: the next call checks again", async () => {
  let n = 0;
  const get = cachedStatus(async () => { n++; if (n === 1) throw new Error("không chạy được claude"); return { claude: { ok: true, version: "x", error: null } }; }, 300_000, () => 0);
  await expect(get()).rejects.toThrow();
  expect((await get()).claude.ok).toBe(true);
  expect(n).toBe(2);
  // getStatus thật không ném lỗi mà trả ok: false (ví dụ EIO lần đầu): cũng không được nhớ.
  let m = 0;
  const real = cachedStatus(async () => (++m === 1 ? { claude: { ok: false, version: null, error: "EIO" } } : { claude: { ok: true, version: "x", error: null } }), 300_000, () => 0);
  expect((await real()).claude.ok).toBe(false);
  expect((await real()).claude.ok).toBe(true);
  expect(m).toBe(2);
});

test("daily backups keep running while the app stays open, and never overlap", async () => {
  vi.useFakeTimers();
  let runs = 0;
  let release: (() => void) | null = null;
  const stop = scheduleBackups(() => new Promise<void>((ok) => { runs++; release = ok; }), 60_000);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(runs).toBe(1);
  // Lần trước chưa xong: lần hẹn kế tiếp bỏ qua.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(runs).toBe(1);
  release!();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(runs).toBe(2);
  stop();
  release!();
  await vi.advanceTimersByTimeAsync(180_000);
  expect(runs).toBe(2);
});
