import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { demoResponder } from "../server/engines/demo";
import { FakeEngine } from "../server/engines/fake";
import { EngineError, type EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { ConflictError, InputError, Orchestrator, draftSink, type Exporter, type OrchestratorDeps } from "../server/orchestrator";
import { loadProfile, saveProfile, updateProfile } from "../server/store/profile";
import { SessionStore } from "../server/store/sessions";
import { GraphStore } from "../server/store/graph";
import { loadSettings, saveSettings } from "../server/store/settings";
import type { Answer, Assessment, LearnerProfile, Question, RoleName, Session } from "../shared/schemas";
import { choiceQ, makeSession as makeSessionForTest, openQ } from "./helpers";
import { shuffleChoices } from "../server/agents/role";

type Out = unknown | ((req: EngineRequest) => unknown);

async function setup(opts: { exporterFails?: boolean; now?: () => string; autoResearch?: boolean; models?: OrchestratorDeps["models"] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "lh-orch-"));
  const queues: Record<RoleName, Out[]> = { profiler: [], prober: [], planner: [], teacher: [], reader: [], extractor: [], coach: [], carder: [], reviewer: [], researcher: [], curriculum: [], illustrator: [], adapter: [] };
  const engine = new FakeEngine((req) => {
    const q = queues[req.role];
    if (!q.length) throw new Error(`hết output cho ${req.role}/${req.expect}`);
    const v = q.shift();
    return typeof v === "function" ? (v as (r: EngineRequest) => unknown)(req) : v;
  });
  const hub = new SessionHub();
  const published: Session[] = [];
  hub.subscribe("*", (s) => published.push(s));
  const exported: { sessions: Session[]; profiles: LearnerProfile[]; claims: string[] } = { sessions: [], profiles: [], claims: [] };
  const exporter: Exporter = {
    async exportSession(s) {
      exported.sessions.push(s);
      if (opts.exporterFails) throw new Error("vault hỏng");
    },
    async exportProfile(p) { exported.profiles.push(p); },
    async exportClaims(ids) { exported.claims.push(...ids); },
  };
  let id = 0;
  const sessions = new SessionStore(dir);
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: () => loadProfile(dir), saveProfile: (p) => saveProfile(dir, p), updateProfile: (fn) => updateProfile(dir, fn),
    engineFor: () => engine, hub, exporter, now: opts.now ?? (() => "2026-12-10T10:00:00.000Z"), newId: () => `id${++id}`,
    autoResearch: opts.autoResearch, models: opts.models, checkLinks: async (urls) => urls.map(() => "ok" as const),
  });
  return { dir, queues, engine, hub, published, exported, orch, sessions };
}

const probeAsk = (n = 2) => ({ learnerModel: "lm-probe", action: { kind: "ask", questions: Array.from({ length: n }, (_, i) => choiceQ({ id: `x${i}`, prompt: `Dò ${i}?` })) } });
const probeDone = (assessment: Assessment | null = null) => ({ learnerModel: "lm-done", action: { kind: "done", summary: "Biết chắc A", assessment } });
const nodes = [{ id: "a", title: "A", summary: "a", dependsOn: [] }, { id: "b", title: "B", summary: "b", dependsOn: ["a"] }];
const planOut = (ns = nodes) => ({ learnerModel: "lm-plan", message: "m", bigPicture: "bp", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes: ns });
const predict = (nodeId: string) => ({ learnerModel: "lm", questionUpdates: [], action: { kind: "predict", nodeId, question: choiceQ() }, check: null });
const explain = (nodeId: string, isRepair = false) => ({ learnerModel: "lm", questionUpdates: [], action: { kind: "explain", nodeId, markdown: `Giảng ${nodeId}`, isRepair, stepSummary: `Học ${nodeId}`, method: null }, check: nodeId === "b" && !isRepair ? openQ() : choiceQ() });
const advance = (from: string, to: string | null) => ({ learnerModel: "lm", questionUpdates: [], action: { kind: "advance", completedNodeId: from, feedback: "Tốt", nextNodeId: to, nextPredict: to ? choiceQ() : null }, check: null, checkAssessment: from === "b" ? { verdict: "correct", misconception: null } : null });
const explainBack = { learnerModel: "lm", questionUpdates: [], action: { kind: "explain_back", question: openQ({ method: "feynman" }) }, check: null };
const finish = { learnerModel: "lm", questionUpdates: [], action: { kind: "finish", feedback: "Xong", gaps: ["thiếu bước 2"], nextSteps: ["làm bài"] }, check: null };
const assessment: Assessment = { level: "basic", summary: "Cơ bản", topics: [{ name: "A", status: "solid", evidence: "đúng" }, { name: "B", status: "shaky", evidence: "sai" }], continueFrom: "B", suggestions: ["Ôn B"] };

test("creating a learn session applies its model and effort to the first prober request", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk());
  const model = { model: "haiku", effort: "low" as const };
  const s = await t.orch.createLearnSession({ goal: "Học A", context: "", goalType: "deep", model });
  await t.orch.idle(s.id);
  expect(t.engine.calls[0]).toMatchObject({ role: "prober", ...model });
  expect((await t.sessions.load(s.id))?.modelOverride).toEqual(model);
});

test("a main role on another engine keeps its model but applies the session effort", async () => {
  const t = await setup();
  const settings = await loadSettings(t.dir);
  await saveSettings(t.dir, { ...settings, roles: { ...settings.roles, prober: { engine: "gemini", model: "gemini-2.5-pro", effort: "high" } } });
  t.queues.prober.push(probeAsk());
  const s = await t.orch.createLearnSession({ goal: "Học A", context: "", goalType: "deep", model: { model: "opus", effort: "low" } });
  await t.orch.idle(s.id);
  expect(t.engine.calls[0]).toMatchObject({ role: "prober", model: "gemini-2.5-pro", effort: "low" });
  expect((await t.sessions.load(s.id))?.turn.status).toBe("idle");
});

test("turn model compatibility uses the injected model catalog", async () => {
  const t = await setup({ models: { claude: [], gemini: [] } });
  t.queues.prober.push(probeAsk());
  const s = await t.orch.createLearnSession({ goal: "Học A", context: "", goalType: "deep", model: { model: "haiku", effort: "low" } });
  await t.orch.idle(s.id);
  expect(t.engine.calls[0]).toMatchObject({ model: (await loadSettings(t.dir)).roles.prober.model, effort: "low" });
});

test("setModel refuses a persisted running turn without changing the session", async () => {
  const t = await setup();
  const s = makeSessionForTest();
  await t.sessions.save({ ...s, turn: { ...s.turn, status: "running" } });
  await expect(t.orch.setModel(s.id, { model: "haiku", effort: "low" })).rejects.toBeInstanceOf(ConflictError);
  expect((await t.sessions.load(s.id))?.modelOverride).toBeNull();
  expect(t.published).toHaveLength(0);
});

