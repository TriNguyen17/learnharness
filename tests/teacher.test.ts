import { beforeEach, expect, test } from "vitest";
import type { RoleContext } from "../server/agents/role";
import { findQuote, teacher, transferDue } from "../server/agents/teacher";
import { toEngineSchema } from "../server/engines/schema";
import { DEFAULT_SETTINGS } from "../server/store/settings";
import { METHOD_IDS, type MethodId, type PlanNode, type Question, type QuestionUpdate, type Session, type SessionEvent, type TeachAction, type TeachTurn } from "../shared/schemas";
import { answer, choiceQ, makeSession, openQ } from "./helpers";

let n = 0;
beforeEach(() => { n = 0; });
const at = "2026-12-10T08:00:00.000Z";
const node = (id: string, dependsOn: string[] = [], title = `Nút ${id}`): PlanNode => ({ id, title, summary: `Tóm tắt ${id}`, dependsOn });
const nodes = [node("a"), node("b", ["a"]), node("c", ["b"])];
const plan = (ns: PlanNode[] = nodes) => ({ message: "m", bigPicture: "Hộp đen đạo hàm", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes: ns });
const teachSession = (over: Partial<Session> = {}): Session =>
  makeSession({ phase: "teach", plan: plan(), planAccepted: true, currentNodeId: "a", ...over });
const ctx = (session: Session, expect: RoleContext["expect"], over: Partial<RoleContext> = {}): RoleContext => ({
  session, profile: null, calibration: { answered: 4, avgConfidence: 90, accuracy: 50, gap: 40 }, settings: DEFAULT_SETTINGS,
  expect, now: "2026-12-10T09:00:00.000Z", newId: () => `id${++n}`, materials: [], ...over,
});
const turn = (action: TeachAction, updates: (Omit<QuestionUpdate, "returnNodeId"> & Partial<QuestionUpdate>)[] = [], check: Question | null = action.kind === "explain" ? choiceQ() : null, checkAssessment: TeachTurn["checkAssessment"] = null): TeachTurn =>
  ({ learnerModel: "lm mới", questionUpdates: updates.map((u) => ({ returnNodeId: null, ...u })), action, check, checkAssessment });
const graded = (verdict: NonNullable<TeachTurn["checkAssessment"]>["verdict"], misconception: string | null = null) => ({ verdict, misconception });
const explain = (over: Partial<Extract<TeachAction, { kind: "explain" }>> = {}): TeachAction => ({
  kind: "explain", nodeId: "a", markdown: "Giảng **a**", isRepair: false, stepSummary: "Đã học a", method: "intuition", illustrate: null, quotes: [], ...over,
});
const advance = (over: Partial<Extract<TeachAction, { kind: "advance" }>> = {}): TeachAction => ({
  kind: "advance", completedNodeId: "a", feedback: "Tốt", nextNodeId: "b", nextPredict: choiceQ(), ...over,
});

test("expect predict: only kind predict on currentNodeId; choice needs 3–5 options and valid correctIndex; open (invention) allowed", () => {
  const c = ctx(teachSession(), "predict");
  expect(teacher.check(c, turn({ kind: "predict", nodeId: "a", question: choiceQ() }))).toEqual([]);
  expect(teacher.check(c, turn({ kind: "predict", nodeId: "a", question: openQ({ method: "invention" }) }))).toEqual([]);
  expect(teacher.check(c, turn({ kind: "predict", nodeId: "b", question: choiceQ() })).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn({ kind: "predict", nodeId: "a", question: choiceQ({ options: ["1", "2"], correctIndex: 0 }) })).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn({ kind: "predict", nodeId: "a", question: choiceQ({ correctIndex: 7 }) })).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain())).length).toBeGreaterThan(0);
});

test("expect explain: only kind explain with isRepair false, markdown ≤ 4000 chars, valid check question", () => {
  const c = ctx(teachSession(), "explain");
  expect(teacher.check(c, turn(explain()))).toEqual([]);
  expect(teacher.check(c, turn(explain({ isRepair: true }))).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain({ markdown: "x".repeat(4001) }))).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain(), [], choiceQ({ correctIndex: null }))).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain(), [], null)).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain({ nodeId: "c" }))).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(advance())).length).toBeGreaterThan(0);
});

