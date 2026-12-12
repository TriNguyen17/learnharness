// Vai reviewer: một model khác đọc soát cả bước học (bài giảng, tóm tắt, câu kiểm tra và đáp án, ý minh họa) trước khi
// người học thấy; sai thì sửa ở mọi chỗ cùng lúc, để không còn chỗ nào giữ lại lỗi đã sửa ở bài giảng.
import { z } from "zod";
import type { LectureReview, ModelRef, Question, Settings, UsageEntry } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { checkQuestion } from "./agents/teacher";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";

/** Một bước học do gia sư viết: những gì người học thấy, được chấm theo, hay được ghi vào đồ thị. */
export type LessonStep = { markdown: string; stepSummary: string; check: Question; illustrateIdea: string | null };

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

function showStep(s: LessonStep): string {
  const q = s.check;
  const options = q.kind === "choice" && q.options
    ? q.options.map((o, i) => `${i}. ${o}`).join("\n") + `\nĐáp án đang coi là đúng: ${q.correctIndex}`
    : "(câu mở, không có lựa chọn)";
  return [
    `# Bài giảng\n${s.markdown}`,
    `# Tóm tắt bước (ghi vào đồ thị tri thức)\n${s.stepSummary}`,
    `# Câu kiểm tra (${q.kind === "choice" ? "trắc nghiệm" : "câu mở"})\n${q.prompt}\n\n## Lựa chọn\n${options}\n\n## Giải thích đáp án\n${q.explanation ?? "(không có)"}`,
    `# Ý minh họa gia sư đề xuất\n${s.illustrateIdea ?? "(không có: illustrateIdea phải là null)"}`,
  ].join("\n\n");
}

export async function reviewStep(
  lesson: LessonStep & { goal: string; step: string },
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal: AbortSignal; sessionId: string; now: () => string },
): Promise<{ step: LessonStep; review: LectureReview; usage: UsageEntry }> {
  const ref = d.settings.roles.reviewer;
  const engine = d.engineFor(ref);
  const res = await runStructured(engine, {
    role: "reviewer", expect: "review", system: await buildSystemPrompt("reviewer", []),
    prompt: `# Mục tiêu của người học\n${lesson.goal}\n\n# Bước đang dạy\n${lesson.step}\n\n${showStep(lesson)}\n\n# Việc cần làm\nSoát bước học này theo hướng dẫn vai trò.`,
    model: ref.model, effort: ref.effort, signal: d.signal,
    meta: { sessionId: d.sessionId, goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, ReviewOut, (o) => {
    if (o.ok) return [];
    const c = o.corrected;
    if (!c) return ["ok = false thì corrected phải là cả bước học đã sửa."];
    const errs = o.issues.length ? [] : ["ok = false thì cần liệt kê issues."];
    if (!c.markdown.trim()) errs.push("corrected.markdown không được rỗng.");
    if (!c.stepSummary.trim()) errs.push("corrected.stepSummary không được rỗng.");
    // Câu đã sửa vẫn phải chấm được như câu gốc: cùng loại câu, đáp án trỏ tới một lựa chọn có thật.
    errs.push(...checkQuestion(fixedCheck(lesson.check, c.check), "corrected.check"));
    if ((c.illustrateIdea === null) !== (lesson.illustrateIdea === null)) errs.push("corrected.illustrateIdea: giữ null nếu bản gốc không có ý minh họa, và không bỏ ý minh họa đã có (sửa nó nếu sai).");
    return errs;
  });
  const usage: UsageEntry = { at: d.now(), role: "reviewer", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage };
  const o = res.output;
  if (o.ok || !o.corrected) {
    return { step: { markdown: lesson.markdown, stepSummary: lesson.stepSummary, check: lesson.check, illustrateIdea: lesson.illustrateIdea }, review: { status: "ok", issues: [] }, usage };
  }
  const c = o.corrected;
  return {
    step: { markdown: c.markdown.trim(), stepSummary: c.stepSummary.trim(), check: fixedCheck(lesson.check, c.check), illustrateIdea: c.illustrateIdea },
    review: { status: "fixed", issues: o.issues },
    usage,
  };
}
