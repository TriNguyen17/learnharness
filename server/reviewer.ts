// Vai reviewer: một model khác đọc soát cả bước học (bài giảng, tóm tắt, câu kiểm tra và đáp án, ý minh họa) trước khi
// người học thấy; sai thì sửa ở mọi chỗ cùng lúc, để không còn chỗ nào giữ lại lỗi đã sửa ở bài giảng. Ngoài bước học còn
// soát các câu có đáp án xác định (câu dò, câu đoán) và lời giải đầy đủ của coach.
import { z } from "zod";
import type { Expect, LectureReview, ModelRef, Question, Settings, UsageEntry } from "../shared/schemas";
import { formatMaterials } from "./agents/context";
import { buildSystemPrompt } from "./agents/prompts";
import { join } from "./agents/role";
import { checkQuestion } from "./agents/teacher";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";

/** Một bước học do gia sư viết: những gì người học thấy, được chấm theo, hay được ghi vào đồ thị. */
export type LessonStep = { markdown: string; stepSummary: string; check: Question; illustrateIdea: string | null };
/** Engine và model thực tế đã viết ra nội dung (đã tính model riêng của buổi), để biết reviewer có độc lập không. */
export type Author = { engine: string; model: string | null };

const ReviewOut = z.strictObject({
  ok: z.boolean(),
  issues: z.array(z.strictObject({ quote: z.string(), problem: z.string() })),
  corrected: z.strictObject({
    markdown: z.string(),
    stepSummary: z.string(),
    check: z.strictObject({ prompt: z.string(), options: z.array(z.string()).nullable(), correctIndex: z.number().int().nullable(), explanation: z.string().nullable() }),
    illustrateIdea: z.string().nullable(),
  }).nullable(),
});
type Corrected = NonNullable<z.infer<typeof ReviewOut>["corrected"]>;

/** Câu kiểm tra sau khi sửa: giữ id, loại câu và phương pháp của câu gốc. */
const fixedCheck = (orig: Question, c: Corrected["check"]): Question => ({ ...orig, ...c });

const TRANSFER_NOTE = "Đây là câu vận dụng: cố ý đặt trong tình huống khác hẳn bài giảng và không nêu tên ý cần dùng, để người học tự chọn ý, giải thích vì sao rồi giải. Bản sửa phải giữ đúng các điều đó.";

/** Bản sửa phải giữ số lựa chọn của câu gốc (thứ tự lựa chọn đúng mới so được với cách người học chọn). */
const sameOptions = (orig: Question, options: string[] | null, label: string): string[] =>
  (orig.options?.length ?? 0) === (options?.length ?? 0) ? [] : [`${label}: giữ đúng ${orig.options?.length ?? 0} lựa chọn như câu gốc.`];
/** ok = true chỉ khi không có gì để sửa: kết quả tự mâu thuẫn thì bắt trả lại, không âm thầm bỏ bản sửa. */
const okClean = (o: { ok: boolean; issues: unknown[]; corrected: unknown }): string[] =>
  o.ok && (o.issues.length || o.corrected !== null) ? ["ok = true thì issues phải rỗng và corrected là null; có lỗi thì ok = false."] : [];

type Quote = { text: string; material: string };