test("setModel publishes the saved session and the next turn uses it; clearing restores settings", async () => {
  const t = await setup();
  await t.sessions.save(makeSessionForTest());
  const model = { model: "haiku", effort: "low" as const };
  const changed = await t.orch.setModel("s1", model);
  expect(changed.updatedAt).toBe("2026-12-10T10:00:00.000Z");
  expect(t.published.at(-1)?.modelOverride).toEqual(model);
  t.queues.prober.push(probeAsk(1), probeAsk(1), probeAsk(1));
  const s = await t.orch.createLearnSession({ goal: "Học A", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  await t.orch.setModel(s.id, model);
  let next = await step(t, s.id, { type: "answers", answers: answersFor((await t.sessions.load(s.id))!) });
  expect(t.engine.calls.findLast((c) => c.role !== "reviewer")).toMatchObject(model);
  await t.orch.setModel(s.id, null);
  next = await step(t, s.id, { type: "answers", answers: answersFor(next) });
  const ref = (await loadSettings(t.dir)).roles.prober;
  expect(t.engine.calls.findLast((c) => c.role !== "reviewer")).toMatchObject({ model: ref.model, effort: ref.effort });
  expect(next.modelOverride).toBeNull();
});

function answersFor(s: Session, extra: Partial<Answer> = {}): Answer[] {
  return s.pending!.questions.map((q: Question) => ({
    questionId: q.id, choiceIndex: q.kind === "choice" ? (q.correctIndex ?? 0) : null, dontKnow: false,
    text: q.kind === "open" ? "Trả lời của tôi" : null, confidence: s.pending!.role === "profile" ? null : 80, thinking: "nghĩ",
    readingNotes: null, myQuestions: [], ...extra,
  }));
}

async function step(t: Awaited<ReturnType<typeof setup>>, id: string, input: Parameters<Orchestrator["submit"]>[1]) {
  await t.orch.submit(id, input);
  await t.orch.idle(id);
  return (await t.sessions.load(id))!;
}

test("a question is timed from when it appears, after the model wrote it, so the teacher can see a too-fast answer", async () => {
  let clock = Date.parse("2026-12-10T10:00:00.000Z");
  const t = await setup({ now: () => new Date(clock).toISOString() });
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  // Model viết câu đoán mất 45 giây, bài giảng kèm câu kiểm tra mất 30 giây.
  t.queues.teacher.push(() => { clock += 45_000; return predict("a"); }, () => { clock += 30_000; return explain("a"); });
  let timing = "";
  t.queues.teacher.push((req: EngineRequest) => { timing = req.prompt.match(/Thời gian từ lúc câu hỏi hiện tới lúc gửi: [^\n]+/g)?.at(-1) ?? ""; return advance("a", "b"); });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  const predictQ = s.events.findLast((e) => e.type === "question")!;
  expect(predictQ.at).toBe(new Date(clock).toISOString());
  clock += 20_000;
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  const shown = clock;
  expect(s.events.findLast((e) => e.type === "question")!.at).toBe(new Date(shown).toISOString());
  // Người học trả lời câu kiểm tra sau 3 giây: gia sư thấy 3 giây, không phải 33 giây (gồm cả lúc model viết).
  clock += 3_000;
  await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(timing).toBe("Thời gian từ lúc câu hỏi hiện tới lúc gửi: 3 giây");
});

test("learn flow end to end: probe ask → answers → done → plan → accept → predict → answer → explain → answer → advance(last) → explain_back → answer → finish; phase done; event order", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk(), probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  t.queues.extractor.push({ claims: [{ key: "k1", text: "Mệnh đề A", kind: "concept", nodeId: "a" }, { key: "k2", text: "Mệnh đề B", kind: "fact", nodeId: "b" }], same: [], inferences: [{ premises: ["k1"], conclusion: "k2" }] });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  expect(s.turn.status).toBe("running");
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.pending?.role).toBe("probe");
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("plan");
  expect(s.plan?.nodes.length).toBe(2);
  s = await step(t, s.id, { type: "plan_accept" });
  expect(s.currentNodeId).toBe("a");
  expect(s.pending?.role).toBe("predict");
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.pending?.role).toBe("check");
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.currentNodeId).toBe("b");
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.events.at(-1)).toMatchObject({ type: "question", role: "check", transfer: true, question: { kind: "open" } });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("wrapup");
  expect(s.pending?.role).toBe("explain_back");
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("done");
  expect(s.turn.status).toBe("idle");
  // Xong buổi thì tự ghi vào đồ thị tri thức.
  expect(s.graphedAt).not.toBeNull();
  const g = await new GraphStore(t.dir).load();
  expect(g.claims.map((c) => c.text)).toEqual(["Mệnh đề A", "Mệnh đề B"]);
  expect(g.claims[0].sources[0]).toMatchObject({ sessionId: s.id, nodeId: "a" });
  expect(g.edges).toHaveLength(1);
  expect(s.usage.at(-1)?.role).toBe("extractor");
  const types = s.events.map((e) => e.type);
  expect(types.slice(0, 3)).toEqual(["goal", "agent_note", "question"]);
  expect(types).toContain("probe_done");
  expect(types.indexOf("plan")).toBeLessThan(types.indexOf("plan_accepted"));
  expect(types.filter((x) => x === "node_done").length).toBe(2);
  expect(types.at(-1)).toBe("finish");
  expect(s.completedNodeIds).toEqual(["a", "b"]);
  const answerEvents = s.events.filter((e) => e.type === "answer");
  expect(answerEvents.every((e) => e.type === "answer" && e.correct === true || (e.type === "answer" && e.correct === null))).toBe(true);
});

test("teacher prompt lists related claims from other sessions with the learner's Obsidian note", async () => {
  const t = await setup();
  const claim = (id: string, text: string, sessionId: string, userNote: string | null) => ({
    id, text, kind: "concept" as const, subjectId: null, sources: [{ sessionId, nodeId: null, eventId: null, note: null }],
    evidence: { correct: 1, total: 2 }, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", userNote,
  });
  await new GraphStore(t.dir).change((g) => ({
    graph: { ...g, claims: [claim("c1", "Tỉ số gia số đo độ dốc cát tuyến", "old", "hình cát tuyến xoay"), claim("c2", "Giới hạn tỉ số gia số là đạo hàm", "id1", null)] },
    out: null,
  }));
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut([{ id: "a", title: "Tỉ số gia số", summary: "độ dốc cát tuyến và giới hạn", dependsOn: [] }, { id: "b", title: "B", summary: "b", dependsOn: ["a"] }]));
  t.queues.teacher.push(predict("a"));
  const s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  await step(t, s.id, { type: "plan_accept" });
  const prompt = t.engine.calls.find((c) => c.role === "teacher")!.prompt;
  expect(prompt).toContain("# Kiến thức cũ liên quan tới bước này");
  expect(prompt).toContain('- Tỉ số gia số đo độ dốc cát tuyến (chưa chắc) — ghi chú của người học: "hình cát tuyến xoay"');
  // Mệnh đề sinh ra từ chính buổi này không được liệt kê là kiến thức cũ.
  expect(s.id).toBe("id1");
  expect(prompt).not.toContain("Giới hạn tỉ số gia số là đạo hàm");
});

test("shuffleChoices reorders options of graded choice questions anywhere in the output and keeps correctIndex on the right option", () => {
  const out = { learnerModel: "m", action: { kind: "ask", questions: [
    { kind: "choice", prompt: "p", options: ["sai1", "ĐÚNG", "sai2", "sai3"], correctIndex: 1 },
    { kind: "choice", prompt: "hồ sơ", options: ["a", "b"], correctIndex: null },
    { kind: "open", prompt: "o", options: null, correctIndex: null },
  ] } };
  const seq = [0, 0, 0];
  let i = 0;
  const r = shuffleChoices(out, () => seq[i++] ?? 0);
  const q = r.action.questions[0];
  const opts = q.options as string[];
  expect(opts[q.correctIndex as number]).toBe("ĐÚNG");
  expect([...opts].sort()).toEqual(["sai1", "sai2", "sai3", "ĐÚNG"].sort());
  expect(opts).not.toEqual(out.action.questions[0].options);
  expect(r.action.questions[1]).toEqual(out.action.questions[1]);
  expect((out.action.questions[0].options as string[])[1]).toBe("ĐÚNG");
  // Phân bố vị trí đáp án đúng đều cho câu 3 phương án (lỗi cũ của answerSlots: dồn 50% về phương án cuối).
  const count = [0, 0, 0];
  for (let k = 0; k < 3000; k++) count[shuffleChoices({ kind: "choice", options: ["x", "y", "z"], correctIndex: 0 }).correctIndex]++;
  for (const c of count) expect(c).toBeGreaterThan(800);
});

test("exportProfile writes the profile note through the exporter", async () => {
  const t = await setup();
  const p = { version: 1, updatedAt: "2026-12-10T10:00:00.000Z", interviewSessionId: null, summary: "s", traits: [], teachingAdjustments: [], experiments: [], adaptedAt: null } as unknown as LearnerProfile;
  await t.orch.exportProfile(p);
  expect(t.exported.profiles).toEqual([p]);
});

