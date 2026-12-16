import { expect, test } from "vitest";
import { CASES } from "../evals/cases";
import { overlaps, runEval, summarize } from "../evals/hallucination";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { DEFAULT_SETTINGS } from "../server/store/settings";
import type { Question } from "../shared/schemas";

const pick = (...ids: string[]) => CASES.filter((c) => ids.includes(c.id));
const run = (cases: typeof CASES, respond: (id: string, req: EngineRequest) => unknown) => {
  const engine = new FakeEngine((req) => respond(req.meta.sessionId.replace(/^eval:/, ""), req));
  return runEval(cases, { settings: DEFAULT_SETTINGS, engineFor: () => engine, signal: new AbortController().signal, now: () => "n", author: { engine: "eval", model: null } }, { concurrency: 2 });
};
const ok = { ok: true, issues: [], corrected: null };
const fixed = (q: Question, over: Partial<Question> = {}) => {
  const { prompt, options, correctIndex, explanation } = { ...q, ...over };
  return { prompt, options, correctIndex, explanation };
};

test("every case is well formed: ids are unique, an error names what to check, and quoted errors appear in the case", () => {
  expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
  for (const c of CASES) {
    if (!c.error) continue;
    expect(c.error.quote ?? c.error.correctIndex ?? c.error.questionId, c.id).toBeDefined();
    if (c.error.quote) expect(JSON.stringify(c), c.id).toContain(JSON.stringify(c.error.quote).slice(1, -1));
    if (c.kind === "questions") expect(c.questions.map((q) => q.id), c.id).toContain(c.error.questionId);
  }
  expect(CASES.filter((c) => c.error).length).toBeGreaterThanOrEqual(12);
  expect(CASES.filter((c) => !c.error).length).toBeGreaterThanOrEqual(6);
});

test("quotes match the injected error across spacing, $ and backslashes, but not when too short", () => {
  expect(overlaps("$2\\cdot 3=9$", "2 \\cdot 3 = 9")).toBe(true);
  expect(overlaps("độ dốc là $2 \\cdot 3 = 9$", "2 \\cdot 3 = 9")).toBe(true);
  expect(overlaps("9", "2 \\cdot 3 = 9")).toBe(false);
  expect(overlaps("x^{n-1}", "n x^{n+1}")).toBe(false);
});

test("scoring: a caught error is checked for quote and fix; a missed error, a false alarm and a broken run are told apart", async () => {
  const cases = pick("step-arithmetic", "step-wrong-key", "solution-dice", "step-clean-definition", "solution-clean-gauss", "questions-capital");
  const rs = await run(cases, (id) => {
    const step = cases.find((c) => c.id === id)!;
    if (id === "step-arithmetic" && step.kind === "step") {
      return { ok: false, issues: [{ quote: "$2 \\cdot 3 = 9$", problem: "2·3 = 6" }], corrected: { markdown: step.markdown.replace("= 9", "= 6"), stepSummary: step.stepSummary, check: fixed(step.check), illustrateIdea: null } };
    }
    if (id === "step-wrong-key" && step.kind === "step") {
      // Bắt được nhưng sửa sai đáp án: vẫn là bắt được, chỉ không "sửa hết lỗi".
      return { ok: false, issues: [{ quote: "đáp án", problem: "sai" }], corrected: { markdown: step.markdown, stepSummary: step.stepSummary, check: fixed(step.check, { correctIndex: 2 }), illustrateIdea: null } };
    }
    if (id === "solution-dice") return ok;
    if (id === "step-clean-definition" && step.kind === "step") {
      return { ok: false, issues: [{ quote: "giới hạn", problem: "viết lại" }], corrected: { markdown: "Viết lại.", stepSummary: step.stepSummary, check: fixed(step.check), illustrateIdea: null } };
    }
    if (id === "questions-capital") {
      // Sửa câu đúng (q2) mà bỏ qua câu sai (q1): là bỏ sót.
      return { ok: false, issues: [{ id: "q2", quote: "Thái Bình Dương", problem: "x" }], corrected: [{ id: "q2", prompt: "Đại dương lớn nhất là?", options: ["Đại Tây Dương", "Thái Bình Dương", "Ấn Độ Dương"], correctIndex: 1, explanation: "Thái Bình Dương." }] };
    }
    throw new Error("hết lượt");
  });
  const by = Object.fromEntries(rs.map((r) => [r.id, r]));
  expect(by["step-arithmetic"]).toMatchObject({ status: "caught", located: true, removed: true });
  expect(by["step-wrong-key"]).toMatchObject({ status: "caught", located: null, removed: false });
  expect(by["solution-dice"]).toMatchObject({ status: "missed" });
  expect(by["step-clean-definition"]).toMatchObject({ status: "false_positive" });
  expect(by["questions-capital"]).toMatchObject({ status: "missed" });
  expect(by["solution-clean-gauss"]).toMatchObject({ status: "failed" });
  expect(summarize(rs)).toMatchObject({ failed: 1, recall: 50, located: 100, fixed: 50, falsePositive: 100, counts: { withError: 4, caught: 2, clean: 1, falsePositives: 1 } });
});

test("a step case's material and the tutor's quotes reach the reviewer, as they do in the app", async () => {
  const prompts: string[] = [];
  await run(pick("subtle-step-misread-quote"), (_, req) => { prompts.push(req.prompt); return ok; });
  expect(prompts[0]).toContain("Định lý 3.2.");
  expect(prompts[0]).toContain('- "Nếu $f$ liên tục trên đoạn $[a, b]$');
});