function showStep(s: LessonStep & { transfer?: boolean; quotes?: Quote[] }): string {
  const q = s.check;
  const options = q.kind === "choice" && q.options
    ? q.options.map((o, i) => `${i}. ${o}`).join("\n") + `\nĐáp án đang coi là đúng: ${q.correctIndex}`
    : "(câu mở, không có lựa chọn)";
  return [
    `# Bài giảng\n${s.markdown}`,
    `# Tóm tắt bước (ghi vào đồ thị tri thức)\n${s.stepSummary}`,
    `# Câu kiểm tra (${q.kind === "choice" ? "trắc nghiệm" : "câu mở"}${s.transfer ? ", câu vận dụng" : ""})\n${s.transfer ? `${TRANSFER_NOTE}\n\n` : ""}${q.prompt}\n\n## Lựa chọn\n${options}\n\n## Giải thích đáp án\n${q.explanation ?? "(không có)"}`,
    `# Ý minh họa gia sư đề xuất\n${s.illustrateIdea ?? "(không có: illustrateIdea phải là null)"}`,
    s.quotes?.length ? `# Đoạn gia sư trích từ tài liệu (app đã kiểm: có nguyên văn trong tài liệu)\n${s.quotes.map((q) => `- "${q.text}" (${q.material})`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

export type ReviewDeps = { settings: Settings; engineFor: (r: ModelRef) => Engine; signal: AbortSignal; sessionId: string; now: () => string };

/**
 * Chạy reviewer một lần. Trả kèm ai soát: `by` (engine · model) và `independent` (khác engine hoặc model với vai viết ra
 * nội dung; cùng model thì soát không độc lập, dễ bỏ qua đúng lỗi nó vừa mắc).
 */
async function runReview<T>(expect: Expect, author: Author, prompt: string, schema: z.ZodType<T>, validate: (o: T) => string[], d: ReviewDeps) {
  const ref = d.settings.roles.reviewer;
  const engine = d.engineFor(ref);
  const res = await runStructured(engine, {
    role: "reviewer", expect, system: await buildSystemPrompt("reviewer", []), prompt,
    model: ref.model, effort: ref.effort, signal: d.signal,
    meta: { sessionId: d.sessionId, goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, schema, validate);
  const model = res.model ?? ref.model;
  const usage: UsageEntry = { at: d.now(), role: "reviewer", engine: engine.id, model, effort: ref.effort, durationMs: res.durationMs, ...res.usage };
  return { output: res.output, usage, who: { by: `${engine.id} · ${model ?? "mặc định"}`, independent: author.engine !== engine.id || author.model !== model } };
}

export async function reviewStep(
  lesson: LessonStep & { goal: string; step: string; transfer?: boolean; materials?: string; quotes?: Quote[] },
  d: ReviewDeps & { author: Author },
): Promise<{ step: LessonStep; review: LectureReview; usage: UsageEntry }> {
  const { output: o, usage, who } = await runReview("review", d.author,
    join([`# Mục tiêu của người học\n${lesson.goal}`, formatMaterials(lesson.materials ?? ""), `# Bước đang dạy\n${lesson.step}`, showStep(lesson), "# Việc cần làm\nSoát bước học này theo hướng dẫn vai trò."]),
    ReviewOut, (o) => {
    if (o.ok) return okClean(o);
    const c = o.corrected;
    if (!c) return ["ok = false thì corrected phải là cả bước học đã sửa."];
    const errs = o.issues.length ? [] : ["ok = false thì cần liệt kê issues."];
    if (!c.markdown.trim()) errs.push("corrected.markdown không được rỗng.");
    if (!c.stepSummary.trim()) errs.push("corrected.stepSummary không được rỗng.");
    // Câu đã sửa vẫn phải chấm được như câu gốc: cùng loại câu, đáp án trỏ tới một lựa chọn có thật.
    errs.push(...checkQuestion(fixedCheck(lesson.check, c.check), "corrected.check"), ...sameOptions(lesson.check, c.check.options, "corrected.check"));
    if ((c.illustrateIdea === null) !== (lesson.illustrateIdea === null)) errs.push("corrected.illustrateIdea: giữ null nếu bản gốc không có ý minh họa, và không bỏ ý minh họa đã có (sửa nó nếu sai).");
    return errs;
  }, d);
  if (o.ok || !o.corrected) {
    return { step: { markdown: lesson.markdown, stepSummary: lesson.stepSummary, check: lesson.check, illustrateIdea: lesson.illustrateIdea }, review: { status: "ok", issues: [], ...who }, usage };
  }
  const c = o.corrected;
  return {
    step: { markdown: c.markdown.trim(), stepSummary: c.stepSummary.trim(), check: fixedCheck(lesson.check, c.check), illustrateIdea: c.illustrateIdea },
    review: { status: "fixed", issues: o.issues, ...who },
    usage,
  };
}

const Issues = z.array(z.strictObject({ quote: z.string(), problem: z.string() }));
const QuestionsOut = z.strictObject({
  ok: z.boolean(),
  // id: câu bị lỗi, để mỗi câu chỉ hiện các lỗi của chính nó.
  issues: z.array(z.strictObject({ id: z.string(), quote: z.string(), problem: z.string() })),
  corrected: z.array(z.strictObject({ id: z.string(), prompt: z.string(), options: z.array(z.string()).nullable(), correctIndex: z.number().int().nullable(), explanation: z.string().nullable() })).nullable(),
});