test("teacher and coach turns stream drafts; other roles do not", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"));
  const s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  expect((await step(t, s.id, { type: "plan_accept" })).pending?.role).toBe("predict");
  const by = (role: string) => t.engine.calls.filter((c) => c.role === role);
  expect(by("prober").every((c) => c.onDraft === undefined)).toBe(true);
  expect(by("planner").every((c) => c.onDraft === undefined)).toBe(true);
  expect(by("teacher").length).toBeGreaterThan(0);
  expect(by("teacher").every((c) => typeof c.onDraft === "function")).toBe(true);
  // Lượt ra câu đoán chỉ nhận schema của predict: model không thấy trường của các loại lượt khác để trộn vào.
  expect((by("teacher")[0].schema as { properties: { action: { anyOf?: unknown; properties: { kind: { const: string } } } } }).properties.action).toMatchObject({ properties: { kind: { const: "predict" } } });
});

test("draftSink sends the field text at most every ms, only when it changes, and stop() cancels the pending send", async () => {
  vi.useFakeTimers();
  try {
    const sent: { startedAt: string | null; text: string }[] = [];
    const sink = draftSink((d) => sent.push(d), "t0", 100);
    sink.push('{"learnerModel": "lm"');
    expect(sent).toEqual([]);
    sink.push('{"action": {"markdown": "a');
    expect(sent).toEqual([{ startedAt: "t0", text: "a" }]);
    sink.push('{"action": {"markdown": "ab');
    sink.push('{"action": {"markdown": "abc');
    expect(sent.length).toBe(1);
    vi.advanceTimersByTime(100);
    expect(sent.at(-1)).toEqual({ startedAt: "t0", text: "abc" });
    sink.push('{"action": {"markdown": "abc"');
    vi.advanceTimersByTime(100);
    expect(sent.length).toBe(2);
    sink.push('{"action": {"markdown": "abcd');
    sink.push('{"action": {"markdown": "abcde');
    sink.stop();
    vi.advanceTimersByTime(500);
    expect(sent.map((x) => x.text)).toEqual(["a", "abc", "abcd"]);
  } finally {
    vi.useRealTimers();
  }
});

test("stop_probe goes straight to planner with probe_done.stoppedByLearner true", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk());
  t.queues.planner.push(planOut());
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  const s = await step(t, s0.id, { type: "stop_probe" });
  expect(s.events.find((e) => e.type === "probe_done")).toMatchObject({ stoppedByLearner: true, summary: null });
  expect(s.phase).toBe("plan");
  expect(s.plan).not.toBeNull();
  expect(s.pending).toBeNull();
});

test("plan_revise reruns planner with the feedback; plan_accept sets currentNodeId to the first topo node", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  const reversed = [{ id: "z", title: "Z", summary: "z", dependsOn: ["y"] }, { id: "y", title: "Y", summary: "y", dependsOn: [] }];
  t.queues.planner.push(planOut(), planOut(reversed));
  t.queues.teacher.push(predict("y"));
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  const s1 = await step(t, s0.id, { type: "plan_revise", feedback: "Ngắn hơn" });
  expect(t.engine.calls.findLast((c) => c.role !== "reviewer")?.prompt).toContain("Ngắn hơn");
  expect(s1.plan?.nodes.map((n) => n.id)).toEqual(["z", "y"]);
  const s2 = await step(t, s0.id, { type: "plan_accept" });
  expect(s2.currentNodeId).toBe("y");
  expect(s2.phase).toBe("teach");
  expect(s2.planAccepted).toBe(true);
});

test("answers not matching pending ids → InputError and no new events", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk(2));
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  const s = (await t.sessions.load(s0.id))!;
  const n = s.events.length;
  const one = answersFor(s).slice(0, 1);
  await expect(t.orch.submit(s.id, { type: "answers", answers: one })).rejects.toBeInstanceOf(InputError);
  await expect(t.orch.submit(s.id, { type: "answers", answers: [...answersFor(s), answersFor(s)[0]] })).rejects.toBeInstanceOf(InputError);
  await expect(t.orch.submit(s.id, { type: "answers", answers: answersFor(s, { choiceIndex: 9 }) })).rejects.toBeInstanceOf(InputError);
  await expect(t.orch.submit(s.id, { type: "plan_accept" })).rejects.toBeInstanceOf(InputError);
  expect((await t.sessions.load(s.id))!.events.length).toBe(n);
});

test("submit while running → ConflictError", async () => {
  const t = await setup();
  let release!: () => void;
  let entered!: () => void;
  const inEngine = new Promise<void>((r) => { entered = r; });
  t.queues.prober.push(() => new Promise((r) => { release = () => r(probeAsk()); entered(); }));
  const s = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await expect(t.orch.submit(s.id, { type: "stop_probe" })).rejects.toBeInstanceOf(ConflictError);
  await inEngine;
  release();
  await t.orch.idle(s.id);
});

test("two invalid outputs → turn error with Vietnamese message; retry reruns the same role and expect", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk(0), probeAsk(0), probeAsk(1));
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  let s = (await t.sessions.load(s0.id))!;
  expect(s.turn.status).toBe("error");
  expect(s.turn.error).toMatch(/^AI trả lời sai định dạng 2 lần: /);
  expect(s.turn).toMatchObject({ role: "prober", expect: "ask_or_done" });
  s = await step(t, s.id, { type: "retry" });
  expect(s.turn.status).toBe("idle");
  expect(s.pending?.questions.length).toBe(1);
  expect(t.engine.calls.findLast((c) => c.role !== "reviewer")).toMatchObject({ role: "prober", expect: "ask_or_done" });
});

test("Stop works right after start and between chained turns: the next turn never calls the model", async () => {
  // Ngay sau khi tạo buổi, trước lượt đầu tiên.
  let t = await setup();
  t.queues.prober.push(probeAsk());
  let s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.abort(s0.id);
  await t.orch.idle(s0.id);
  expect((await t.sessions.load(s0.id))!.turn).toMatchObject({ status: "error", error: "Đã dừng." });
  expect(t.engine.calls.filter((c) => c.role === "prober")).toHaveLength(0);

  // Giữa hai lượt nối tiếp: dò xong → lập lộ trình chạy luôn; bấm Dừng đúng lúc chuyển lượt.
  t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  const id = s0.id;
  t.hub.subscribe(id, (s) => { if (s.turn.status === "running" && s.turn.role === "planner") void t.orch.abort(id); });
  await t.orch.idle(id);
  expect((await t.sessions.load(id))!.turn).toMatchObject({ status: "error", role: "planner", error: "Đã dừng." });
  expect(t.engine.calls.filter((c) => c.role === "planner")).toHaveLength(0);
});

test("stopAll (server shutdown) stops running turns and waits for their error state to be saved", async () => {
  const t = await setup();
  const inEngine = new Promise<void>((entered) => t.queues.prober.push((req: EngineRequest) => {
    entered();
    return new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new EngineError("Đã dừng.", true))));
  }));
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await inEngine;
  await t.orch.stopAll(1000);
  expect((await t.sessions.load(s0.id))!.turn).toMatchObject({ status: "error", error: "Đã dừng." });
});

test("abort → turn error 'Đã dừng.'; retry afterwards succeeds", async () => {
  const t = await setup();
  const inEngine = new Promise<void>((entered) => t.queues.prober.push((req: EngineRequest) => {
    entered();
    return new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new EngineError("Đã dừng.", true))));
  }));
  t.queues.prober.push(probeAsk());
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await inEngine;
  await t.orch.abort(s0.id);
  await t.orch.idle(s0.id);
  let s = (await t.sessions.load(s0.id))!;
  expect(s.turn).toMatchObject({ status: "error", error: "Đã dừng." });
  s = await step(t, s.id, { type: "retry" });
  expect(s.turn.status).toBe("idle");
  expect(s.pending?.role).toBe("probe");
});

