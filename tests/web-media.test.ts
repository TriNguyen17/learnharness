import { expect, test, vi } from "vitest";

const calls = { status: 0, cancel: 0 };
let onStatus: (n: number) => { id: string; stage: string; label: string; error: string | null } = () => ({ id: "j", stage: "done", label: "", error: null });
vi.mock("../web/src/api", () => ({
  api: {
    uploadMedia: async () => ({ id: "j" }),
    mediaStatus: async () => onStatus(++calls.status),
    cancelMedia: async () => { calls.cancel++; },
  },
}));

test("R40-22: waiting between progress checks does not pile up abort listeners", async () => {
  const { sleep } = await import("../web/src/media");
  const ac = new AbortController();
  let live = 0;
  const add = ac.signal.addEventListener.bind(ac.signal);
  const remove = ac.signal.removeEventListener.bind(ac.signal);
  ac.signal.addEventListener = ((...a: Parameters<typeof add>) => { live++; add(...a); }) as typeof add;
  ac.signal.removeEventListener = ((...a: Parameters<typeof remove>) => { live--; remove(...a); }) as typeof remove;
  for (let i = 0; i < 8; i++) await sleep(1, ac.signal);
  expect(live).toBe(0);
});

test("R40-22: a cancel that lands while the server answers 'done' still cancels the job", async () => {
  const { transcribeMedia } = await import("../web/src/media");
  const ac = new AbortController();
  onStatus = () => { ac.abort(); return { id: "j", stage: "done", label: "", error: null }; };
  const file = new File([new Uint8Array([1])], "a.mp3");
  await expect(transcribeMedia(file, () => {}, ac.signal)).rejects.toThrow("Đã hủy.");
  expect(calls.cancel).toBe(1);
});