function showQuestion(q: Question): string {
  const options = q.kind === "choice" && q.options
    ? q.options.map((o, i) => `${i}. ${o}`).join("\n") + `\nĐáp án đang coi là đúng: ${q.correctIndex ?? "(không có)"}`
    : "(câu mở, không có lựa chọn)";
  return `## Câu ${q.id} (${q.kind === "choice" ? "trắc nghiệm" : "câu mở"})\n${q.prompt}\n\n### Lựa chọn\n${options}\n\n### Giải thích đáp án\n${q.explanation ?? "(không có)"}`;
}

/**
 * Soát một lô câu hỏi có đáp án (câu dò đầu buổi, câu đoán trước khi giảng). Câu đã sửa giữ id, loại câu, số lựa chọn và
 * phương pháp của câu gốc; câu nào không sửa giữ nguyên. Kết quả soát theo từng câu, cùng thứ tự với `qs`.
 */
export async function reviewQuestions(
  qs: Question[], x: { goal: string; context: string; materials?: string }, d: ReviewDeps & { author: Author },
): Promise<{ questions: Question[]; reviews: LectureReview[]; usage: UsageEntry }> {
  const byId = new Map(qs.map((q) => [q.id, q]));
  const { output: o, usage, who } = await runReview("review_questions", d.author,
    join([`# Mục tiêu của người học\n${x.goal}`, formatMaterials(x.materials ?? ""), `# Các câu cần soát\n${x.context}`, qs.map(showQuestion).join("\n\n"), '# Việc cần làm\nSoát các câu hỏi này theo hướng dẫn vai trò (phần "Soát câu hỏi").']),
    QuestionsOut, (o) => {
      if (o.ok) return okClean(o);
      if (!o.corrected?.length) return ["ok = false thì corrected phải liệt kê các câu đã sửa."];
      const errs = o.issues.length ? [] : ["ok = false thì cần liệt kê issues."];
      const seen = new Set<string>();
      for (const c of o.corrected) {
        const orig = byId.get(c.id);
        if (!orig) { errs.push(`corrected: id "${c.id}" không phải câu cần soát.`); continue; }
        if (seen.has(c.id)) errs.push(`corrected: câu ${c.id} xuất hiện hai lần; mỗi câu chỉ một bản sửa.`);
        seen.add(c.id);
        const { id: _id, ...rest } = c;
        errs.push(...checkQuestion({ ...orig, ...rest }, `corrected[${c.id}]`), ...sameOptions(orig, c.options, `corrected[${c.id}]`));
      }
      for (const i of o.issues) if (!seen.has(i.id)) errs.push(`issues: câu ${i.id} có lỗi thì phải có bản sửa trong corrected.`);
      return errs;
    }, d);
  const fixes = new Map((o.ok ? [] : o.corrected ?? []).map(({ id, ...rest }) => [id, rest]));
  return {
    questions: qs.map((q) => (fixes.has(q.id) ? { ...q, ...fixes.get(q.id) } : q)),
    reviews: qs.map((q) => (fixes.has(q.id)
      ? { status: "fixed", issues: o.issues.filter((i) => i.id === q.id).map(({ quote, problem }) => ({ quote, problem })), ...who }
      : { status: "ok", issues: [], ...who })),
    usage,
  };
}

const SolutionOut = z.strictObject({ ok: z.boolean(), issues: Issues, corrected: z.string().nullable() });

/** Soát lời giải đầy đủ coach đưa khi người học xin xem lời giải. */
export async function reviewSolution(
  x: { goal: string; exercise: string; solution: string; materials?: string }, d: ReviewDeps & { author: Author },
): Promise<{ solution: string; review: LectureReview; usage: UsageEntry }> {
  const { output: o, usage, who } = await runReview("review_solution", d.author,
    join([`# Mục tiêu của người học\n${x.goal}`, formatMaterials(x.materials ?? ""), `# Đề bài\n${x.exercise}`, `# Lời giải cần soát\n${x.solution}`, '# Việc cần làm\nSoát lời giải này theo hướng dẫn vai trò (phần "Soát lời giải").']),
    SolutionOut, (o) => {
      if (o.ok) return okClean(o);
      const errs = o.issues.length ? [] : ["ok = false thì cần liệt kê issues."];
      if (!o.corrected?.trim()) errs.push("ok = false thì corrected phải là cả lời giải đã sửa.");
      return errs;
    }, d);
  if (o.ok || !o.corrected?.trim()) return { solution: x.solution, review: { status: "ok", issues: [], ...who }, usage };
  return { solution: o.corrected.trim(), review: { status: "fixed", issues: o.issues, ...who }, usage };
}