test("recover turns running sessions into error and they can be retried", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk());
  t.queues.prober.push(probeAsk());
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  const stuck = (await t.sessions.load(s0.id))!;
  await t.sessions.save({ ...stuck, pending: null, turn: { status: "running", role: "prober", expect: "ask_or_done", error: null, startedAt: "x" } });
  expect(await t.orch.recover()).toBe(1);
  let s = (await t.sessions.load(s0.id))!;
  expect(s.turn).toMatchObject({ status: "error", error: "Lượt trước bị gián đoạn (server khởi động lại). Bấm Thử lại." });
  s = await step(t, s.id, { type: "retry" });
  expect(s.turn.status).toBe("idle");
});

test("a graph write cut off by a server restart leaves the finished session idle with a note, not an error hiding its end", async () => {
  const t = await setup();
  await t.sessions.save(makeSessionForTest({ id: "done1", phase: "done", turn: { status: "running", role: "extractor", expect: "extract", error: null, startedAt: "x" } }));
  expect(await t.orch.recover()).toBe(1);
  const s = (await t.sessions.load("done1"))!;
  expect(s.turn.status).toBe("idle");
  expect(s.events.at(-1)).toMatchObject({ type: "feedback", text: expect.stringContaining("Ghi vào đồ thị") });
});

test("profile flow: ask → answers → stop_interview → done; profile saved with interviewSessionId; exportProfile called", async () => {
  const t = await setup();
  const pAsk = { notes: "n", action: { kind: "ask", dimension: "goals", questions: [choiceQ({ correctIndex: null, explanation: null })] } };
  t.queues.profiler.push(
    pAsk, pAsk,
    { notes: "n", action: { kind: "done", profile: { summary: "Bạn thích ví dụ", traits: [1, 2, 3].map((i) => ({ dimension: "goals", label: `t${i}`, value: "v", evidence: "e", confidence: "low" })), teachingAdjustments: ["a", "b", "c"] } } },
  );
  const s0 = await t.orch.createProfileSession();
  expect(s0.title).toBe("Khám phá cách bạn học");
  await t.orch.idle(s0.id);
  let s = (await t.sessions.load(s0.id))!;
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.events.find((e) => e.type === "answer")).toMatchObject({ correct: null });
  s = await step(t, s.id, { type: "stop_interview" });
  expect(t.engine.calls.findLast((c) => c.role !== "reviewer")?.expect).toBe("done");
  expect(s.phase).toBe("done");
  const p = await loadProfile(t.dir);
  expect(p).toMatchObject({ version: 1, interviewSessionId: s.id, summary: "Bạn thích ví dụ" });
  expect(t.exported.profiles.length).toBe(1);
});

test("myQuestions become openQuestions with a learner_questions event", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"));
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  let s = await step(t, s0.id, { type: "plan_accept" });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s, { myQuestions: ["Vì sao chia cho h?", "  "] }) });
  expect(s.openQuestions).toEqual([{ id: expect.any(String), text: "Vì sao chia cho h?", status: "open", returnNodeId: null, askedAt: "2026-12-10T10:00:00.000Z" }]);
  expect(s.events.find((e) => e.type === "learner_questions")).toMatchObject({ questionIds: [s.openQuestions[0].id] });
});

test("check flow: probe ask → answers → done with assessment → phase report; continue_learning → planner; end_session → done", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk(), probeDone(assessment));
  t.queues.planner.push(planOut());
  const s0 = await t.orch.createLearnSession({ goal: "Kiểm tra", context: "", goalType: "check" });
  await t.orch.idle(s0.id);
  let s = (await t.sessions.load(s0.id))!;
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("report");
  expect(s.assessment).toEqual(assessment);
  await expect(t.orch.submit(s.id, { type: "plan_accept" })).rejects.toBeInstanceOf(InputError);
  s = await step(t, s.id, { type: "continue_learning" });
  expect(s.phase).toBe("plan");
  expect(t.engine.calls.findLast((c) => c.role !== "reviewer")?.prompt).toContain("# Kết quả kiểm tra");

  t.queues.prober.push(probeAsk(1), probeDone(assessment));
  const s1 = await t.orch.createLearnSession({ goal: "Kiểm tra 2", context: "", goalType: "check" });
  await t.orch.idle(s1.id);
  await step(t, s1.id, { type: "answers", answers: answersFor((await t.sessions.load(s1.id))!) });
  const ended = await step(t, s1.id, { type: "end_session" });
  expect(ended.phase).toBe("done");
});

test("a check session ended right after its report has no lesson to put in the graph: extract is refused, no model call", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk(1), probeDone(assessment));
  const s0 = await t.orch.createLearnSession({ goal: "Kiểm tra", context: "", goalType: "check" });
  await t.orch.idle(s0.id);
  await step(t, s0.id, { type: "answers", answers: answersFor((await t.sessions.load(s0.id))!) });
  const ended = await step(t, s0.id, { type: "end_session" });
  expect(ended.phase).toBe("done");
  const calls = t.engine.calls.length;
  await expect(t.orch.extract(ended.id)).rejects.toBeInstanceOf(InputError);
  expect(t.engine.calls.length).toBe(calls);
  expect((await t.sessions.load(ended.id))!.turn.status).toBe("idle");
});

test("stop_probe in check mode runs prober with expect 'done' and lands in report", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk(), probeAsk(), probeDone(assessment));
  const s0 = await t.orch.createLearnSession({ goal: "Kiểm tra", context: "", goalType: "check" });
  await t.orch.idle(s0.id);
  await step(t, s0.id, { type: "answers", answers: answersFor((await t.sessions.load(s0.id))!) });
  const s = await step(t, s0.id, { type: "stop_probe" });
  expect(t.engine.calls.findLast((c) => c.role !== "reviewer")?.expect).toBe("done");
  expect(s.phase).toBe("report");
  expect(s.events.find((e) => e.type === "probe_done")).toMatchObject({ stoppedByLearner: true });
});

test("stopping an interview or a level check before any answer is refused: there is nothing to sum up, and the old profile stays", async () => {
  const t = await setup();
  const old: LearnerProfile = {
    version: 1, updatedAt: "2026-12-01T00:00:00.000Z", interviewSessionId: "cu", experiments: [], adaptedAt: null,
    summary: "Hồ sơ thật", traits: [], teachingAdjustments: [],
  };
  await saveProfile(t.dir, old);
  t.queues.profiler.push({ notes: "n", action: { kind: "ask", dimension: "goals", questions: [choiceQ({ correctIndex: null, explanation: null })] } });
  const p0 = await t.orch.createProfileSession();
  await t.orch.idle(p0.id);
  t.queues.prober.push(probeAsk());
  const c0 = await t.orch.createLearnSession({ goal: "Kiểm tra", context: "", goalType: "check" });
  await t.orch.idle(c0.id);
  const calls = t.engine.calls.length;
  await expect(t.orch.submit(p0.id, { type: "stop_interview" })).rejects.toBeInstanceOf(InputError);
  await expect(t.orch.submit(c0.id, { type: "stop_probe" })).rejects.toBeInstanceOf(InputError);
  expect(t.engine.calls.length).toBe(calls);
  expect((await t.sessions.load(p0.id))?.pending?.role).toBe("profile");
  expect((await t.sessions.load(c0.id))?.pending?.role).toBe("probe");
  expect(await loadProfile(t.dir)).toMatchObject({ summary: "Hồ sơ thật", interviewSessionId: "cu" });
});