test("expect explain_or_advance: advance must complete the current node and name the next topo node with nextPredict; on the last node nextNodeId and nextPredict are null", () => {
  const c = ctx(teachSession(), "explain_or_advance");
  expect(teacher.check(c, turn(advance()))).toEqual([]);
  expect(teacher.check(c, turn(explain({ isRepair: true })))).toEqual([]);
  expect(teacher.check(c, turn(advance({ nextNodeId: "c" }))).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(advance({ completedNodeId: "b" }))).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(advance({ nextPredict: null }))).length).toBeGreaterThan(0);
  const last = ctx(teachSession({ currentNodeId: "c", completedNodeIds: ["a", "b"] }), "explain_or_advance");
  expect(teacher.check(last, turn(advance({ completedNodeId: "c", nextNodeId: null, nextPredict: null })))).toEqual([]);
  expect(teacher.check(last, turn(advance({ completedNodeId: "c", nextNodeId: null, nextPredict: choiceQ() }))).length).toBeGreaterThan(0);
});

test("transfer is due after an odd number of completed nodes", () => {
  const due = [0, 1, 2, 3].map((n) => transferDue(teachSession({ completedNodeIds: ["a", "b", "c"].slice(0, n) })));
  expect(due).toEqual([false, true, false, true]);
});

test("the first explanation on the second node requires an open transfer check even without a prediction", () => {
  const c = ctx(teachSession({ currentNodeId: "b", completedNodeIds: ["a"] }), "explain");
  const action = explain({ nodeId: "b" });
  expect(teacher.prompt(c)).toMatch(/câu vận dụng/i);
  expect(teacher.check(c, turn(action)).join()).toMatch(/câu mở/i);
  const out = turn(action, [], openQ());
  expect(teacher.check(c, out)).toEqual([]);
  expect(teacher.apply(c, out).session.events.at(-1)).toMatchObject({ type: "question", role: "check", transfer: true });
});

test("grading a transfer checks the choice of idea and its reason, then a repair can use a normal choice", () => {
  const s = teachSession({ currentNodeId: "b", completedNodeIds: ["a"], events: [
    { id: "q", at, type: "question", role: "check", nodeId: "b", dimension: null, question: openQ({ id: "oc" }), transfer: true },
    { id: "ans", at, type: "answer", answer: answer({ questionId: "oc", text: "sai" }), correct: null },
  ] });
  const c = ctx(s, "explain_or_advance");
  expect(teacher.prompt(c)).toMatch(/chấm.*chọn đúng ý.*lý do/i);
  const repair = turn(explain({ nodeId: "b", isRepair: true }), [], choiceQ(), graded("incorrect"));
  expect(teacher.check(c, repair)).toEqual([]);
  expect(teacher.apply(c, repair).session.events.at(-1)).not.toHaveProperty("transfer");
});

test("questionUpdates with unknown or non-open ids are rejected", () => {
  const s = teachSession({ openQuestions: [{ id: "oq1", text: "Vì sao?", status: "open", askedAt: at, returnNodeId: null }, { id: "oq2", text: "Cũ", status: "answered", askedAt: at, returnNodeId: null }] });
  const c = ctx(s, "explain");
  expect(teacher.check(c, turn(explain(), [{ id: "oq1", status: "answered" }]))).toEqual([]);
  expect(teacher.check(c, turn(explain(), [{ id: "zz", status: "answered" }])).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain(), [{ id: "oq2", status: "parked" }])).length).toBeGreaterThan(0);
});

test("a learner question parked earlier stays in the prompt and can still be marked answered", () => {
  const s = teachSession({ openQuestions: [{ id: "oq1", text: "Sao được thay h = 0?", status: "parked", askedAt: at, returnNodeId: null }] });
  const c = ctx(s, "explain");
  expect(teacher.prompt(c)).toContain("Sao được thay h = 0?");
  expect(teacher.check(c, turn(explain(), [{ id: "oq1", status: "answered" }]))).toEqual([]);
  expect(teacher.apply(c, turn(explain(), [{ id: "oq1", status: "answered" }])).session.openQuestions[0].status).toBe("answered");
});

test("a parked question keeps the step the teacher will come back to, and the prompt names it", () => {
  const s = teachSession({ openQuestions: [{ id: "oq1", text: "Sao được thay h = 0?", status: "open", askedAt: at, returnNodeId: null }] });
  const c = ctx(s, "explain");
  expect(teacher.check(c, turn(explain(), [{ id: "oq1", status: "parked", returnNodeId: "zz" }])).length).toBeGreaterThan(0);
  const parked = teacher.apply(c, turn(explain(), [{ id: "oq1", status: "parked", returnNodeId: "c" }])).session;
  expect(teacher.check(c, turn(explain(), [{ id: "oq1", status: "parked", returnNodeId: "c" }]))).toEqual([]);
  expect(parked.openQuestions[0]).toMatchObject({ status: "parked", returnNodeId: "c" });
  expect(teacher.prompt(ctx(parked, "explain"))).toContain("hẹn trả lời ở bước c: Nút c");
});

