import { beforeEach, expect, test } from "vitest";
import { planner } from "../server/agents/planner";
import { prober } from "../server/agents/prober";
import { MAX_INTERVIEW, profiler } from "../server/agents/profiler";
import type { RoleContext } from "../server/agents/role";
import { DEFAULT_SETTINGS } from "../server/store/settings";
import { PROFILE_DIMENSIONS, type Assessment, type PlanTurn, type ProbeTurn, type ProfileTurn, type Question, type Session, type SessionEvent } from "../shared/schemas";
import { answer, choiceQ, makeSession, openQ } from "./helpers";

let n = 0;
beforeEach(() => { n = 0; });
const ctx = (session: Session, over: Partial<RoleContext> = {}): RoleContext => ({
  session, profile: null, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null }, settings: DEFAULT_SETTINGS,
  expect: "ask_or_done", now: "2026-12-10T09:00:00.000Z", newId: () => `id${++n}`, materials: [], ...over,
});
const at = "2026-12-10T08:00:00.000Z";
const qEvent = (q: Question, role: "probe" | "profile" = "probe", dimension: SessionEvent extends never ? never : any = null): SessionEvent =>
  ({ id: `ev-${q.id}`, at, type: "question", role, nodeId: null, dimension, question: q });
const aEvent = (questionId: string, extra: Partial<ReturnType<typeof answer>> = {}, correct: boolean | null = true): SessionEvent =>
  ({ id: `ea-${questionId}`, at, type: "answer", answer: answer({ questionId, ...extra }), correct });
const ask = (questions: Question[]): ProbeTurn => ({ learnerModel: "Biết chắc: cộng", action: { kind: "ask", questions } });
const assessment: Assessment = {
  level: "basic", summary: "Nắm cơ bản.", topics: [{ name: "A", status: "solid", evidence: "câu 1 đúng" }, { name: "B", status: "shaky", evidence: "câu 2 sai" }],
  continueFrom: "B", suggestions: ["Ôn B"],
};
const done = (a: Assessment | null = null): ProbeTurn => ({ learnerModel: "m", action: { kind: "done", summary: "Biết chắc A", assessment: a } });
const mat = (text: string) => [{ meta: { id: "m1", name: "giao-trinh.md", kind: "text" as const, chars: text.length, truncated: false, addedAt: at }, text }];

// ---------- prober
test("prober.check rejects 0 or 4 questions, open questions, options outside 3–5, correctIndex out of range", () => {
  const c = ctx(makeSession());
  expect(prober.check(c, ask([choiceQ()]))).toEqual([]);
  expect(prober.check(c, ask([])).length).toBeGreaterThan(0);
  expect(prober.check(c, ask([choiceQ(), choiceQ(), choiceQ(), choiceQ()])).length).toBeGreaterThan(0);
  expect(prober.check(c, ask([openQ()])).length).toBeGreaterThan(0);
  expect(prober.check(c, ask([choiceQ({ options: ["a", "b"], correctIndex: 0 })])).length).toBeGreaterThan(0);
  expect(prober.check(c, ask([choiceQ({ options: ["a", "b", "c", "d", "e", "f"], correctIndex: 0 })])).length).toBeGreaterThan(0);
  expect(prober.check(c, ask([choiceQ({ correctIndex: 3 })])).length).toBeGreaterThan(0);
  expect(prober.check(c, ask([choiceQ({ correctIndex: null })])).length).toBeGreaterThan(0);
});

test("prober.check rejects ask that would exceed 20 probe questions, and rejects ask when expect is 'done'", () => {
  const events = Array.from({ length: 19 }, (_, i) => qEvent(choiceQ({ id: `p${i}` })));
  const s = makeSession({ events });
  expect(prober.check(ctx(s), ask([choiceQ()]))).toEqual([]);
  expect(prober.check(ctx(s), ask([choiceQ(), choiceQ()])).join(" ")).toContain("20");
  expect(prober.check(ctx(makeSession(), { expect: "done" }), ask([choiceQ()])).length).toBeGreaterThan(0);
  expect(prober.check(ctx(makeSession(), { expect: "done" }), done())).toEqual([]);
});

test("prober.apply ask: new ids from newId, question events with role 'probe', pending set, learnerModel updated, next null", () => {
  const s = makeSession();
  const r = prober.apply(ctx(s), ask([choiceQ({ id: "x" }), choiceQ({ id: "y" })]));
  expect(s.events).toEqual([]);
  expect(r.next).toBeNull();
  expect(r.session.learnerModel).toBe("Biết chắc: cộng");
  const qs = r.session.events.filter((e) => e.type === "question");
  expect(qs.map((e) => e.type === "question" && [e.role, e.question.id])).toEqual([["probe", "id1"], ["probe", "id2"]]);
  expect(r.session.pending).toEqual({ role: "probe", nodeId: null, questions: [choiceQ({ id: "id1" }), choiceQ({ id: "id2" })] });
  expect(r.session.updatedAt).toBe("2026-12-10T09:00:00.000Z");
});