test("createLearnSession with materials stores text, adds material_added events and passes excerpts to the first prober call; addMaterial → ConflictError while running, InputError on the 31st file", async () => {
  const t = await setup();
  let release!: () => void;
  let entered!: () => void;
  const inEngine = new Promise<void>((r) => { entered = r; });
  t.queues.prober.push(() => new Promise((r) => { release = () => r(probeAsk()); entered(); }));
  const s0 = await t.orch.createLearnSession({ goal: "Đạo hàm", context: "", goalType: "check", materials: [{ name: "chuong3.md", kind: "text", text: "Quy tắc chuỗi cho hàm hợp.", truncated: false }] });
  expect(s0.materials.map((m) => m.name)).toEqual(["chuong3.md"]);
  expect(s0.events.filter((e) => e.type === "material_added").length).toBe(1);
  await expect(t.orch.addMaterial(s0.id, { name: "x.md", kind: "text", text: "x", truncated: false })).rejects.toBeInstanceOf(ConflictError);
  await inEngine;
  release();
  await t.orch.idle(s0.id);
  expect(t.engine.calls[0].prompt).toContain("Quy tắc chuỗi cho hàm hợp.");
  for (let i = 0; i < 29; i++) await t.orch.addMaterial(s0.id, { name: `f${i}.md`, kind: "text", text: `t${i}`, truncated: false });
  expect((await t.sessions.load(s0.id))!.materials.length).toBe(30);
  await expect(t.orch.addMaterial(s0.id, { name: "f31.md", kind: "text", text: "t", truncated: false })).rejects.toBeInstanceOf(InputError);
});

test("demo responder drives a learn session from probe to done through stop_probe, plan_accept and answers", async () => {
  const t = await setup();
  const demo = new FakeEngine(demoResponder);
  const orch = new Orchestrator({
    dir: t.dir, sessions: t.sessions, loadSettings: () => loadSettings(t.dir), loadProfile: async () => null, saveProfile: async () => {},
    engineFor: () => demo, hub: new SessionHub(), exporter: null,
  });
  let s = await orch.createLearnSession({ goal: "Đạo hàm", context: "", goalType: "deep" });
  const go = async (input: Parameters<Orchestrator["submit"]>[1]) => { await orch.submit(s.id, input); await orch.idle(s.id); s = (await t.sessions.load(s.id))!; };
  await orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  await go({ type: "stop_probe" });
  expect(s.turn.error).toBeNull();
  await go({ type: "plan_accept" });
  for (let i = 0; i < 12 && s.phase !== "done"; i++) {
    expect(s.turn.error).toBeNull();
    await go({ type: "answers", answers: answersFor(s) });
  }
  expect(s.turn.error).toBeNull();
  expect(s.phase).toBe("done");
});

test("usage appended per engine call; exportSession called after each save; exporter failure does not fail the turn; hub.publish on every save", async () => {
  const t = await setup({ exporterFails: true });
  t.queues.prober.push(probeAsk(0), probeAsk(1));
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  const s = (await t.sessions.load(s0.id))!;
  expect(s.turn.status).toBe("idle");
  expect(s.usage).toHaveLength(1);
  expect(s.usage[0]).toMatchObject({ role: "prober", engine: "fake", input: 20, output: 10, model: "sonnet", effort: "medium" });
  expect(t.exported.sessions.length).toBeGreaterThanOrEqual(2);
  expect(t.published.length).toBe(t.exported.sessions.length);
  expect(t.published.at(-1)?.turn.status).toBe("idle");
});


test("a failed graph extraction leaves the session done and idle with a note; extract() retries it; prober then sees related claims", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  t.queues.extractor.push(() => { throw new EngineError("Hết hạn mức", true); });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm và độ dốc", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  for (let i = 0; i < 5; i++) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("done");
  expect(s.turn.status).toBe("idle");
  expect(s.graphedAt).toBeNull();
  expect(s.events.at(-1)).toMatchObject({ type: "feedback" });
  t.queues.extractor.push({ claims: [{ key: "k1", text: "Đạo hàm là độ dốc tức thời", kind: "concept", nodeId: "a" }, { key: "k2", text: "Đạo hàm của x² là 2x", kind: "fact", nodeId: "b" }], same: [], inferences: [] });
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  expect((await t.sessions.load(s.id))!.graphedAt).not.toBeNull();
  await expect(t.orch.extract(s.id)).rejects.toBeInstanceOf(InputError);
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  const s2 = await t.orch.createLearnSession({ goal: "Đạo hàm của hàm hợp, độ dốc", context: "", goalType: "deep" });
  await t.orch.idle(s2.id);
  const probePrompt = t.engine.calls.filter((c) => c.role === "prober").at(-1)!.prompt;
  expect(probePrompt).toContain("# Đồ thị tri thức liên quan");
  expect(probePrompt).toContain("Đạo hàm là độ dốc tức thời");
});

test("a subject deleted while a lesson's claims are being written is not left on those claims", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  t.queues.extractor.push(() => { throw new EngineError("Hết hạn mức", true); });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  for (let i = 0; i < 5; i++) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  const sub = await t.orch.subjects.create({ name: "Giải tích", field: "Toán" });
  await t.orch.subjects.assign(s.id, sub.id);
  // Môn bị xóa hẳn (gỡ môn, dọn đồ thị) ngay sau khi lượt ghi đã đọc môn của buổi (lần đọc đầu tiên sau khi AI trả kết quả),
  // trước khi nó ghi đồ thị.
  let armed = false;
  const resolver = t.orch.subjects.resolver.bind(t.orch.subjects);
  t.orch.subjects.resolver = async () => {
    const r = await resolver();
    if (armed) {
      armed = false;
      await t.orch.subjects.remove(sub.id);
      await t.orch.graph.change((g) => ({ graph: { ...g, claims: g.claims.map((c) => (c.subjectId === sub.id ? { ...c, subjectId: null } : c)) }, out: null }));
      await t.orch.subjects.finishRemove(sub.id);
    }
    return r;
  };
  t.queues.extractor.push(() => { armed = true; return { claims: [{ key: "k1", text: "Đạo hàm là độ dốc tức thời", kind: "concept", nodeId: "a" }, { key: "k2", text: "Đạo hàm của x² là 2x", kind: "fact", nodeId: "b" }], same: [], inferences: [] }; });
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  expect((await t.sessions.load(s.id))!.graphedAt).not.toBeNull();
  expect((await t.orch.graph.load()).claims.map((c) => c.subjectId)).toEqual([null, null]);
});

test("a lesson write whose cleanup of a just-deleted subject failed clears that subject and writes the claims' notes when retried", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  t.queues.extractor.push(() => { throw new EngineError("Hết hạn mức", true); });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  for (let i = 0; i < 5; i++) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  const sub = await t.orch.subjects.create({ name: "Giải tích", field: "Toán" });
  await t.orch.subjects.assign(s.id, sub.id);
  // Môn bị xóa hẳn ngay sau khi lượt ghi đọc môn của buổi; lượt ghi gắn môn đó vào mệnh đề, rồi lần dọn của nó ghi đồ thị lỗi.
  let armed = false;
  let failNext = 0;
  const resolver = t.orch.subjects.resolver.bind(t.orch.subjects);
  t.orch.subjects.resolver = async () => {
    const r = await resolver();
    if (armed) {
      armed = false;
      await t.orch.subjects.remove(sub.id);
      await t.orch.graph.change((g) => ({ graph: { ...g, claims: g.claims.map((c) => (c.subjectId === sub.id ? { ...c, subjectId: null } : c)) }, out: null }));
      await t.orch.subjects.finishRemove(sub.id);
      failNext = 2;
    }
    return r;
  };
  const change = t.orch.graph.change.bind(t.orch.graph);
  t.orch.graph.change = (<T>(fn: Parameters<typeof change<T>>[0]) => (failNext && --failNext === 0 ? Promise.reject(new Error("EIO: graph.json")) : change(fn))) as typeof change;
  const out = { claims: [{ key: "k1", text: "Đạo hàm là độ dốc tức thời", kind: "concept", nodeId: "a" }, { key: "k2", text: "Đạo hàm của x² là 2x", kind: "fact", nodeId: "b" }], same: [], inferences: [] };
  t.queues.extractor.push(() => { armed = true; return out; }, out);
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  expect((await t.sessions.load(s.id))!.graphedAt).toBeNull();
  expect((await t.orch.graph.load()).claims.map((c) => c.subjectId)).toEqual([sub.id, sub.id]);
  t.exported.claims.length = 0;
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  expect((await t.sessions.load(s.id))!.graphedAt).not.toBeNull();
  const claims = (await t.orch.graph.load()).claims;
  expect(claims.map((c) => c.subjectId)).toEqual([null, null]);
  await vi.waitFor(() => expect(new Set(t.exported.claims)).toEqual(new Set(claims.map((c) => c.id))));
});