test("a shortened question id is accepted when it starts exactly one unanswered question's id", () => {
  const q = (id: string, status: "open" | "parked" | "answered" = "open") => ({ id, text: id, status, askedAt: at, returnNodeId: null });
  const c = ctx(teachSession({ openQuestions: [q("edfa54f83279456d"), q("edfb000000000000"), q("aaaa111122223333", "answered")] }), "explain");
  expect(teacher.check(c, turn(explain(), [{ id: "edfa54f8", status: "answered" }]))).toEqual([]);
  expect(teacher.apply(c, turn(explain(), [{ id: "edfa54f8", status: "answered" }])).session.openQuestions.map((x) => x.status)).toEqual(["answered", "open", "answered"]);
  expect(teacher.check(c, turn(explain(), [{ id: "edfa5", status: "answered" }])).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain(), [{ id: "edf000", status: "answered" }])).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain(), [{ id: "aaaa1111", status: "parked" }])).length).toBeGreaterThan(0);
  const twins = ctx(teachSession({ openQuestions: [q("edfa54f800000000"), q("edfa54f811111111")] }), "explain");
  expect(teacher.check(twins, turn(explain(), [{ id: "edfa54f8", status: "answered" }])).length).toBeGreaterThan(0);
});

test("each teacher turn gets a schema with only the action kinds that turn may use", () => {
  const kinds = (e: RoleContext["expect"]) => {
    const action = (toEngineSchema(teacher.schemaFor!(e)) as { properties: { action: { anyOf?: { properties: { kind: { const: string } } }[]; properties?: { kind: { const: string } } } } }).properties.action;
    return (action.anyOf ?? [action]).map((a) => a.properties!.kind.const);
  };
  expect(kinds("predict")).toEqual(["predict"]);
  expect(kinds("explain")).toEqual(["explain"]);
  expect(kinds("explain_or_advance")).toEqual(["explain", "advance"]);
  expect(kinds("explain_back")).toEqual(["explain_back"]);
  expect(kinds("finish")).toEqual(["finish"]);
  expect(kinds("reply")).toEqual(["reply"]);
  // Lượt chỉ giảng thì câu kiểm tra ở gốc là bắt buộc; lượt có thể sang bước mới thì được null.
  expect(teacher.schemaFor!("explain").safeParse(turn(explain(), [], null)).success).toBe(false);
  expect(teacher.schemaFor!("explain_or_advance").safeParse(turn(advance(), [], null)).success).toBe(true);
  expect(teacher.schemaFor!("explain").safeParse(turn(advance())).success).toBe(false);
});

test("expect reply: nonempty markdown up to 4000 chars; illustrate defaults to null", () => {
  const c = ctx(teachSession(), "reply");
  const reply = (markdown: string) => turn({ kind: "reply", markdown, illustrate: null });
  expect(teacher.check(c, reply("Trả lời"))).toEqual([]);
  expect(teacher.check(c, reply(" \n ")).length).toBeGreaterThan(0);
  expect(teacher.check(c, reply("x".repeat(4000)))).toEqual([]);
  expect(teacher.check(c, reply("x".repeat(4001))).length).toBeGreaterThan(0);
  expect(teacher.check(c, turn(explain())).length).toBeGreaterThan(0);
  expect(teacher.schemaFor!("reply").parse({ ...reply("Trả lời"), action: { kind: "reply", markdown: "Trả lời" } }).action).toMatchObject({ illustrate: null });
});

test("apply reply appends teacher_reply without changing pending, phase or progress", () => {
  const s = teachSession({ pending: { role: "check", nodeId: "a", questions: [choiceQ()] } });
  const r = teacher.apply(ctx(s, "reply"), turn({ kind: "reply", markdown: "Trả lời", illustrate: null }));
  expect(r.session.events.at(-1)).toMatchObject({ type: "teacher_reply", markdown: "Trả lời" });
  expect(r.session.pending).toEqual(s.pending);
  expect(r.session.phase).toBe(s.phase);
  expect(r.session.currentNodeId).toBe(s.currentNodeId);
  expect(r.session.completedNodeIds).toEqual(s.completedNodeIds);
  expect(r.session.learnerModel).toBe("lm mới");
  expect(r.next).toBeNull();
});

test("apply predict: question event role 'predict', pending role 'predict'", () => {
  const r = teacher.apply(ctx(teachSession(), "predict"), turn({ kind: "predict", nodeId: "a", question: choiceQ({ id: "zz" }) }));
  expect(r.session.events.at(-1)).toMatchObject({ type: "question", role: "predict", nodeId: "a", question: { id: "id1" } });
  expect(r.session.pending).toMatchObject({ role: "predict", nodeId: "a" });
  expect(r.session.learnerModel).toBe("lm mới");
  expect(r.next).toBeNull();
});