test("prober.apply done: phase 'plan', probeSummary, probe_done event, next = { role: 'planner', expect: 'plan' }", () => {
  const r = prober.apply(ctx(makeSession({ pending: { role: "probe", nodeId: null, questions: [] } })), done());
  expect(r.session.phase).toBe("plan");
  expect(r.session.probeSummary).toBe("Biết chắc A");
  expect(r.session.pending).toBeNull();
  expect(r.session.events.at(-1)).toMatchObject({ type: "probe_done", summary: "Biết chắc A", stoppedByLearner: false });
  expect(r.next).toEqual({ role: "planner", expect: "plan" });
});

test("prober.check in check mode: done needs an assessment with 2–15 topics and 1–5 suggestions; other goal types need assessment null", () => {
  const answered = { id: "a1", at: "t", type: "answer" as const, answer: { questionId: "q1", choiceIndex: 0, text: null, dontKnow: false, confidence: 60 }, correct: true };
  const check = ctx(makeSession({ goalType: "check", events: [answered] as never }));
  expect(prober.check(check, done(assessment))).toEqual([]);
  // R40-12: chưa có câu trả lời nào thì AI chưa được đánh giá, trừ khi người học tự bấm dừng dò.
  expect(prober.check(ctx(makeSession({ goalType: "check" })), done(assessment)).join(" ")).toContain("chưa trả lời câu nào");
  expect(prober.check(ctx(makeSession({ goalType: "check" }), { expect: "done" }), done(assessment))).toEqual([]);
  expect(prober.check(check, done(null)).length).toBeGreaterThan(0);
  expect(prober.check(check, done({ ...assessment, topics: assessment.topics.slice(0, 1) })).length).toBeGreaterThan(0);
  expect(prober.check(check, done({ ...assessment, suggestions: [] })).length).toBeGreaterThan(0);
  expect(prober.check(check, done({ ...assessment, suggestions: ["1", "2", "3", "4", "5", "6"] })).length).toBeGreaterThan(0);
  expect(prober.check(ctx(makeSession()), done(assessment)).length).toBeGreaterThan(0);
});

test("prober.apply done in check mode: phase 'report', session.assessment set, assessment event, next null", () => {
  const r = prober.apply(ctx(makeSession({ goalType: "check" })), done(assessment));
  expect(r.session.phase).toBe("report");
  expect(r.session.assessment).toEqual(assessment);
  expect(r.session.events.at(-1)).toMatchObject({ type: "assessment", assessment });
  expect(r.next).toBeNull();
});

test("prober.prompt and planner.prompt include '# Tài liệu của người học' with excerpts when materials exist, and nothing when none", () => {
  const s = makeSession({ probeSummary: "x" });
  expect(prober.prompt(ctx(s))).not.toContain("# Tài liệu của người học");
  expect(planner.prompt(ctx(s, { expect: "plan" }))).not.toContain("# Tài liệu của người học");
  const m = mat("Chương 3: quy tắc chuỗi cho đạo hàm.");
  expect(prober.prompt(ctx(s, { materials: m }))).toContain("# Tài liệu của người học");
  expect(prober.prompt(ctx(s, { materials: m }))).toContain("quy tắc chuỗi");
  expect(planner.prompt(ctx(s, { expect: "plan", materials: m }))).toContain("quy tắc chuỗi");
});

test("planner.prompt includes '# Kết quả kiểm tra' when session.assessment is set", () => {
  expect(planner.prompt(ctx(makeSession(), { expect: "plan" }))).not.toContain("# Kết quả kiểm tra");
  const p = planner.prompt(ctx(makeSession({ goalType: "check", assessment }), { expect: "plan" }));
  expect(p).toContain("# Kết quả kiểm tra");
  expect(p).toContain("Nên học tiếp từ: B");
});

test("prober.prompt includes goal, goalType, profile section and every earlier probe question with its answer", () => {
  const q1 = choiceQ({ id: "a1", prompt: "Câu một?" }), q2 = choiceQ({ id: "a2", prompt: "Câu hai?" });
  const s = makeSession({ goal: "Hiểu đạo hàm", goalType: "review", events: [qEvent(q1), aEvent("a1", { choiceIndex: 1, thinking: "nhẩm" }), qEvent(q2), aEvent("a2", { dontKnow: true }, false)] });
  const p = prober.prompt(ctx(s, { profile: { version: 1, updatedAt: at, interviewSessionId: null, summary: "Thích ví dụ", traits: [], teachingAdjustments: [], experiments: [], adaptedAt: null } }));
  for (const t of ["Hiểu đạo hàm", "review", "# Hồ sơ người học", "Thích ví dụ", "Câu một?", "nhẩm", "Câu hai?", "Không biết", "2/20"]) expect(p).toContain(t);
});

