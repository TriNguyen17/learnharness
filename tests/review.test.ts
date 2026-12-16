import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { FakeEngine } from "../server/engines/fake";
import { SessionHub } from "../server/hub";
import { InputError, NotFoundError, Orchestrator } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { loadSettings } from "../server/store/settings";
import { reviewAccuracy, reviewSchedule } from "../shared/review";
import type { Session, SessionEvent } from "../shared/schemas";
import { formatSourceSession } from "../server/agents/context";
import { answer, choiceQ, makeSession, openQ } from "./helpers";

const at = "2026-12-01T10:00:00.000Z";
const graded = (id: string, correct: boolean, prompt = `Câu ${id}?`, extra: Parameters<typeof answer>[0] = {}): SessionEvent[] => [
  { id: `q-${id}`, at, type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id, prompt }) },
  { id: `a-${id}`, at, type: "answer", answer: answer({ questionId: id, choiceIndex: correct ? 1 : 0, confidence: 90, ...extra }), correct },
];
const done = (id: string, updatedAt: string, over: Partial<Session> = {}): Session =>
  makeSession({ id, phase: "done", updatedAt, title: `Buổi ${id}`, ...over });
const review = (id: string, of: string, updatedAt: string, right: number, wrong: number): Session =>
  done(id, updatedAt, {
    reviewOf: of, goalType: "review",
    events: [...Array.from({ length: right }, (_, i) => graded(`${id}r${i}`, true)), ...Array.from({ length: wrong }, (_, i) => graded(`${id}w${i}`, false))].flat(),
  });
const day = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86_400_000).toISOString();

test("reviewSchedule: a done session is due 1 day after it finished; not-done and profile sessions are ignored", () => {
  const items = reviewSchedule([
    done("s1", at),
    makeSession({ id: "s2", phase: "teach", updatedAt: at }),
    done("p1", at, { kind: "profile" }),
  ], at);
  expect(items).toEqual([{ sessionId: "s1", title: "Buổi s1", step: 0, reviewsDone: 0, lastAt: at, dueAt: day(at, 1), overdue: false, activeReviewId: null }]);
});

test("reviewSchedule: good review (≥70%) advances to 3 then 7 days; a bad review steps back two levels; reviews without graded answers keep the step", () => {
  const r1 = review("r1", "s1", day(at, 1), 7, 3);
  expect(reviewAccuracy(r1)).toBe(70);
  expect(reviewSchedule([done("s1", at), r1], at)[0]).toMatchObject({ step: 1, lastAt: day(at, 1), dueAt: day(at, 4) });
  const r2 = review("r2", "s1", day(at, 4), 3, 0);
  expect(reviewSchedule([done("s1", at), r1, r2], at)[0]).toMatchObject({ step: 2, dueAt: day(at, 11) });
  const r3 = review("r3", "s1", day(at, 11), 1, 2);
  expect(reviewSchedule([done("s1", at), r1, r2, r3], at)[0]).toMatchObject({ step: 0, dueAt: day(at, 12) });
  const empty = review("r4", "s1", day(at, 12), 0, 0);
  expect(reviewAccuracy(empty)).toBeNull();
  expect(reviewSchedule([done("s1", at), r1, r2, empty], at)[0]).toMatchObject({ step: 2, lastAt: day(at, 12), dueAt: day(at, 19) });
  const active = makeSession({ id: "r5", reviewOf: "s1", phase: "probe", updatedAt: day(at, 13) });
  expect(reviewSchedule([done("s1", at), active], at)[0].activeReviewId).toBe("r5");
});

test("a review is graded on its probe (recall) questions: 3 wrong probes then 7 right checks right after re-teaching is 0%, a failed review", () => {
  const probe = (id: string, correct: boolean): SessionEvent[] => graded(id, correct).map((e) => (e.type === "question" ? { ...e, role: "probe", nodeId: null } : e));
  const r = done("r1", day(at, 1), {
    reviewOf: "s1", goalType: "review", gradeByProbe: true,
    events: [...probe("p1", false), ...probe("p2", false), ...probe("p3", false), ...Array.from({ length: 7 }, (_, i) => graded(`c${i}`, true)).flat()],
  });
  expect(reviewAccuracy(r)).toBe(0);
  expect(reviewSchedule([done("s1", at), r], at)[0]).toMatchObject({ step: 0, dueAt: day(at, 2) });
  // Không có câu dò nào được chấm thì mới dựa vào câu kiểm tra.
  const ungraded: SessionEvent[] = probe("p4", true).map((e) => (e.type === "answer" ? { ...e, correct: null } : e));
  expect(reviewAccuracy({ ...r, events: [...ungraded, ...graded("c9", true)] })).toBe(100);
});