test("apply explain: explanation event, check question event, pending role 'check'; questionUpdates change openQuestions status", () => {
  const s = teachSession({ openQuestions: [{ id: "oq1", text: "Vì sao?", status: "open", askedAt: at, returnNodeId: null }] });
  const r = teacher.apply(ctx(s, "explain"), turn(explain(), [{ id: "oq1", status: "answered" }]));
  const [e1, e2] = r.session.events.slice(-2);
  expect(e1).toMatchObject({ type: "explanation", nodeId: "a", markdown: "Giảng **a**", stepSummary: "Đã học a", method: "intuition", isRepair: false });
  expect(e2).toMatchObject({ type: "question", role: "check", nodeId: "a" });
  expect(r.session.pending?.role).toBe("check");
  expect(r.session.openQuestions[0].status).toBe("answered");
  expect(s.openQuestions[0].status).toBe("open");
});

test("apply advance (not last): node_done event, completedNodeIds grows, currentNodeId = next, pending predict", () => {
  const r = teacher.apply(ctx(teachSession(), "explain_or_advance"), turn(advance()));
  const types = r.session.events.map((e) => e.type);
  expect(types).toEqual(["feedback", "node_done", "question"]);
  expect(r.session.completedNodeIds).toEqual(["a"]);
  expect(r.session.currentNodeId).toBe("b");
  expect(r.session.pending).toMatchObject({ role: "predict", nodeId: "b" });
  expect(r.next).toBeNull();
});

test("an open check is graded by checkAssessment, not by whether the teacher moves on or explains again", () => {
  const withOpenCheck = (): Session => teachSession({ events: [
    { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "oc" }) },
    { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "oc", text: "giải thích" }), correct: null },
  ] });
  // Vẫn sai sau nhiều lần giảng lại, gia sư cho sang bước để khỏi kẹt: câu trả lời vẫn là sai.
  const movedOn = teacher.apply(ctx(withOpenCheck(), "explain_or_advance"), turn(advance(), [], null, graded("incorrect")));
  expect(movedOn.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: false });
  // Đúng nhưng trả lời quá nhanh, gia sư hỏi thêm cho chắc: câu trả lời vẫn là đúng.
  const askedMore = teacher.apply(ctx(withOpenCheck(), "explain_or_advance"), turn(explain({ isRepair: true }), [], choiceQ(), graded("correct")));
  expect(askedMore.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: true });
});

test("the turn right after an open check must grade it in checkAssessment; a choice check or an open 'Không biết' needs no grade", () => {
  const open = (a: Partial<Parameters<typeof answer>[0]> = { text: "giải thích" }): Session => teachSession({ events: [
    { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "oc" }) },
    { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "oc", ...a }), correct: null },
  ] });
  expect(teacher.check(ctx(open(), "explain_or_advance"), turn(advance())).join()).toMatch(/checkAssessment/);
  expect(teacher.check(ctx(open(), "explain_or_advance"), turn(advance(), [], null, graded("correct")))).toEqual([]);
  expect(teacher.check(ctx(open({ dontKnow: true, text: null }), "explain_or_advance"), turn(advance()))).toEqual([]);
  const choice = teachSession({ events: [
    { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "cc" }) },
    { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "cc", choiceIndex: 1 }), correct: true },
  ] });
  expect(teacher.check(ctx(choice, "explain_or_advance"), turn(advance()))).toEqual([]);
});

test("without checkAssessment (older output), an open check falls back to the teacher's decision: advance marks the answer correct, a repair marks it wrong", () => {
  const withOpenCheck = (): Session => teachSession({ events: [
    { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "oc" }) },
    { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "oc", text: "giải thích" }), correct: null },
  ] });
  const ok = teacher.apply(ctx(withOpenCheck(), "explain_or_advance"), turn(advance()));
  expect(ok.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: true });
  const bad = teacher.apply(ctx(withOpenCheck(), "explain_or_advance"), turn(explain({ isRepair: true })));
  expect(bad.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: false });
  // Lượt khác (ví dụ giảng lần đầu) không chấm.
  const first = teacher.apply(ctx(withOpenCheck(), "explain"), turn(explain()));
  expect(first.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: null });
});

test("a repair after a check must say isRepair: true, so open checks are graded and repairs counted", () => {
  const c = ctx(teachSession(), "explain_or_advance");
  expect(teacher.check(c, turn(explain({ isRepair: false }))).join()).toMatch(/isRepair: true/);
});