// ---------- planner
const nodes = [
  { id: "a", title: "A", summary: "a", dependsOn: [] },
  { id: "b", title: "B", summary: "b", dependsOn: ["a"] },
];
const plan = (over: Partial<PlanTurn> = {}): PlanTurn => ({
  learnerModel: "lm", message: "Đi từ A", bigPicture: "Hộp đen X", nodes,
  metalearning: { why: "Để làm Y", concepts: ["c"], facts: [], procedures: [], how: "đoán rồi giảng" }, ...over,
});

test("planner.check returns validatePlan errors and rejects empty bigPicture or metalearning.why", () => {
  const c = ctx(makeSession({ phase: "plan" }), { expect: "plan" });
  expect(planner.check(c, plan())).toEqual([]);
  expect(planner.check(c, plan({ nodes: [nodes[0]] })).length).toBeGreaterThan(0);
  expect(planner.check(c, plan({ nodes: [nodes[0], { ...nodes[1], dependsOn: ["zz"] }] })).join(" ")).toContain("zz");
  expect(planner.check(c, plan({ bigPicture: " " })).length).toBeGreaterThan(0);
  expect(planner.check(c, plan({ metalearning: { ...plan().metalearning, why: "" } })).length).toBeGreaterThan(0);
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, title: `B${i}`, summary: "s", dependsOn: [] }));
  expect(planner.check(c, plan({ nodes: many(12) }))).toEqual([]);
  expect(planner.check(c, plan({ nodes: many(13) })).join(" ")).toContain("tối đa 12 nút");
});

test("planner.apply stores plan with bigPicture and metalearning, planAccepted false, adds plan event, next null", () => {
  const r = planner.apply(ctx(makeSession({ phase: "plan", planAccepted: true }), { expect: "plan" }), plan());
  expect(r.session.plan).toEqual({ message: "Đi từ A", bigPicture: "Hộp đen X", metalearning: plan().metalearning, nodes });
  expect(r.session.planAccepted).toBe(false);
  expect(r.session.learnerModel).toBe("lm");
  expect(r.session.events.at(-1)).toMatchObject({ type: "plan", bigPicture: "Hộp đen X" });
  expect(r.next).toBeNull();
});

test("planner.prompt includes the previous plan and the latest plan_feedback when revising", () => {
  const s = makeSession({
    phase: "plan", plan: { message: "m", bigPicture: "bp", metalearning: plan().metalearning, nodes },
    events: [
      { id: "f1", at, type: "plan_feedback", text: "Góp ý cũ" },
      { id: "f2", at, type: "plan_feedback", text: "Bỏ bớt nút A" },
    ],
  });
  const p = planner.prompt(ctx(s, { expect: "plan" }));
  expect(p).toContain("# Lộ trình trước");
  expect(p).toContain("a: A");
  expect(p).toContain("# Góp ý của người học về lộ trình");
  expect(p).toContain("Bỏ bớt nút A");
  expect(p).not.toContain("Góp ý cũ");
});

// ---------- profiler
const pAsk = (questions: Question[], dimension: ProfileTurn extends never ? never : any = "goals"): ProfileTurn => ({ notes: "n", action: { kind: "ask", dimension, questions } });
const pq = (over: Partial<Question> = {}) => choiceQ({ correctIndex: null, explanation: null, ...over });
const synth = (traits = 3, adj = 3): ProfileTurn => ({
  notes: "n",
  action: {
    kind: "done",
    profile: {
      summary: "Bạn…",
      traits: Array.from({ length: traits }, (_, i) => ({ dimension: "goals" as const, label: `t${i}`, value: "v", evidence: "e", confidence: "low" as const })),
      teachingAdjustments: Array.from({ length: adj }, (_, i) => `đc ${i}`),
    },
  },
});

test("profiler.check rejects choice with correctIndex not null, options outside 2–6, more than 3 questions, total over 30", () => {
  const c = ctx(makeSession({ kind: "profile", phase: "interview" }));
  expect(profiler.check(c, pAsk([pq(), openQ()]))).toEqual([]);
  expect(profiler.check(c, pAsk([pq({ correctIndex: 1 })])).length).toBeGreaterThan(0);
  expect(profiler.check(c, pAsk([pq({ options: ["a"] })])).length).toBeGreaterThan(0);
  expect(profiler.check(c, pAsk([pq({ options: ["1", "2", "3", "4", "5", "6", "7"] })])).length).toBeGreaterThan(0);
  expect(profiler.check(c, pAsk([pq(), pq(), pq(), pq()])).length).toBeGreaterThan(0);
  const many = Array.from({ length: 29 }, (_, i) => qEvent(pq({ id: `z${i}` }), "profile", "goals"));
  expect(profiler.check(ctx(makeSession({ kind: "profile", phase: "interview", events: many })), pAsk([pq(), pq()])).join(" ")).toContain("30");
});

