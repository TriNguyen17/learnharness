// Chạy reviewer thật (cùng hàm app dùng) trên bộ mẫu có lỗi cài sẵn, rồi chấm: bắt được không, trích đúng chỗ không, bản sửa
// có bỏ được lỗi không; với mẫu đúng thì có báo nhầm không.
import type { LectureReview, Question } from "../shared/schemas";
import { reviewQuestions, reviewSolution, reviewStep, type ReviewDeps } from "../server/reviewer";
import type { EvalCase } from "./cases";

/** caught: reviewer báo có lỗi (mẫu có lỗi). located: một issue trích đúng đoạn sai. removed: bản sửa không còn lỗi. */
export type CaseResult = {
  id: string; kind: EvalCase["kind"]; hasError: boolean;
  status: "caught" | "missed" | "clean" | "false_positive" | "failed";
  located: boolean | null; removed: boolean | null;
  issues: LectureReview["issues"]; error?: string; ms: number;
};

/** Bỏ khoảng trắng, dấu $, dấu \ và ngoặc nhọn, chữ thường: so được "2 \cdot 3 = 9" với "2\cdot 3=9". */
export const norm = (t: string) => t.toLowerCase().replace(/[\s$\\{}]/g, "");
/** Đoạn reviewer trích có chứa (hay nằm trong) đoạn sai. Trích quá ngắn (dưới 3 ký tự) thì không tính. */
export const overlaps = (quote: string, wrong: string) => {
  const q = norm(quote), w = norm(wrong);
  return q.length >= 3 && (q.includes(w) || w.includes(q));
};

const questionText = (q: Question) => [q.prompt, ...(q.options ?? []), q.explanation ?? ""].join("\n");

type Outcome = { review: LectureReview; text: string; question?: Question; flagged?: string[] };

async function review(c: EvalCase, d: Omit<ReviewDeps, "sessionId"> & { author: { engine: string; model: string | null } }): Promise<Outcome> {
  const deps = { ...d, sessionId: `eval:${c.id}` };
  if (c.kind === "step") {
    const r = await reviewStep({ markdown: c.markdown, stepSummary: c.stepSummary, check: c.check, illustrateIdea: null, goal: c.goal, step: c.step, materials: c.materials, quotes: c.quotes }, deps);
    return { review: r.review, text: [r.step.markdown, r.step.stepSummary, questionText(r.step.check)].join("\n"), question: r.step.check };
  }
  if (c.kind === "solution") {
    const r = await reviewSolution({ goal: c.goal, exercise: c.exercise, solution: c.solution }, deps);
    return { review: r.review, text: r.solution };
  }
  const r = await reviewQuestions(c.questions, { goal: c.goal, context: c.context }, deps);
  const target = c.error?.questionId;
  const i = target ? c.questions.findIndex((q) => q.id === target) : -1;
  // Câu nào bị "sửa" (để đo báo nhầm trên các câu đúng của cùng lô).
  const flagged = c.questions.filter((_, j) => r.reviews[j]?.status === "fixed").map((q) => q.id);
  const issues = r.reviews.flatMap((x) => x.issues);
  const status = r.reviews.some((x) => x.status === "failed") ? "failed" : flagged.length ? "fixed" : "ok";
  return { review: { status, issues }, text: i >= 0 ? questionText(r.questions[i]) : "", question: i >= 0 ? r.questions[i] : undefined, flagged };
}

/** Chấm một mẫu từ kết quả soát (tách riêng để test được không cần gọi AI). */
export function score(c: EvalCase, o: Outcome, ms: number): CaseResult {
  const base = { id: c.id, kind: c.kind, hasError: !!c.error, issues: o.review.issues, ms };
  if (o.review.status === "failed") return { ...base, status: "failed", located: null, removed: null };
  const e = c.error;
  if (!e) return { ...base, status: o.review.status === "fixed" ? "false_positive" : "clean", located: null, removed: null };
  // Lô câu hỏi: phải bắt đúng câu có lỗi; sửa câu khác mà bỏ qua câu lỗi là bỏ sót.
  const caught = o.review.status === "fixed" && (!o.flagged || !e.questionId || o.flagged.includes(e.questionId));
  if (!caught) return { ...base, status: "missed", located: false, removed: false };
  const located = e.quote ? o.review.issues.some((x) => overlaps(x.quote, e.quote!)) : null;
  let removed: boolean | null = null;
  if (e.correctIndex !== undefined) removed = o.question?.correctIndex === e.correctIndex;
  else if (e.quote) removed = !norm(o.text).includes(norm(e.quote));
  return { ...base, status: "caught", located, removed };
}

export async function runEval(
  cases: EvalCase[],
  d: Omit<ReviewDeps, "sessionId"> & { author: { engine: string; model: string | null } },
  opts: { concurrency?: number; onResult?: (r: CaseResult) => void } = {},
): Promise<CaseResult[]> {
  const out: CaseResult[] = new Array(cases.length);
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      const c = cases[i];
      const t = Date.now();
      try {
        out[i] = score(c, await review(c, d), Date.now() - t);
      } catch (e) {
        out[i] = { id: c.id, kind: c.kind, hasError: !!c.error, status: "failed", located: null, removed: null, issues: [], error: (e as Error).message, ms: Date.now() - t };
      }
      opts.onResult?.(out[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 3) }, worker));
  return out;
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

export function summarize(rs: CaseResult[]) {
  const withError = rs.filter((r) => r.hasError && r.status !== "failed");
  const clean = rs.filter((r) => !r.hasError && r.status !== "failed");
  const caught = withError.filter((r) => r.status === "caught");
  const locatable = caught.filter((r) => r.located !== null);
  return {
    cases: rs.length,
    failed: rs.filter((r) => r.status === "failed").length,
    /** Tỷ lệ lỗi bắt được (recall). */
    recall: pct(caught.length, withError.length),
    /** Trong lỗi bắt được: trích đúng đoạn sai. */
    located: pct(locatable.filter((r) => r.located).length, locatable.length),
    /** Trong lỗi bắt được (và đo được): bản sửa thật sự bỏ được lỗi. */
    fixed: pct(caught.filter((r) => r.removed).length, caught.filter((r) => r.removed !== null).length),
    /** Tỷ lệ báo nhầm trên mẫu đúng. */
    falsePositive: pct(clean.filter((r) => r.status === "false_positive").length, clean.length),
    counts: { withError: withError.length, caught: caught.length, clean: clean.length, falsePositives: clean.filter((r) => r.status === "false_positive").length },
  };
}
