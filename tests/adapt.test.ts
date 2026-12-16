import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { AdaptProposal, behaviorStats, dayIn, formatBehavior, metricsFor } from "../server/adapt";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { loadProfile, saveProfile, updateProfile } from "../server/store/profile";
import { SessionStore } from "../server/store/sessions";
import { loadSettings } from "../server/store/settings";
import type { LearnerProfile, Session } from "../shared/schemas";
import { answer, choiceQ, makeSession } from "./helpers";

const learned = (id: string, correct: boolean, repairs: number): Session => makeSession({
  id, phase: "done", updatedAt: "2026-12-09T00:00:00.000Z",
  events: [
    { id: `${id}q`, at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: `${id}c` }) },
    { id: `${id}a`, at: "t", type: "answer", answer: answer({ questionId: `${id}c`, choiceIndex: 0, confidence: 90 }), correct },
    ...Array.from({ length: repairs }, (_, i) => ({ id: `${id}r${i}`, at: "t", type: "explanation" as const, nodeId: "a", markdown: "m", isRepair: true, stepSummary: "s", method: null })),
  ],
});

test("behaviorStats summarises accuracy by question type, repairs, practice and cards without any AI call", () => {
  const practice = makeSession({ id: "p", kind: "practice", phase: "done", practice: { claimIds: [], level: 4, solved: 3, attempts: 5, hintsUsed: 2, exHints: 0, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false } });
  const st = behaviorStats({
    sessions: [learned("a", true, 0), learned("b", false, 2), practice],
    cards: [{ srs: { lapses: 3, reps: 5 } }, { srs: { lapses: 0, reps: 2 } }],
    focus: [{ minutes: 25, at: new Date().toISOString() }],
  });
  expect(st).toMatchObject({ finished: 2, checkAccuracy: 50, repairsPerSession: 1, practice: { sessions: 1, avgLevel: 4, solved: 3, hintsPerAttempt: 0.4 }, cards: { total: 2, reviews: 7, lapses: 3 }, focusMinutes14d: 25 });
  expect(st.calibration.avgConfidence).toBe(90);
  const text = formatBehavior(st);
  expect(text).toContain("50%");
  expect(text).toContain("giảng lại");
});

test("a practice session with no attempt yet is reported as such, not as \"null\" hints per attempt", () => {
  const practice = makeSession({ id: "p", kind: "practice", phase: "practice", practice: { claimIds: [], level: 2, solved: 0, attempts: 0, hintsUsed: 0, exHints: 0, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false } });
  const text = formatBehavior(behaviorStats({ sessions: [practice], cards: [], focus: [] }));
  expect(text).toContain("- Luyện tập: 1 buổi");
  expect(text).toContain("chưa nộp lần nào");
  expect(text).not.toContain("null");
});

const profile: LearnerProfile = { version: 1, updatedAt: "t", interviewSessionId: null, summary: "s", traits: [], teachingAdjustments: ["Ví dụ từ lập trình"], experiments: [], adaptedAt: null };

async function setup(withProfile = true) {
  const dir = await mkdtemp(join(tmpdir(), "lh-adapt-"));
  const sessions = new SessionStore(dir);
  await sessions.save(learned("a", false, 2));
  if (withProfile) await saveProfile(dir, profile);
  const engine = new FakeEngine((req: EngineRequest) => req.role === "adapter" ? {
    observations: ["Bạn tự tin 90% nhưng đúng 0%"],
    changes: [{ kind: "add", adjustment: "Trước mỗi câu kiểm tra, yêu cầu tự giải thích lại bước vừa học" }, { kind: "remove", adjustment: "Ví dụ từ lập trình" }],
    experiment: { hypothesis: "Tự giải thích trước làm giảm tự tin sai", try: "Viết 1 câu giải thích trước mỗi câu kiểm tra", measure: "Độ lệch tự tin", metric: "calibration_gap", sessions: 3 },
    previousVerdict: null,
  } : {});
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: () => loadProfile(dir), updateProfile: (fn) => updateProfile(dir, fn), engineFor: () => engine, hub, exporter: null });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  const json = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { dir, engine, json, sessions };
}

