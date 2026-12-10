// Vai reviewer: một model khác đọc soát bài giảng trước khi người học thấy; sai thì sửa.
import { z } from "zod";
import type { LectureReview, ModelRef, Settings, UsageEntry } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";

const ReviewOut = z.strictObject({
  ok: z.boolean(),
  issues: z.array(z.strictObject({ quote: z.string(), problem: z.string() })),
  corrected: z.string().nullable(),
});

export async function reviewLecture(
  lecture: { markdown: string; goal: string; step: string },
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal: AbortSignal; sessionId: string; now: () => string },
): Promise<{ markdown: string; review: LectureReview; usage: UsageEntry }> {
  const ref = d.settings.roles.reviewer;
  const engine = d.engineFor(ref);
  const res = await runStructured(engine, {
    role: "reviewer", expect: "review", system: await buildSystemPrompt("reviewer", []),
    prompt: `# Mục tiêu của người học\n${lecture.goal}\n\n# Bước đang dạy\n${lecture.step}\n\n# Bài giảng cần soát\n${lecture.markdown}\n\n# Việc cần làm\nSoát bài giảng theo hướng dẫn vai trò.`,
    model: ref.model, effort: ref.effort, signal: d.signal,
    meta: { sessionId: d.sessionId, goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, ReviewOut, (o) => (!o.ok && !o.corrected?.trim() ? ["ok = false thì corrected phải là bài giảng đã sửa."] : !o.ok && !o.issues.length ? ["ok = false thì cần liệt kê issues."] : []));
  const usage: UsageEntry = { at: d.now(), role: "reviewer", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage };
  const o = res.output;
  return o.ok || !o.corrected?.trim()
    ? { markdown: lecture.markdown, review: { status: "ok", issues: [] }, usage }
    : { markdown: o.corrected.trim(), review: { status: "fixed", issues: o.issues }, usage };
}