test("profiler.check rejects done before all 10 dimensions were asked unless expect is 'done'; rejects fewer than 3 traits or adjustments outside 3–10", () => {
  const some = PROFILE_DIMENSIONS.slice(0, 9).map((d, i) => qEvent(pq({ id: `d${i}` }), "profile", d));
  const all = PROFILE_DIMENSIONS.map((d, i) => qEvent(pq({ id: `d${i}` }), "profile", d));
  const s = (events: SessionEvent[]) => makeSession({ kind: "profile", phase: "interview", events });
  expect(profiler.check(ctx(s(some)), synth()).length).toBeGreaterThan(0);
  expect(profiler.check(ctx(s(some), { expect: "done" }), synth())).toEqual([]);
  expect(profiler.check(ctx(s(all)), synth())).toEqual([]);
  expect(profiler.check(ctx(s(all)), synth(2)).length).toBeGreaterThan(0);
  expect(profiler.check(ctx(s(all)), synth(3, 2)).length).toBeGreaterThan(0);
  expect(profiler.check(ctx(s(all)), synth(3, 11)).length).toBeGreaterThan(0);
  expect(profiler.check(ctx(s(all), { expect: "done" }), pAsk([pq()])).length).toBeGreaterThan(0);
});

test("profiler.apply ask stores dimension on question events; done returns profile, phase 'done', profile_done event", () => {
  const s = makeSession({ kind: "profile", phase: "interview", learnerModel: "" });
  const r = profiler.apply(ctx(s), pAsk([pq({ id: "zz" })], "tone"));
  expect(r.session.events.at(-1)).toMatchObject({ type: "question", role: "profile", dimension: "tone", question: { id: "id1" } });
  expect(r.session.pending?.role).toBe("profile");
  expect(r.session.learnerModel).toBe("");
  expect(r.next).toBeNull();
  const d = profiler.apply(ctx(r.session, { expect: "done" }), synth());
  expect(d.profile?.summary).toBe("Bạn…");
  expect(d.session.phase).toBe("done");
  expect(d.session.pending).toBeNull();
  expect(d.session.events.at(-1)).toMatchObject({ type: "profile_done", stoppedByLearner: true });
});

test("profile_done.stoppedByLearner is false when the interview ends at the question cap, as probe_done is", () => {
  const asked = Array.from({ length: MAX_INTERVIEW }, (_, i): SessionEvent => (
    { id: `e${i}`, at: "2026-12-10T08:00:00.000Z", type: "question", role: "profile", nodeId: null, dimension: "goals", question: pq({ id: `q${i}` }) }));
  const full = makeSession({ kind: "profile", phase: "interview", learnerModel: "", events: asked });
  expect(profiler.apply(ctx(full, { expect: "done" }), synth()).session.events.at(-1)).toMatchObject({ type: "profile_done", stoppedByLearner: false });
  const early = makeSession({ kind: "profile", phase: "interview", learnerModel: "", events: asked.slice(0, 3) });
  expect(profiler.apply(ctx(early, { expect: "done" }), synth()).session.events.at(-1)).toMatchObject({ type: "profile_done", stoppedByLearner: true });
});

test("mergeProfile writes the AI's synthesis over the latest profile, keeping adjustments the learner added or removed during the turn and the latest experiments", async () => {
  const { mergeProfile } = await import("../server/agents/profiler");
  const exp = { id: "x" } as never;
  const start = { version: 1 as const, updatedAt: "t0", interviewSessionId: null, summary: "cũ", traits: [], teachingAdjustments: ["a", "b"], experiments: [], adaptedAt: null };
  // Trong lúc AI tổng hợp: người học gỡ "b", thêm "c", và bắt đầu một thử nghiệm.
  const latest = { ...start, teachingAdjustments: ["a", "c"], experiments: [exp], adaptedAt: "t1" };
  const synthesis = { summary: "mới", traits: [], teachingAdjustments: ["a", "b", "d"] };
  expect(mergeProfile(start, latest, synthesis, "s1", "t2")).toEqual({
    version: 1, updatedAt: "t2", interviewSessionId: "s1", experiments: [exp], adaptedAt: "t1",
    summary: "mới", traits: [], teachingAdjustments: ["a", "d", "c"],
  });
  // Chưa có hồ sơ nào.
  expect(mergeProfile(null, null, synthesis, "s1", "t2")).toMatchObject({ experiments: [], adaptedAt: null, teachingAdjustments: ["a", "b", "d"] });
});