test("only the latest check of the node is graded, and an open 'Không biết' is never graded correct", () => {
  // Câu mở cũ chưa có điểm, rồi một câu trắc nghiệm mới hơn: sang bước không được chấm câu mở cũ là đúng.
  const s = teachSession({ events: [
    { id: "q1", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "oc" }) },
    { id: "a1", at: "t", type: "answer", answer: answer({ questionId: "oc", text: "sai" }), correct: null },
    { id: "q2", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "cc" }) },
    { id: "a2", at: "t", type: "answer", answer: answer({ questionId: "cc", choiceIndex: 1 }), correct: true },
  ] });
  const r = teacher.apply(ctx(s, "explain_or_advance"), turn(advance()));
  expect(r.session.events.find((e) => e.id === "a1")).toMatchObject({ correct: null });
  const dk = teachSession({ events: [
    { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "oc" }) },
    { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "oc", dontKnow: true }), correct: null },
  ] });
  const moved = teacher.apply(ctx(dk, "explain_or_advance"), turn(advance()));
  expect(moved.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: false });
});

test("questions the learner asks while wrapping up can be marked answered in the finish turn", () => {
  const s = teachSession({ phase: "wrapup", currentNodeId: null, completedNodeIds: ["a", "b", "c"], openQuestions: [{ id: "oq1", text: "Còn cách nào khác?", status: "open", askedAt: at, returnNodeId: null }] });
  const fin = (updates: Parameters<typeof turn>[1]) => turn({ kind: "finish", feedback: "Tốt", gaps: [], nextSteps: [] }, updates);
  expect(teacher.check(ctx(s, "finish"), fin([{ id: "oq1", status: "answered" }]))).toEqual([]);
  expect(teacher.check(ctx(s, "finish"), fin([{ id: "zz", status: "answered" }])).join()).toContain("zz");
  expect(teacher.apply(ctx(s, "finish"), fin([{ id: "oq1", status: "answered" }])).session.openQuestions[0].status).toBe("answered");
  // Lượt đoán ở nút mới cũng vậy.
  const p = teacher.apply(ctx(teachSession({ openQuestions: s.openQuestions }), "predict"), turn({ kind: "predict", nodeId: "a", question: choiceQ() }, [{ id: "oq1", status: "parked" }]));
  expect(p.session.openQuestions[0].status).toBe("parked");
});

test("apply advance (last): phase 'wrapup'; next = teacher/explain_back while feynman or reflection is on, teacher/finish when both are off", () => {
  const s = teachSession({ currentNodeId: "c", completedNodeIds: ["a", "b"] });
  const last = turn(advance({ completedNodeId: "c", nextNodeId: null, nextPredict: null }));
  const r = teacher.apply(ctx(s, "explain_or_advance"), last);
  expect(r.session.phase).toBe("wrapup");
  expect(r.session.currentNodeId).toBeNull();
  expect(r.session.completedNodeIds).toEqual(["a", "b", "c"]);
  expect(r.session.pending).toBeNull();
  expect(r.next).toEqual({ role: "teacher", expect: "explain_back" });
  const without = (...ids: MethodId[]) => ({ ...DEFAULT_SETTINGS, enabledMethods: METHOD_IDS.filter((m) => !ids.includes(m)) });
  expect(teacher.apply(ctx(s, "explain_or_advance", { settings: without("feynman") }), last).next).toEqual({ role: "teacher", expect: "explain_back" });
  expect(teacher.apply(ctx(s, "explain_or_advance", { settings: without("reflection") }), last).next).toEqual({ role: "teacher", expect: "explain_back" });
  expect(teacher.apply(ctx(s, "explain_or_advance", { settings: without("feynman", "reflection") }), last).next).toEqual({ role: "teacher", expect: "finish" });
});

test("the wrap-up asks only for the parts switched on in Settings, and the closing turn does not grade an explanation the learner never wrote", () => {
  const s = makeSession({ phase: "wrapup", plan: plan(), planAccepted: true, currentNodeId: null, completedNodeIds: ["a", "b", "c"] });
  const without = (...ids: MethodId[]) => METHOD_IDS.filter((m) => !ids.includes(m));
  const task = (enabledMethods: MethodId[], expect: "explain_back" | "finish", session = s) =>
    teacher.prompt(ctx(session, expect, { settings: { ...DEFAULT_SETTINGS, enabledMethods } })).split("# Việc cần làm lượt này\n")[1];
  expect(task([...METHOD_IDS], "explain_back")).toMatch(/giải thích lại toàn bộ.*3 điều rút ra/);
  expect(task(without("reflection"), "explain_back")).not.toContain("3 điều rút ra");
  const reflectOnly = task(without("feynman"), "explain_back");
  expect(reflectOnly).not.toContain("giải thích lại");
  expect(reflectOnly).toContain("method 'reflection'");
  expect(reflectOnly).toContain("3 điều rút ra");
  const bare = task(without("feynman", "reflection"), "finish");
  expect(bare).not.toContain("người nghe chưa biết gì");
  expect(bare).toContain("không có bước người học tự tổng kết");
  const asked: SessionEvent = { id: "w", at, type: "question", role: "explain_back", nodeId: null, dimension: null, question: openQ({ id: "wq", method: "feynman" }) };
  expect(task([...METHOD_IDS], "finish", { ...s, events: [...s.events, asked] })).toContain("người nghe chưa biết gì");
});