test("stopping the graph extraction leaves the finished session idle with a note, not in an error state", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  const inEngine = new Promise<void>((entered) => t.queues.extractor.push((req: EngineRequest) => {
    entered();
    return new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new EngineError("Đã dừng.", true))));
  }));
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  for (let i = 0; i < 4; i++) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  await t.orch.submit(s.id, { type: "answers", answers: answersFor(s) });
  await inEngine;
  await t.orch.abort(s.id);
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.phase).toBe("done");
  expect(s.turn.status).toBe("idle");
  expect(s.graphedAt).toBeNull();
  expect(s.events.at(-1)).toMatchObject({ type: "feedback", text: expect.stringContaining("Đã dừng ghi") });
});

test("a review session's extractor sees the original session's claims first, so it merges instead of duplicating", async () => {
  const t = await setup();
  const claim = (id: string, text: string, sessionId: string) => ({
    id, text, kind: "concept" as const, subjectId: null, sources: [{ sessionId, nodeId: null, eventId: null, note: null }],
    evidence: { correct: 0, total: 0 }, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", userNote: null,
  });
  await new GraphStore(t.dir).change((g) => ({ graph: { ...g, claims: [claim("c1", "Một mệnh đề không trùng từ nào", "root1"), claim("c2", "Mệnh đề của buổi khác", "other")] }, out: null }));
  const review = makeSessionForTest({ id: "rv1", reviewOf: "root1", goal: "Ôn lại đạo hàm" });
  const related = await (t.orch as unknown as { context: { relatedFor(s: Session): Promise<{ id: string }[]> } }).context.relatedFor(review);
  expect(related[0].id).toBe("c1");
  expect(related.map((c) => c.id)).not.toContain("c2");
});

test("a long session's own claims are never cut from the extractor's list, so a step that has claims is not written again", async () => {
  const t = await setup();
  const claim = (id: string, sessionId: string, nodeId: string | null) => ({
    id, text: `Mệnh đề đạo hàm ${id}`, kind: "concept" as const, subjectId: null, sources: [{ sessionId, nodeId, eventId: null, note: null }],
    evidence: { correct: 0, total: 0 }, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", userNote: null,
  });
  // 75 mệnh đề của chính buổi (ghi giữa buổi nhiều lần) và 10 mệnh đề liên quan của buổi khác.
  const own = Array.from({ length: 75 }, (_, i) => claim(`own${i}`, "s1", `n${i % 5}`));
  const others = Array.from({ length: 10 }, (_, i) => claim(`x${i}`, "other", null));
  await new GraphStore(t.dir).change((g) => ({ graph: { ...g, claims: [...others, ...own] }, out: null }));
  const s = makeSessionForTest({ id: "s1", goal: "Hiểu đạo hàm", graphedThrough: "e0" });
  const related = await (t.orch as unknown as { context: { relatedFor(s: Session): Promise<{ id: string }[]> } }).context.relatedFor(s);
  const ids = related.map((c) => c.id);
  expect(own.every((c) => ids.includes(c.id))).toBe(true);
  expect(ids.filter((id) => id.startsWith("x"))).toHaveLength(0);
});

test("part of a session can be written to the graph mid-lesson; the final write only sends what came after, and counts each check once", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  const prompts: string[] = [];
  t.queues.extractor.push((r: EngineRequest) => { prompts.push(r.prompt); return { claims: [{ key: "k1", text: "Mệnh đề A", kind: "concept", nodeId: "a" }], same: [], inferences: [] }; });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  // Trước bài giảng đầu tiên thì chưa có gì để ghi.
  await expect(t.orch.extract(s.id)).rejects.toBeInstanceOf(InputError);
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.currentNodeId).toBe("b");
  const pendingBefore = s.pending;
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.phase).toBe("teach");
  expect(s.graphedAt).toBeNull();
  // Chỉ ghi các bước đã xong: mốc dừng ngay trước sự kiện đầu tiên của nút b đang học (câu đoán của b).
  const firstB = s.events.findIndex((e) => e.type === "question" && e.nodeId === "b");
  expect(s.graphedThrough).toBe(s.events[firstB - 1].id);
  expect(s.pending).toEqual(pendingBefore);
  expect(prompts[0]).toContain("Buổi đang học dở");
  let g = await new GraphStore(t.dir).load();
  expect(g.claims.map((c) => c.text)).toEqual(["Mệnh đề A"]);
  const a = g.claims[0];
  expect(a.evidence).toMatchObject({ correct: 1, total: 1 });
  // Không có bài giảng mới thì chưa ghi tiếp được.
  await expect(t.orch.extract(s.id)).rejects.toBeInstanceOf(InputError);
  // Học nốt; lần ghi cuối buổi chỉ thấy bước b và mệnh đề A đã ghi.
  t.queues.extractor.push((r: EngineRequest) => { prompts.push(r.prompt); return { claims: [{ key: "k1", text: "Mệnh đề B", kind: "fact", nodeId: "b" }], same: [], inferences: [{ premises: [a.id], conclusion: "k1" }] }; });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("done");
  expect(s.graphedAt).not.toBeNull();
  expect(prompts[1]).toContain("Học b");
  expect(prompts[1]).not.toContain("Học a");
  expect(prompts[1]).toContain(`[${a.id}] Mệnh đề A`);
  g = await new GraphStore(t.dir).load();
  expect(g.claims.map((c) => c.text)).toEqual(["Mệnh đề A", "Mệnh đề B"]);
  expect(g.claims[0].evidence).toMatchObject({ correct: 1, total: 1 });
  expect(g.edges).toEqual([{ from: a.id, to: g.claims[1].id }]);
});

async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("hết giờ chờ");
}

test("a new learn session sends the researcher off in the background; the probe runs meanwhile and the sources land on the session", async () => {
  const t = await setup({ autoResearch: true });
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const src = (i: number) => ({ title: `Nguồn ${i}`, url: `https://example.org/${i}`, type: "article", why: "tốt", level: "beginner", priority: 1 });
  t.queues.researcher.push(async () => { await gate; return { sources: [src(1), src(2), src(3)] }; });
  t.queues.prober.push(probeAsk());
  const s0 = await t.orch.createLearnSession({ goal: "Hiểu transformer", context: "", goalType: "deep" });
  expect(s0.researchStartedAt).not.toBeNull();
  await t.orch.idle(s0.id);
  // Câu dò đã ra trong lúc tìm nguồn còn chạy.
  let s = (await t.sessions.load(s0.id))!;
  expect(s.pending?.role).toBe("probe");
  expect(s.researchStartedAt).not.toBeNull();
  release();
  await until(async () => (await t.sessions.load(s0.id))!.researchStartedAt === null);
  s = (await t.sessions.load(s0.id))!;
  expect(s.sources.map((x) => x.title)).toEqual(["Nguồn 1", "Nguồn 2", "Nguồn 3"]);
  expect(s.pending?.role).toBe("probe");
  expect(s.usage.some((u) => u.role === "researcher")).toBe(true);
});

test("background research that fails only clears its flag; nothing is sent when the setting is off", async () => {
  const t = await setup({ autoResearch: true });
  t.queues.researcher.push(() => { throw new EngineError("mạng hỏng", false); });
  t.queues.prober.push(probeAsk(), probeAsk());
  const s0 = await t.orch.createLearnSession({ goal: "Hiểu transformer", context: "", goalType: "deep" });
  await until(async () => (await t.sessions.load(s0.id))!.researchStartedAt === null);
  await t.orch.idle(s0.id);
  const s = (await t.sessions.load(s0.id))!;
  expect(s.sources).toEqual([]);
  expect(s.turn.status).toBe("idle");
  const { saveSettings } = await import("../server/store/settings");
  await saveSettings(t.dir, { ...(await loadSettings(t.dir)), autoResearch: false });
  const s1 = await t.orch.createLearnSession({ goal: "Học B", context: "", goalType: "deep" });
  expect(s1.researchStartedAt).toBeNull();
});