test("a review session made before probe grading (no gradeByProbe) keeps its old score from probes and checks together, so existing schedules do not move", () => {
  const probe = (id: string, correct: boolean): SessionEvent[] => graded(id, correct).map((e) => (e.type === "question" ? { ...e, role: "probe", nodeId: null } : e));
  const old = done("r1", day(at, 1), {
    reviewOf: "s1", goalType: "review",
    events: [...probe("p1", true), ...probe("p2", true), ...probe("p3", false), ...Array.from({ length: 4 }, (_, i) => graded(`c${i}`, true)).flat()],
  });
  expect(reviewAccuracy(old)).toBe(86);
  expect(reviewSchedule([done("s1", at), old], at)[0]).toMatchObject({ step: 1, dueAt: day(at, 4) });
  // Cùng các câu trả lời trong một buổi ôn mới: chấm theo câu dò, 2/3.
  expect(reviewAccuracy({ ...old, gradeByProbe: true })).toBe(67);
});

test("reviewSchedule marks overdue items and sorts by dueAt", () => {
  const items = reviewSchedule([done("late", day(at, 2)), done("early", at)], day(at, 2.5));
  expect(items.map((i) => [i.sessionId, i.overdue])).toEqual([["early", true], ["late", false]]);
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "lh-review-"));
  const sessions = new SessionStore(dir);
  const engine = new FakeEngine(() => ({ learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } }));
  let n = 0;
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null),
    engineFor: () => engine, hub: new SessionHub(), exporter: null, newId: () => `id${++n}`,
  });
  return { sessions, engine, orch };
}

test("createReviewSession sets goalType review, reviewOf the chain root, and the first prober prompt contains '# Buổi học gốc' with wrong answers and finish gaps", async () => {
  const t = await setup();
  const plan = { message: "m", bigPicture: "bp", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes: [{ id: "a", title: "Độ dốc", summary: "s", dependsOn: [] }, { id: "b", title: "Giới hạn", summary: "s", dependsOn: ["a"] }] };
  await t.sessions.save(done("root", at, {
    goal: "Hiểu đạo hàm", plan, planAccepted: true, completedNodeIds: ["a", "b"],
    events: [
      { id: "x1", at, type: "explanation", nodeId: "a", markdown: "…", isRepair: false, stepSummary: "Độ dốc = tăng y / tăng x", method: null },
      ...graded("w1", false, "Đạo hàm của x² tại 3?"),
      ...graded("w2", true, "Câu đúng không cần nhắc?"),
      { id: "f", at, type: "finish", feedback: "ok", gaps: ["Chưa giải thích giới hạn"], nextSteps: ["Làm bài x³"] },
    ],
  }));
  const s = await t.orch.createReviewSession("root");
  await t.orch.idle(s.id);
  expect(s).toMatchObject({ goalType: "review", reviewOf: "root", goal: "Ôn lại: Hiểu đạo hàm", phase: "probe", gradeByProbe: true });
  const p = t.engine.calls[0].prompt;
  for (const x of ["# Buổi học gốc", "Độ dốc = tăng y / tăng x", "Đạo hàm của x² tại 3?", "tự tin 90%", "Chưa giải thích giới hạn", "Làm bài x³"]) expect(p).toContain(x);
  expect(p).not.toContain("Câu đúng không cần nhắc?");

  await t.sessions.save({ ...(await t.sessions.load(s.id))!, phase: "done", turn: { status: "idle", role: null, expect: null, error: null, startedAt: null } });
  const again = await t.orch.createReviewSession(s.id);
  expect(again.reviewOf).toBe("root");
});

test("createReviewSession rejects a session that is not done (InputError) and an unknown id (NotFoundError)", async () => {
  const t = await setup();
  await t.sessions.save(makeSession({ id: "busy", phase: "teach" }));
  await expect(t.orch.createReviewSession("busy")).rejects.toBeInstanceOf(InputError);
  await expect(t.orch.createReviewSession("nope")).rejects.toBeInstanceOf(NotFoundError);
});

