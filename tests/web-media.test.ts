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

test("R40-23: resolving more than 500 pending deletions is sent in batches the server accepts, and a failed batch says how far it got", async () => {
  const { resolveInBatches } = await import("../web/src/components/ObsidianSync");
  const ids = Array.from({ length: 1201 }, (_, i) => `c${i}`);
  const sizes: number[] = [];
  const st = { enabled: true, lastSync: null, waitingSessions: 0, pendingDeletes: [], errors: [] };
  const r = await resolveInBatches(ids, "delete", async (xs) => { sizes.push(xs.length); return { ...st, actionErrors: xs.length === 201 ? ["lỗi lô cuối"] : [] }; });
  expect(sizes).toEqual([500, 500, 201]);
  expect(r.actionErrors).toEqual(["lỗi lô cuối"]);
  let n = 0;
  await expect(resolveInBatches(ids, "restore", async () => { if (++n === 2) throw new Error("Mạng lỗi."); return st; })).rejects.toThrow("Đã xử lý 500/1201 mệnh đề");
});

test("R40b NEW-02: a save answered after the learner opened another prompt does not take over the editor", async () => {
  const { afterSave } = await import("../web/src/components/PromptEditor");
  const a = { name: "teacher", text: "A đã lưu", original: "A gốc", edited: true, outdated: false };
  expect(afterSave({ gen: 1, before: "A sửa" }, 2, "nội dung B", a)).toBeNull();
  expect(afterSave({ gen: 1, before: "A sửa" }, 1, "A sửa", a)).toEqual({ cur: a, text: "A đã lưu" });
  expect(afterSave({ gen: 1, before: "A sửa" }, 1, "A sửa thêm", a)).toEqual({ cur: a, text: "A sửa thêm" });
});

test("R40b NEW-03: a search answered from another vault drops the notes picked in the old vault", async () => {
  const { pickedAfter } = await import("../web/src/components/ImportNotes");
  const cur = { vault: "/vault-a", picked: new Set(["n.md"]) };
  expect(pickedAfter(cur, "/vault-a")).toMatchObject({ vault: "/vault-a", notice: null });
  expect(pickedAfter(cur, "/vault-a").picked).toEqual(new Set(["n.md"]));
  const moved = pickedAfter(cur, "/vault-b");
  expect(moved.vault).toBe("/vault-b");
  expect(moved.picked.size).toBe(0);
  expect(moved.notice).toContain("Vault Obsidian vừa được đổi");
});

test("R40b-30: accepting an AI proposal keeps the profile edit check alive when another tab changed the summary", async () => {
  const { draftAfter } = await import("../web/src/pages/Profile");
  const before = { summary: "S1" };
  // Tab B đã lưu S2; tab A đang sửa tóm tắt thành "S1 sửa".
  expect(draftAfter({ summary: "S1 sửa", base: "v1" }, before, { summary: "S2", updatedAt: "v3" })).toEqual({ summary: "S1 sửa", base: "v1" });
  // Tab A chưa sửa tóm tắt: nhận S2 và dựa vào bản mới.
  expect(draftAfter({ summary: "S1", base: "v1" }, before, { summary: "S2", updatedAt: "v3" })).toEqual({ summary: "S2", base: "v3" });
  // Không ai đổi tóm tắt: giữ chữ đang sửa, dựa vào bản mới.
  expect(draftAfter({ summary: "S1 sửa", base: "v1" }, before, { summary: "S1", updatedAt: "v2" })).toEqual({ summary: "S1 sửa", base: "v2" });
});

test("R40b-23 / NEW-08: a stopped batch run reports what the server really did, keeps earlier notices, and hands each finished batch to the page", async () => {
  const { resolveInBatches } = await import("../web/src/components/ObsidianSync");
  const ids = Array.from({ length: 501 }, (_, i) => `c${i}`);
  const st = { enabled: true, lastSync: null, waitingSessions: 0, pendingDeletes: [], errors: [] };
  const seen: number[] = [];
  let n = 0;
  const send = async () => {
    if (++n === 2) throw new Error("Mạng lỗi.");
    return { ...st, actionErrors: ["500 mệnh đề đã bị xóa hẳn, không khôi phục được."], done: 0 };
  };
  const err = await resolveInBatches(ids, "restore", send, undefined, (x) => seen.push(x.done ?? -1)).catch((e: Error) => e.message);
  expect(err).toContain("Đã xử lý 0/501");
  expect(err).toContain("không khôi phục được");
  expect(seen).toEqual([0]);
});

test("R40b NEW-10: the activity chart's days follow the local calendar across a daylight-saving change", async () => {
  const old = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const { calendarDays } = await import("../web/src/pages/Overview");
    const today = new Date(2026, 2, 15);
    const keys = calendarDays(today, 10, 11).map((d) => `${d.getMonth() + 1}/${d.getDate()}`);
    expect(keys).toEqual(["3/5", "3/6", "3/7", "3/8", "3/9", "3/10", "3/11", "3/12", "3/13", "3/14", "3/15"]);
  } finally {
    process.env.TZ = old;
  }
});

test("review: after the app restarts (ticket missing) the voice window keeps unsent text and says it must be copied; the app cancelling still closes it", async () => {
  const { afterPoll } = await import("../web/src/pages/Voice");
  expect(afterPoll("pending", 0, "câu vừa nói")).toBeNull();
  expect(afterPoll(null, 2, "câu vừa nói")).toBeNull();
  expect(afterPoll(null, 3, "câu vừa nói")).toMatch(/Mất kết nối/);
  expect(afterPoll(null, 3, "")).toBe("close");
  expect(afterPoll("missing", 0, "câu vừa nói")).toMatch(/Chép chữ/);
  expect(afterPoll("missing", 0, "")).toBe("close");
  expect(afterPoll("cancelled", 0, "câu vừa nói")).toBe("close");
});