test("a lecture the teacher marks for illustration is drawn in the background and tied to that lecture", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  const withPicture = { ...explain("a"), action: { ...explain("a").action, illustrate: { kind: "svg", idea: "Vẽ cát tuyến tiến về tiếp tuyến" } } };
  t.queues.teacher.push(predict("a"), withPicture);
  let idea = "";
  t.queues.illustrator.push((r: EngineRequest) => { idea = r.prompt; return { kind: "svg", title: "Cát tuyến", caption: "c", content: '<svg viewBox="0 0 10 10"><line x1="0" y1="0" x2="10" y2="10" stroke="white"/></svg>' }; });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  const lecture = s.events.findLast((e) => e.type === "explanation")!;
  await until(async () => (await t.sessions.load(s.id))!.events.some((e) => e.type === "illustration"));
  s = (await t.sessions.load(s.id))!;
  expect(s.events.find((e) => e.type === "illustration")).toMatchObject({ forEventId: lecture.id, kind: "svg" });
  expect(idea).toContain("Gia sư đề xuất");
  expect(s.pending?.role).toBe("check");
});

test("writing to the graph mid-lesson leaves the step in progress for later, so its pending check still counts once answered", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  const prompts: string[] = [];
  t.queues.extractor.push((r: EngineRequest) => { prompts.push(r.prompt); return { claims: [{ key: "k1", text: "Mệnh đề A", kind: "concept", nodeId: "a" }], same: [], inferences: [] }; });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  // Nút a đã giảng, câu kiểm tra a đang chờ, chưa nút nào xong: chưa có gì để ghi.
  expect(s.pending?.role).toBe("check");
  await expect(t.orch.extract(s.id)).rejects.toThrow("Học xong bước này rồi mới ghi được");
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  // Nút a xong; nút b đã giảng và câu kiểm tra b đang chờ.
  expect(s.currentNodeId).toBe("b");
  expect(s.pending?.role).toBe("check");
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  expect(prompts[0]).toContain("Học a");
  expect(prompts[0]).not.toContain("Học b");
  t.queues.extractor.push((r: EngineRequest) => { prompts.push(r.prompt); return { claims: [{ key: "k2", text: "Mệnh đề B", kind: "fact", nodeId: "b" }], same: [], inferences: [] }; });
  s = (await t.sessions.load(s.id))!;
  // Trả lời câu kiểm tra b (đúng), rồi phần tổng kết.
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("done");
  expect(prompts[1]).toContain("Học b");
  const g = await new GraphStore(t.dir).load();
  expect(g.claims.find((c) => c.text === "Mệnh đề B")!.evidence).toMatchObject({ correct: 1, total: 1 });
});

test("after writing everything to the graph while wrapping up, finishing the session marks it written without another AI call", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  for (let i = 0; i < 4; i++) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("wrapup");
  t.queues.extractor.push({ claims: [{ key: "k1", text: "Mệnh đề A", kind: "concept", nodeId: "a" }, { key: "k2", text: "Mệnh đề B", kind: "fact", nodeId: "b" }], same: [], inferences: [] });
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  // Không còn output nào cho extractor: nếu app gọi lần nữa thì lượt đó lỗi.
  s = await step(t, (await t.sessions.load(s.id))!.id, { type: "answers", answers: answersFor((await t.sessions.load(s.id))!) });
  expect(s.phase).toBe("done");
  expect(s.turn.status).toBe("idle");
  expect(s.graphedAt).not.toBeNull();
  expect(t.engine.calls.filter((c) => c.role === "extractor")).toHaveLength(1);
});

test("finishing the profile interview keeps changes saved to the profile while the AI was summarising", async () => {
  const t = await setup();
  const { updateProfile: updateStored } = await import("../server/store/profile");
  await saveProfile(t.dir, { version: 1, updatedAt: "2026-12-10T00:00:00.000Z", interviewSessionId: null, summary: "cũ", traits: [], teachingAdjustments: ["bỏ đi"], experiments: [], adaptedAt: null });
  const done = { notes: "n", action: { kind: "done", profile: { summary: "Bạn thích ví dụ", traits: [1, 2, 3].map((i) => ({ dimension: "goals", label: `t${i}`, value: "v", evidence: "e", confidence: "low" })), teachingAdjustments: ["a", "b", "c", "bỏ đi"] } } };
  const pAsk = { notes: "n", action: { kind: "ask", dimension: "goals", questions: [choiceQ({ correctIndex: null, explanation: null })] } };
  t.queues.profiler.push(pAsk, pAsk, async () => {
    // Trong lúc AI đang tổng hợp, người học chấp nhận một đề xuất điều chỉnh: thêm một điều chỉnh, gỡ một điều chỉnh cũ.
    await updateStored(t.dir, (old) => ({ ...old!, adaptedAt: "2026-12-12T09:00:00.000Z", teachingAdjustments: ["thêm ví dụ số"] }));
    return done;
  });
  const s0 = await t.orch.createProfileSession();
  await t.orch.idle(s0.id);
  let s = (await t.sessions.load(s0.id))!;
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  s = await step(t, s.id, { type: "stop_interview" });
  expect(s.phase).toBe("done");
  const p = await loadProfile(t.dir);
  expect(p).toMatchObject({ summary: "Bạn thích ví dụ", adaptedAt: "2026-12-12T09:00:00.000Z" });
  expect(p!.teachingAdjustments).toEqual(["a", "b", "c", "thêm ví dụ số"]);
});

test("if saving the session fails after a tutor turn, Thử lại runs that same turn again, not the next one on top of it", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), explain("a"));
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  const realSave = t.sessions.save.bind(t.sessions);
  let armed = true;
  t.sessions.save = (async (x: Session) => {
    if (armed && x.events.some((e) => e.type === "explanation")) { armed = false; throw Object.assign(new Error("EBUSY: sessions"), { code: "EBUSY" }); }
    return realSave(x);
  }) as typeof t.sessions.save;
  s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.turn).toMatchObject({ status: "error", expect: "explain" });
  expect(s.events.filter((e) => e.type === "explanation")).toHaveLength(0);
  s = await step(t, s.id, { type: "retry" });
  expect(s.turn.status).toBe("idle");
  expect(s.events.filter((e) => e.type === "explanation")).toHaveLength(1);
});

test("an extraction already written to the graph is not written again when the session save failed and the write is retried", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  const out = { claims: [{ key: "k1", text: "Mệnh đề A", kind: "concept", nodeId: "a" }, { key: "k2", text: "Mệnh đề B", kind: "fact", nodeId: "b" }], same: [], inferences: [] };
  t.queues.extractor.push(out, out);
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  const realSave = t.sessions.save.bind(t.sessions);
  let armed = true;
  t.sessions.save = (async (x: Session) => {
    if (armed && x.graphedAt) { armed = false; throw Object.assign(new Error("EBUSY: sessions"), { code: "EBUSY" }); }
    return realSave(x);
  }) as typeof t.sessions.save;
  for (let i = 0; i < 5; i++) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  expect(s.phase).toBe("done");
  expect(s.graphedAt).toBeNull();
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.graphedAt).not.toBeNull();
  const g = await new GraphStore(t.dir).load();
  expect(g.claims.map((c) => [c.sources.length, c.evidence.total])).toEqual([[1, 1], [1, 1]]);
});