test("accepting a body that is not a proposal object is a 400, not a server error", async () => {
  const t = await setup();
  for (const body of [null, [], "x"]) expect((await t.json("POST", "/api/profile/adapt/accept", body)).status).toBe(400);
});

test("adapt proposes from real behaviour without saving; accepting applies changes and starts the experiment", async () => {
  const t = await setup();
  const prop = await (await t.json("POST", "/api/profile/adapt")).json();
  expect(prop.changes).toHaveLength(2);
  expect(t.engine.calls[0].prompt).toContain("Ví dụ từ lập trình");
  expect(t.engine.calls[0].prompt).toContain("giảng lại");
  expect((await loadProfile(t.dir))!.experiments).toEqual([]);
  const p = await (await t.json("POST", "/api/profile/adapt/accept", prop)).json();
  expect(p.teachingAdjustments).toEqual(["Trước mỗi câu kiểm tra, yêu cầu tự giải thích lại bước vừa học"]);
  expect(p.experiments[0]).toMatchObject({ status: "running", metric: "calibration_gap", baseline: { value: 90, n: 1 }, sessions: 3, sessionsAtStart: 1, try: "Viết 1 câu giải thích trước mỗi câu kiểm tra" });
  expect(p.adaptedAt).not.toBeNull();
  // Lần đề xuất sau nhận thử nghiệm đang chạy để đánh giá.
  await t.json("POST", "/api/profile/adapt");
  expect(t.engine.calls[1].prompt).toContain("Thử nghiệm đang chạy");
  // Sửa hồ sơ bằng tay không làm mất thử nghiệm.
  const edited = await (await t.json("PUT", "/api/profile", { summary: "mới", traits: [], teachingAdjustments: p.teachingAdjustments })).json();
  expect(edited.experiments).toHaveLength(1);
});

test("adapt without a profile → 400", async () => {
  const t = await setup(false);
  expect((await t.json("POST", "/api/profile/adapt")).status).toBe(400);
});

test("a running experiment is passed to every teaching role through the profile section", async () => {
  const { formatProfile } = await import("../server/agents/context");
  const p = { ...profile, experiments: [{ id: "e", hypothesis: "h", try: "Giải mẫu một bài trước khi luyện", measure: "m", sessions: 3, startedAt: "t", sessionsAtStart: 1, status: "running" as const, verdict: null }] };
  expect(formatProfile(p, { answered: 0, avgConfidence: null, accuracy: null, gap: null })).toContain("Thử nghiệm cách học đang chạy (người học đã đồng ý; làm đúng theo đây): Giải mẫu một bài trước khi luyện");
});

test("metricsFor counts graded questions, finished lessons, completed exercises and attempts separately", () => {
  const practice = makeSession({
    kind: "practice", phase: "practice",
    practice: { claimIds: [], level: 2, solved: 2, attempts: 2, hintsUsed: 1, exHints: 0, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false },
    events: [
      { id: "h", at: "t", type: "attempt", text: "", wantHint: true, solution: false },
      ...(["solved", "solved", "gave_up"] as const).map((verdict, i) => ({ id: String(i), at: "t", type: "coach" as const, verdict, hint: "", feedback: "", solution: null })),
      { id: "e", at: "t", type: "exercise", exerciseKind: "apply", level: 2, markdown: "m", claimIds: [] },
    ],
  });
  expect(metricsFor([learned("a", true, 0), learned("b", false, 2), practice])).toEqual({
    check_accuracy: { value: 50, n: 2 }, calibration_gap: { value: 40, n: 2 },
    repairs_per_session: { value: 1, n: 2 }, self_solved: { value: 33, n: 3 }, hints_per_attempt: { value: 0.5, n: 2 },
  });
  for (const metric of Object.values(metricsFor([]))) expect(metric).toEqual({ value: null, n: 0 });
});