test("apply explain_back: pending role 'explain_back'; apply finish: phase 'done' and finish event", () => {
  const s = teachSession({ phase: "wrapup", currentNodeId: null, completedNodeIds: ["a", "b", "c"] });
  const r = teacher.apply(ctx(s, "explain_back"), turn({ kind: "explain_back", question: openQ({ method: "feynman" }) }));
  expect(r.session.pending).toMatchObject({ role: "explain_back", nodeId: null });
  expect(r.session.events.at(-1)).toMatchObject({ type: "question", role: "explain_back" });
  const f = teacher.apply(ctx(r.session, "finish"), turn({ kind: "finish", feedback: "Tốt", gaps: ["thiếu bước"], nextSteps: ["làm bài"] }));
  expect(f.session.phase).toBe("done");
  expect(f.session.pending).toBeNull();
  expect(f.session.events.at(-1)).toMatchObject({ type: "finish", gaps: ["thiếu bước"], nextSteps: ["làm bài"] });
});

const q = (id: string, nodeId: string, role: "predict" | "check", prompt: string): SessionEvent => ({ id: `e-${id}`, at, type: "question", role, nodeId, dimension: null, question: choiceQ({ id, prompt }) });
const a = (qid: string, thinking: string): SessionEvent => ({ id: `a-${qid}`, at, type: "answer", answer: answer({ questionId: qid, choiceIndex: 1, confidence: 80, thinking }), correct: true });
const ex = (id: string, nodeId: string, markdown: string, stepSummary: string): SessionEvent => ({ id, at, type: "explanation", nodeId, markdown, isRepair: false, stepSummary, method: null });

test("prompt includes current-node events verbatim, earlier nodes only as stepSummary lines, open questions, calibration and the instruction for ctx.expect", () => {
  const s = teachSession({
    currentNodeId: "b", completedNodeIds: ["a"],
    openQuestions: [{ id: "oq1", text: "Tại sao chia cho h?", status: "open", askedAt: at, returnNodeId: null }],
    events: [
      q("p1", "a", "predict", "Đoán về A?"), a("p1", "nghĩ về A"), ex("x1", "a", "BÀI GIẢNG A DÀI", "Tóm: A là độ dốc"),
      q("p2", "b", "predict", "Đoán về B?"), a("p2", "nghĩ về B"),
    ],
  });
  const p = teacher.prompt(ctx(s, "explain"));
  expect(p).toContain("Đoán về B?");
  expect(p).toContain("nghĩ về B");
  expect(p).toContain("Tóm: A là độ dốc");
  expect(p).not.toContain("BÀI GIẢNG A DÀI");
  expect(p).not.toContain("Đoán về A?");
  expect(p).toContain("Tại sao chia cho h?");
  expect(p).toContain("oq1");
  expect(p).toContain("tự tin trung bình 90%");
  expect(p).toContain("# Việc cần làm lượt này");
  expect(p).toContain("kind 'explain'");
  expect(teacher.prompt(ctx(s, "explain_or_advance"))).toContain("nextNodeId: c");
});

function longSession(): Session {
  const ns = Array.from({ length: 15 }, (_, i) => node(`n${i}`, i ? [`n${i - 1}`] : []));
  const events: SessionEvent[] = [];
  ns.forEach((nd, i) => {
    events.push(q(`p${i}`, nd.id, "predict", "Đoán ".repeat(60)), a(`p${i}`, "suy nghĩ ".repeat(60)));
    events.push(ex(`x${i}`, nd.id, "Giảng ".repeat(400), `Tóm tắt bước ${i} `.repeat(3)));
    events.push(q(`c${i}`, nd.id, "check", "Kiểm tra ".repeat(60)), a(`c${i}`, "nghĩ tiếp ".repeat(60)));
    events.push({ id: `f${i}`, at, type: "feedback", nodeId: nd.id, text: "Nhận xét ".repeat(40) });
  });
  return teachSession({ plan: plan(ns), currentNodeId: "n14", completedNodeIds: ns.slice(0, 14).map((x) => x.id), events });
}

test("teacher prompt stays under 24000 chars for 15 nodes × 6 events each", () => {
  expect(teacher.prompt(ctx(longSession(), "explain_or_advance")).length).toBeLessThan(24_000);
});