test("a mid-session graph write whose session save failed is not counted again when more is learned before the next write", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  // Extractor trả mệnh đề cho đúng các bước có trong mục "Các bước đã học" của prompt.
  const byPrompt = (r: EngineRequest) => {
    const sec = r.prompt.split(/^# /m).find((x) => x.startsWith("Các bước đã học")) ?? "";
    const ids = [...sec.matchAll(/^- (\w+): /gm)].map((m) => m[1]);
    return { claims: ids.map((n) => ({ key: `k${n}`, text: `Mệnh đề ${n.toUpperCase()}`, kind: "concept", nodeId: n })), same: [], inferences: [] };
  };
  t.queues.extractor.push(byPrompt, byPrompt, byPrompt);
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  while (!s.completedNodeIds.includes("a")) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  // Ghi phần đã học (bước a) vào đồ thị thành công, nhưng lưu buổi lỗi: buổi không biết là đã ghi.
  const realSave = t.sessions.save.bind(t.sessions);
  let armed = true;
  t.sessions.save = (async (x: Session) => {
    if (armed && x.graphedThrough) { armed = false; throw Object.assign(new Error("EBUSY: sessions"), { code: "EBUSY" }); }
    return realSave(x);
  }) as typeof t.sessions.save;
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.graphedThrough).toBeNull();
  // Học tiếp bước b tới hết buổi; buổi xong tự ghi phần còn lại.
  while (s.phase !== "done") s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  await t.orch.idle(s.id);
  const g = await new GraphStore(t.dir).load();
  const A = g.claims.find((c) => c.text === "Mệnh đề A")!;
  expect(A.sources).toHaveLength(1);
  expect(A.evidence.total).toBeLessThanOrEqual(1);
  expect(g.claims.some((c) => c.text === "Mệnh đề B")).toBe(true);
});

test("a graph read error at the start of a graph write does not leave the session stuck running; writing again works", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  t.queues.extractor.push({ claims: [{ key: "k1", text: "Mệnh đề A", kind: "concept", nodeId: "a" }], same: [], inferences: [] });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  while (!s.completedNodeIds.includes("a")) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  const graph = (t.orch as unknown as { graph: GraphStore }).graph;
  const realLoad = graph.load.bind(graph);
  let fail = true;
  graph.load = (async () => { if (fail) { fail = false; throw Object.assign(new Error("EIO: graph.json"), { code: "EIO" }); } return realLoad(); }) as typeof graph.load;
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  // Lượt ghi đồ thị lỗi: buổi về trạng thái rảnh kèm ghi chú, bấm "Ghi vào đồ thị" lại được (không kẹt "đang chạy").
  expect(s.turn.status).toBe("idle");
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.graphedThrough).not.toBeNull();
});

test("a mid-session graph write whose subject cleanup fails still exports the notes of the claims it wrote", async () => {
  const t = await setup();
  t.queues.prober.push(probeDone());
  t.queues.planner.push(planOut());
  t.queues.teacher.push(predict("a"), explain("a"), advance("a", "b"), explain("b"), advance("b", null), explainBack, finish);
  t.queues.extractor.push({ claims: [{ key: "k1", text: "Mệnh đề A", kind: "concept", nodeId: "a" }], same: [], inferences: [] });
  let s = await t.orch.createLearnSession({ goal: "Hiểu đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = await step(t, s.id, { type: "plan_accept" });
  while (!s.completedNodeIds.includes("a")) s = await step(t, s.id, { type: "answers", answers: answersFor(s) });
  const orch = t.orch as unknown as { dropDeletedSubjects: () => Promise<void> };
  orch.dropDeletedSubjects = async () => { throw Object.assign(new Error("EIO: subjects.json"), { code: "EIO" }); };
  await t.orch.extract(s.id);
  await t.orch.idle(s.id);
  const g = await new GraphStore(t.dir).load();
  const A = g.claims.find((c) => c.text === "Mệnh đề A")!;
  expect(t.exported.claims).toContain(A.id);
});

test("R40-04: removing a material whose session save fails keeps the material's text", async () => {
  const { saveMaterialText, loadMaterialTexts } = await import("../server/store/materials");
  const t = await setup();
  const meta = { id: "m1", name: "study.md", kind: "text" as const, chars: 5, truncated: false, addedAt: "2026-12-10T10:00:00.000Z" };
  const s = makeSessionForTest({ id: "s1", materials: [meta] });
  await t.sessions.save(s);
  await saveMaterialText(t.dir, s.id, meta.id, "study");
  const realSave = t.sessions.save.bind(t.sessions);
  t.sessions.save = async () => { throw Object.assign(new Error("EIO"), { code: "EIO" }); };
  await expect(t.orch.removeMaterial(s.id, meta.id)).rejects.toThrow("EIO");
  t.sessions.save = realSave;
  expect((await loadMaterialTexts(t.dir, s.id, [meta]))[0].text).toBe("study");
  await t.orch.removeMaterial(s.id, meta.id);
  expect((await t.sessions.load(s.id))!.materials).toEqual([]);
  expect((await loadMaterialTexts(t.dir, s.id, [meta]))[0].text).toBe("");
});

test("R40-05: a turn whose first session read fails does not leave the session stuck running; Stop and Retry work", async () => {
  const t = await setup();
  t.queues.prober.push(probeAsk());
  const s = await t.orch.createLearnSession({ goal: "Học A", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  const realLoad = t.sessions.load.bind(t.sessions);
  // Lượt kế: lần đọc buổi ngay đầu lượt lỗi (chỉ một lần).
  let fails = 0;
  t.sessions.load = async (id: string) => {
    const cur = await realLoad(id);
    if (cur?.turn.status === "running" && fails++ === 0) throw Object.assign(new Error("EIO"), { code: "EIO" });
    return cur;
  };
  t.queues.prober.push(probeAsk());
  await t.orch.submit(s.id, { type: "answers", answers: answersFor((await realLoad(s.id))!) });
  await t.orch.idle(s.id);
  const after = (await realLoad(s.id))!;
  expect(after.turn.status).toBe("error");
  // Thử lại chạy lại được.
  await t.orch.submit(s.id, { type: "retry" } as never);
  await t.orch.idle(s.id);
  expect((await realLoad(s.id))!.turn.status).toBe("idle");
});

test("R40-05: Stop on a session saved as running with no live turn brings it back to an error the learner can retry", async () => {
  const t = await setup();
  const s = makeSessionForTest({ id: "stuck", turn: { status: "running", role: "teacher", expect: "explain_or_advance", error: null, startedAt: "t" } } as never);
  await t.sessions.save(s);
  await t.orch.abort(s.id);
  expect((await t.sessions.load(s.id))!.turn.status).toBe("error");
});

test("R40b NEW-01: recovering a stuck session waits for the session lock and does not overwrite a rename made meanwhile", async () => {
  const t = await setup();
  const s = makeSessionForTest({ id: "stuck2", title: "old", turn: { status: "running", role: "teacher", expect: "explain_or_advance", error: null, startedAt: "t" } } as never);
  await t.sessions.save(s);
  const realSave = t.sessions.save.bind(t.sessions);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let first = true;
  t.sessions.save = async (x: Session) => { if (first) { first = false; await gate; } return realSave(x); };
  // Đổi tên giữ khóa (lưu đang chờ), rồi bấm Dừng.
  const renaming = t.orch.rename(s.id, "new");
  const stopping = t.orch.abort(s.id);
  await new Promise((r) => setTimeout(r, 20));
  release();
  await renaming;
  await stopping;
  const after = (await t.sessions.load(s.id))!;
  expect(after.title).toBe("new");
  expect(after.turn.status).toBe("error");
});

test("R40b NEW-06: when the sessions cannot be read to export the profile note, the export is owed instead of failing the save", async () => {
  const t = await setup();
  let owed = 0;
  (t.orch as unknown as { d: { exporter: Exporter } }).d.exporter.profileLater = async () => { owed++; };
  t.sessions.all = async () => { throw new Error("EIO"); };
  const p = { version: 1 as const, updatedAt: "t", interviewSessionId: null, summary: "s", traits: [], teachingAdjustments: [], experiments: [], adaptedAt: null };
  await expect(t.orch.exportProfile(p)).resolves.toBeUndefined();
  expect(owed).toBe(1);
  expect(t.exported.profiles).toEqual([]);
});