const trial = { hypothesis: "h", try: "t", measure: "m", sessions: 3 };
const old = { ...trial, id: "old", startedAt: "2026-12-10T08:00:00.000Z", sessionsAtStart: 1, status: "running" as const, verdict: null };
const adjustment = { observations: ["o"], changes: [], experiment: { ...trial, metric: "check_accuracy" }, previousVerdict: { status: "adjusted", reason: "Đổi cách thử" } };

test("legacy experiments still load, new proposals require a metric", async () => {
  const t = await setup();
  await saveProfile(t.dir, { ...profile, experiments: [old] });
  expect((await loadProfile(t.dir))!.experiments).toEqual([old]);
  expect(AdaptProposal.safeParse({ ...adjustment, experiment: trial, previousVerdict: null }).success).toBe(false);
});

test("compare only sessions created after start, continue below three samples and adjust at three", async () => {
  const t = await setup();
  const running = { ...old, metric: "calibration_gap" as const, baseline: { value: 90, n: 1 } };
  await saveProfile(t.dir, { ...profile, experiments: [running] });
  const add = (id: string) => t.sessions.save({ ...learned(id, true, 0), createdAt: "2026-12-11T00:00:00.000Z" });
  await add("b");
  await add("c");
  expect((await (await t.json("GET", "/api/profile")).json()).current).toEqual({ value: -10, n: 2 });
  const prop = await (await t.json("POST", "/api/profile/adapt")).json();
  expect(t.engine.calls[0].prompt).toContain("90 (n=1)");
  expect(t.engine.calls[0].prompt).toContain("-10 (n=2)");
  expect(prop.previousVerdict.status).toBe("inconclusive");
  expect(prop.experiment).toBeNull();
  const accept = async (body: unknown) => (await t.json("POST", "/api/profile/adapt/accept", body)).json();
  expect((await accept(adjustment)).experiments).toEqual([{ ...running, verdict: expect.stringContaining("2") }]);
  await add("d");
  const reason = "Cần thử thêm";
  expect((await accept({ ...adjustment, previousVerdict: { status: "inconclusive", reason } })).experiments).toEqual([{ ...running, verdict: reason }]);
  expect((await accept(adjustment)).experiments).toMatchObject([
    { status: "adjusted", verdict: "Đổi cách thử" },
    { status: "running", metric: "check_accuracy", baseline: { value: 75, n: 4 } },
  ]);
});

test("a metric that never gets three samples can be dropped once the planned sessions are used up, so a new experiment can start", async () => {
  const t = await setup();
  // Đo bằng bài tự giải nhưng không luyện bài nào: chỉ số không bao giờ có mẫu.
  const running = { ...old, metric: "self_solved" as const, baseline: { value: null, n: 0 } };
  await saveProfile(t.dir, { ...profile, experiments: [running] });
  const accept = async (body: unknown) => (await t.json("POST", "/api/profile/adapt/accept", body)).json();
  const verdict = (status: string, reason: string) => ({ ...adjustment, previousVerdict: { status, reason } });
  const stillRunning = [{ ...running, verdict: expect.stringContaining("0 mẫu") }];
  expect((await accept(verdict("dropped", "Không đo được"))).experiments).toEqual(stillRunning);
  for (const id of ["b", "c", "d"]) await t.sessions.save({ ...learned(id, true, 0), createdAt: "2026-12-11T00:00:00.000Z" });
  // Hết 3 buổi: vẫn không được kết luận giữ hay điều chỉnh khi chưa có mẫu, nhưng được bỏ.
  expect((await accept(verdict("kept", "Tốt"))).experiments).toEqual(stillRunning);
  expect((await accept(verdict("dropped", "Không đo được"))).experiments).toMatchObject([
    { status: "dropped", verdict: "Không đo được" },
    { status: "running", metric: "check_accuracy", sessionsAtStart: 4 },
  ]);
});

const checks = (id: string, phase: Session["phase"], n: number, kind: Session["kind"] = "learn", createdAt = "2026-12-11T00:00:00.000Z"): Session => makeSession({
  id, kind, phase, createdAt,
  events: Array.from({ length: n }, (_, i) => [
    { id: `${id}q${i}`, at: "t", type: "question" as const, role: "check" as const, nodeId: "a", dimension: null, question: choiceQ({ id: `${id}c${i}` }) },
    { id: `${id}a${i}`, at: "t", type: "answer" as const, answer: answer({ questionId: `${id}c${i}`, choiceIndex: 0, confidence: 80 }), correct: true },
  ]).flat(),
});