test("teacher prompt with a 200000-char material stays under 34000 chars and contains the excerpt about the current node", () => {
  const s = longSession();
  const filler = Array.from({ length: 250 }, (_, i) => `Đoạn ${i}: chuyện lịch sử không liên quan, kể dài dòng về nhiều thứ khác nhau. `.repeat(10)).join("\n\n");
  const text = `${filler.slice(0, 100_000)}\n\nNút n14 nói về quy tắc chuỗi: đạo hàm hàm hợp bằng tích các đạo hàm.\n\n${filler.slice(0, 100_000)}`;
  const p = teacher.prompt(ctx(s, "explain_or_advance", { materials: [{ meta: { id: "m", name: "sach.md", kind: "text", chars: text.length, truncated: false, addedAt: at }, text }] }));
  expect(p.length).toBeLessThan(34_000);
  expect(p).toContain("quy tắc chuỗi: đạo hàm hàm hợp");
});

test("the teacher sees how long the learner took to answer", () => {
  const s = teachSession({ events: [
    { id: "q", at: "2026-12-10T09:00:00.000Z", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "c1" }) },
    { id: "ans", at: "2026-12-10T09:00:30.000Z", type: "answer", answer: answer({ questionId: "c1", choiceIndex: 1, confidence: 90 }), correct: true },
  ] });
  expect(teacher.prompt(ctx(s, "explain_or_advance"))).toContain("Thời gian từ lúc câu hỏi hiện tới lúc gửi: 30 giây");
});

test("the explain_or_advance task asks for checkAssessment only after an open check", () => {
  const open = teachSession({ events: [
    { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "oc" }) },
    { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "oc", text: "giải thích" }), correct: null },
  ] });
  expect(teacher.prompt(ctx(open, "explain_or_advance"))).toContain("checkAssessment");
  const choice = teachSession({ events: [
    { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "cc" }) },
    { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "cc", choiceIndex: 1 }), correct: true },
  ] });
  expect(teacher.prompt(ctx(choice, "explain_or_advance"))).not.toContain("checkAssessment");
});

test("the teacher prompt names every root field of the JSON it must return", async () => {
  const { readFile } = await import("node:fs/promises");
  const { TeachTurn: schema } = await import("../shared/schemas");
  const md = await readFile(new URL("../server/prompts/vi/teacher.md", import.meta.url), "utf8");
  const line = md.split("\n").find((l) => l.startsWith("Gốc JSON có đúng"))!;
  const keys = Object.keys(schema.shape);
  expect(line).toContain(`${keys.length} trường`);
  for (const k of keys) expect(line).toContain(`\`${k}\``);
});

const openChecked = (text = "giải thích"): Session => teachSession({ events: [
  { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: openQ({ id: "oc", prompt: "Vì sao đạo hàm của $x^2$ là $2x$?" }) },
  { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "oc", text }), correct: null },
] });
const choiceChecked = (correct: boolean): Session => teachSession({ events: [
  { id: "q", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "cc" }) },
  { id: "ans", at: "t", type: "answer", answer: answer({ questionId: "cc", choiceIndex: correct ? 0 : 1 }), correct },
] });

test("an open check can be partly right or unclear; neither counts as correct, and the misconception is kept on the answer", () => {
  const partial = teacher.apply(ctx(openChecked(), "explain_or_advance"), turn(advance(), [], null, graded("partial", "Nhầm hệ số: nghĩ đạo hàm của $x^2$ là $x$")));
  expect(partial.session.events.find((e) => e.id === "ans")).toMatchObject({
    correct: false, assessment: { verdict: "partial", misconception: "Nhầm hệ số: nghĩ đạo hàm của $x^2$ là $x$" },
  });
  const unclear = teacher.apply(ctx(openChecked("ừ"), "explain_or_advance"), turn(explain({ isRepair: true }), [], choiceQ(), graded("unclear")));
  expect(unclear.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: false, assessment: { verdict: "unclear", misconception: null } });
});

test("a choice check stays graded by the app; the teacher only adds what the learner misunderstood when they chose wrong", () => {
  const wrong = teacher.apply(ctx(choiceChecked(false), "explain_or_advance"), turn(explain({ isRepair: true }), [], choiceQ(), graded("correct", "Lẫn hệ số góc với tung độ")));
  // Gia sư ghi "correct" cũng không đổi được điểm app đã chấm.
  expect(wrong.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: false, assessment: { verdict: "incorrect", misconception: "Lẫn hệ số góc với tung độ" } });
  const right = teacher.apply(ctx(choiceChecked(true), "explain_or_advance"), turn(advance(), [], null, graded("incorrect", "x")));
  expect(right.session.events.find((e) => e.id === "ans")).toMatchObject({ correct: true });
  expect(right.session.events.find((e) => e.id === "ans")).not.toHaveProperty("assessment");
  // Chọn sai thì lượt sau hỏi gia sư người học đang hiểu sai gì; chọn đúng thì không.
  expect(teacher.prompt(ctx(choiceChecked(false), "explain_or_advance"))).toContain("misconception");
  expect(teacher.prompt(ctx(choiceChecked(true), "explain_or_advance"))).not.toContain("misconception");
});