test("reviewSchedule counts from completedAt (later edits do not move the date) and skips level checks that taught nothing", () => {
  const done = makeSession({ id: "r1", phase: "done", completedAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-09T10:00:00.000Z" });
  const check = makeSession({ id: "c1", phase: "done", goalType: "check", completedNodeIds: [], completedAt: "2026-12-01T10:00:00.000Z" });
  const items = reviewSchedule([done, check], "2026-12-10T00:00:00.000Z");
  expect(items.map((i) => i.sessionId)).toEqual(["r1"]);
  expect(items[0].dueAt).toBe("2026-12-02T10:00:00.000Z");
  expect(items[0].overdue).toBe(true);
});

test("a failed review after three good ones steps back two levels instead of starting over", () => {
  const r1 = review("r1", "s1", day(at, 1), 3, 0);
  const r2 = review("r2", "s1", day(at, 4), 3, 0);
  const r3 = review("r3", "s1", day(at, 11), 3, 0);
  const bad = review("r4", "s1", day(at, 27), 0, 3);
  expect(reviewSchedule([done("s1", at), r1, r2, r3], at)[0]).toMatchObject({ step: 3 });
  expect(reviewSchedule([done("s1", at), r1, r2, r3, bad], at)[0]).toMatchObject({ step: 1, dueAt: day(at, 30) });
});

test("passing reviews past the last interval do not pile up: one failed review after many good ones still steps back two levels", () => {
  const good = [1, 4, 11, 27, 62, 97].map((d, i) => review(`g${i}`, "s1", day(at, d), 3, 0));
  expect(reviewSchedule([done("s1", at), ...good], at)[0]).toMatchObject({ step: 4, reviewsDone: 6, dueAt: day(at, 132) });
  const bad = review("b", "s1", day(at, 132), 0, 3);
  expect(reviewSchedule([done("s1", at), ...good, bad], at)[0]).toMatchObject({ step: 2, reviewsDone: 7, dueAt: day(at, 139) });
});

test("the source session lists wrong checks but not wrong guesses made before the lesson (predict)", () => {
  const src = done("s1", at, {
    events: [
      { id: "qp", at, type: "question", role: "predict", nodeId: "a", dimension: null, question: choiceQ({ id: "p1", prompt: "Đoán trước?" }) },
      { id: "ap", at, type: "answer", answer: answer({ questionId: "p1", choiceIndex: 0 }), correct: false },
      ...graded("c1", false, "Hệ số góc là gì?"),
    ],
  });
  const out = formatSourceSession(src);
  expect(out).toContain("Hệ số góc là gì?");
  expect(out).not.toContain("Đoán trước?");
});

test("the source session shows what the learner wrote for an open check they got wrong, not '(không chọn)'", () => {
  const src = done("s1", at, {
    events: [
      { id: "q", at, type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "o1", prompt: "Vì sao cần lấy giới hạn?" }) },
      { id: "a", at, type: "answer", answer: answer({ questionId: "o1", text: "Vì   tỉ số\nluôn bằng 0", confidence: 80 }), correct: false },
      ...graded("c1", false, "Hệ số góc là gì?"),
    ],
  });
  const out = formatSourceSession(src);
  expect(out).toContain("- Vì sao cần lấy giới hạn? — đã viết: \"Vì tỉ số luôn bằng 0\", tự tin 80%");
  expect(out).toMatch(/- Hệ số góc là gì\? — đã chọn: .+; đáp án đúng: /);
  expect(out).not.toContain("(không chọn)");
});

test("asking for a review twice, even at the same moment, opens the review in progress instead of a second one", async () => {
  const t = await setup();
  await t.sessions.save(done("root", at, { goal: "Hiểu đạo hàm" }));
  const [a, b] = await Promise.all([t.orch.createReviewSession("root"), t.orch.createReviewSession("root")]);
  expect(b.id).toBe(a.id);
  await t.orch.idle(a.id);
  expect((await t.orch.createReviewSession("root")).id).toBe(a.id);
  await t.sessions.save({ ...(await t.sessions.load(a.id))!, phase: "done", turn: { status: "idle", role: null, expect: null, error: null, startedAt: null } });
  expect((await t.orch.createReviewSession("root")).id).not.toBe(a.id);
});