test("a verdict waits for the planned sessions: three samples in one unfinished lesson are not enough", async () => {
  const t = await setup();
  const running = { ...old, metric: "check_accuracy" as const, baseline: { value: 0, n: 1 } };
  await saveProfile(t.dir, { ...profile, experiments: [running] });
  await t.sessions.save(checks("x", "teach", 3));
  const accept = async (body: unknown) => (await t.json("POST", "/api/profile/adapt/accept", body)).json();
  const kept = { ...adjustment, experiment: null, previousVerdict: { status: "kept", reason: "Tốt" } };
  expect((await accept(kept)).experiments).toEqual([{ ...running, verdict: expect.stringContaining("0/3 buổi") }]);
  for (const id of ["y", "z"]) await t.sessions.save(checks(id, "done", 0));
  await t.sessions.save({ ...(await t.sessions.load("x"))!, phase: "done" });
  expect((await accept(kept)).experiments).toEqual([{ ...running, status: "kept", verdict: "Tốt" }]);
});

test("progress counts lessons and practice sessions created after the start, not older ones finished later", async () => {
  const t = await setup();
  const running = { ...old, metric: "repairs_per_session" as const, baseline: { value: 2, n: 1 } };
  await saveProfile(t.dir, { ...profile, experiments: [running] });
  // Ba buổi mở trước khi bắt đầu, xong trong lúc thử: không phải buổi của thử nghiệm.
  for (const id of ["p", "q", "r"]) await t.sessions.save(checks(id, "done", 0, "learn", "2026-12-10T07:00:00.000Z"));
  const progress = async () => { const r = await (await t.json("GET", "/api/profile")).json(); return { elapsed: r.elapsed, current: r.current }; };
  expect(await progress()).toEqual({ elapsed: 0, current: { value: null, n: 0 } });
  const accept = async (body: unknown) => (await t.json("POST", "/api/profile/adapt/accept", body)).json();
  const drop = { ...adjustment, previousVerdict: { status: "dropped", reason: "Không đo được" } };
  expect((await accept(drop)).experiments).toEqual([{ ...running, verdict: expect.stringContaining("0/3 buổi") }]);
  // Buổi luyện tạo sau khi bắt đầu cũng là một buổi của thử nghiệm.
  for (const id of ["s", "u", "v"]) await t.sessions.save(checks(id, "done", 0, "practice"));
  expect((await progress()).elapsed).toBe(3);
});

test("a proposal made for an experiment that has since changed is refused, not written onto the new one", async () => {
  const t = await setup();
  await saveProfile(t.dir, { ...profile, experiments: [old] });
  const prop = await (await t.json("POST", "/api/profile/adapt")).json();
  expect(prop.experimentId).toBe("old");
  await saveProfile(t.dir, { ...profile, experiments: [{ ...old, status: "dropped", verdict: "x" }, { ...old, id: "new" }] });
  const r = await t.json("POST", "/api/profile/adapt/accept", prop);
  expect(r.status).toBe(409);
  expect((await loadProfile(t.dir))!.experiments.map((x) => [x.id, x.status])).toEqual([["old", "dropped"], ["new", "running"]]);
});

test("adjusted requires a replacement experiment", () => {
  expect(AdaptProposal.safeParse({ ...adjustment, experiment: null }).success).toBe(false);
});

test("ngày bắt đầu thử nghiệm theo múi giờ người học, không theo giờ UTC của server", () => {
  expect(dayIn("2026-12-15T22:43:00.000Z", "Asia/Ho_Chi_Minh")).toBe("2026-12-16");
  expect(dayIn("2026-12-15T22:43:00.000Z", "UTC")).toBe("2026-12-15");
  expect(dayIn("2026-12-15T22:43:00.000Z", "Khong/Co")).toBe("2026-12-15");
});