test("gaps found by check questions stay in the session after moving on, and the wrap-up is told about them", () => {
  const s = teacher.apply(ctx(openChecked(), "explain_or_advance"), turn(advance(), [], null, graded("partial", "Nhầm hệ số của đạo hàm"))).session;
  const done = { ...s, currentNodeId: null, events: [...s.events, { id: "eb", at: "t", type: "question" as const, role: "explain_back" as const, nodeId: null, dimension: null, question: openQ({ id: "eb" }) }] };
  const p = teacher.prompt(ctx(done, "finish"));
  expect(p).toContain("Chỗ hổng câu kiểm tra đã ghi");
  expect(p).toContain("Nhầm hệ số của đạo hàm");
  expect(p).toContain("đúng một phần");
});

test("quotes from the learner's material are checked in code: only real quotes reach the learner, and a bad quote never sends the turn back", () => {
  const text = "Định nghĩa 3.1. Đạo hàm của hàm số f tại điểm a là giới hạn\ncủa tỉ số (f(a+h) − f(a))/h khi h tiến về 0, nếu giới hạn đó tồn tại.";
  const materials = [{ meta: { id: "m1", name: "giao-trinh.pdf", kind: "pdf" as const, chars: text.length, truncated: false, addedAt: at }, text }];
  const c = ctx(teachSession(), "explain", { materials });
  const quotesOf = (cx: RoleContext, quotes: string[]) => teacher.apply(cx, turn(explain({ quotes }))).session.events.find((e) => e.type === "explanation");
  // Khác ngắt dòng và chữ hoa vẫn là nguyên văn.
  const real = "đạo hàm của hàm số f tại điểm a là giới hạn của tỉ số";
  // Trích dẫn là phần phụ: không bao giờ làm lượt giảng bị trả lại (model chỉ có hai lần thử).
  for (const q of [[real], ["Đạo hàm luôn tồn tại tại mọi điểm a"], ["giới hạn"], [real, real, real, real]]) expect(teacher.check(c, turn(explain({ quotes: q })))).toEqual([]);
  expect(quotesOf(c, [real])).toMatchObject({ quotes: [{ text: real, material: "giao-trinh.pdf" }] });
  // Bịa, quá ngắn: bị bỏ; quá 3 đoạn: giữ 3; chưa có tài liệu: không có trích dẫn nào.
  expect(quotesOf(c, ["Đạo hàm của hàm số f tại điểm a luôn tồn tại", real])!).toMatchObject({ quotes: [{ text: real }] });
  expect(quotesOf(c, ["giới hạn"])).not.toHaveProperty("quotes");
  expect((quotesOf(c, [real, real, real, real]) as { quotes: unknown[] }).quotes).toHaveLength(3);
  expect(quotesOf(ctx(teachSession(), "explain"), [real])).not.toHaveProperty("quotes");
  expect(quotesOf(c, [])).not.toHaveProperty("quotes");
});

test("quote matching survives what PDF text does: ligatures, words hyphenated across lines, dash and ellipsis variants", () => {
  const m = (text: string) => [{ meta: { id: "m", name: "sach.pdf", kind: "pdf" as const, chars: text.length, truncated: false, addedAt: at }, text }];
  expect(findQuote(m("The ﬁrst deﬁnition of the derivative"), "the first definition of the derivative")).toBe("sach.pdf");
  expect(findQuote(m("the deriva-\ntive of a function at a point"), "the derivative of a function at a point")).toBe("sach.pdf");
  expect(findQuote(m("giá trị từ 1–10 và hơn thế…"), "giá trị từ 1-10 và hơn thế...")).toBe("sach.pdf");
  // Đổi một chữ số vẫn là trích sai.
  expect(findQuote(m("giá trị từ 1–10 và hơn thế"), "giá trị từ 1-11 và hơn thế")).toBeNull();
  // Model chép chỗ xuống dòng thành dấu cách: vẫn khớp.
  expect(findQuote(m("the deriva-\ntive of a function at a point"), "the deriva- tive of a function at a point")).toBe("sach.pdf");
  // Dấu trừ thật ở cuối dòng không bị xóa.
  expect(findQuote(m("the difference f(a+h) -\nf(a) over h"), "the difference f(a+h) - f(a) over h")).toBe("sach.pdf");
  // Chữ số mũ không thành chữ số thường: "102" không phải "10²".
  expect(findQuote(m("giá trị bằng 10² đơn vị diện tích"), "giá trị bằng 102 đơn vị diện tích")).toBeNull();
  expect(findQuote(m("giá trị bằng 10² đơn vị diện tích"), "giá trị bằng 10² đơn vị diện tích")).toBe("sach.pdf");
});