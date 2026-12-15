import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { fold, subjectStats, suggestSubject } from "../shared/subjects";
import { SubjectStore } from "../server/store/subjects";
import type { SessionSummary } from "../server/store/sessions";

const sum = (o: Partial<SessionSummary> & { id: string }): SessionSummary => ({
  kind: "learn", title: o.id, phase: "teach", goalType: "deep", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  completedAt: null, reviewOf: null, nodes: 0, done: 0, activity: [], graded: 0, correct: 0, gaps: [], nextSteps: [], subjectId: null, status: "idle", ...o,
});

test("fold strips Vietnamese diacritics and case, including đ", () => {
  expect(fold("Đạo Hàm Riêng")).toBe("dao ham rieng");
});

test("SubjectStore creates, assigns, resolves review sessions through their source, and unassigns on delete", async () => {
  const st = new SubjectStore(await mkdtemp(join(tmpdir(), "lh-sub-")));
  const a = await st.create({ name: "  Giải tích ", field: "Toán" });
  expect(a.name).toBe("Giải tích");
  expect(a.color).toMatch(/^#[0-9a-f]{6}$/);
  await expect(st.create({ name: "giải TÍCH", field: "" })).rejects.toThrow(/đã có/);
  await st.assign("s1", a.id);
  const map = await st.resolver();
  expect(map({ id: "s1", reviewOf: null })).toBe(a.id);
  expect(map({ id: "r1", reviewOf: "s1" })).toBe(a.id);
  expect(map({ id: "s9", reviewOf: null })).toBeNull();
  await expect(st.assign("s2", "khong-co")).rejects.toThrow(/Không tìm thấy môn/);
  const b = await st.update(a.id, { name: "Giải tích 1", field: "Toán học" });
  expect(b.name).toBe("Giải tích 1");
  await st.remove(a.id);
  expect((await st.load()).subjects).toEqual([]);
  expect((await st.resolver())({ id: "s1", reviewOf: null })).toBeNull();
});

test("subjectStats sums steps, accuracy, due reviews and picks the latest in-progress session to continue", () => {
  const list = [
    sum({ id: "a", subjectId: "m", nodes: 4, done: 4, phase: "done", graded: 4, correct: 3, updatedAt: "2026-12-02T00:00:00.000Z", gaps: ["giới hạn"] }),
    sum({ id: "b", subjectId: "m", nodes: 6, done: 2, graded: 2, correct: 1, updatedAt: "2026-12-05T00:00:00.000Z" }),
    sum({ id: "c", subjectId: "x", nodes: 3, done: 1 }),
  ];
  const st = subjectStats("m", list, [{ sessionId: "a", dueAt: "2026-12-01T00:00:00.000Z" }], Date.parse("2026-12-06T00:00:00.000Z"));
  expect(st).toMatchObject({ sessions: 2, nodes: 10, done: 6, accuracy: 67, due: 1, lastAt: "2026-12-05T00:00:00.000Z", continueId: "b", gaps: ["giới hạn"] });
});

test("suggestSubject matches goal words against subject names and their session titles, ignoring diacritics and short words", () => {
  const subjects = [{ id: "m", name: "Giải tích" }, { id: "p", name: "Python" }];
  const list = [sum({ id: "a", subjectId: "m", title: "Hiểu đạo hàm đủ để đọc bài báo" })];
  expect(suggestSubject("dao ham rieng la gi", subjects, list)).toBe("m");
  expect(suggestSubject("Viết script python đọc file", subjects, list)).toBe("p");
  expect(suggestSubject("Lịch sử La Mã", subjects, list)).toBeNull();
});

test("R40-09: a review session the learner set to 'no subject' no longer takes its source session's subject", async () => {
  const st = new SubjectStore(await mkdtemp(join(tmpdir(), "lh-sub-")));
  const a = await st.create({ name: "Giải tích", field: "Toán" });
  await st.assign("s1", a.id);
  expect((await st.resolver())({ id: "r1", reviewOf: "s1" })).toBe(a.id);
  await st.assign("r1", null);
  expect((await st.resolver())({ id: "r1", reviewOf: "s1" })).toBeNull();
  await st.assign("r1", a.id);
  expect((await st.resolver())({ id: "r1", reviewOf: "s1" })).toBe(a.id);
});
