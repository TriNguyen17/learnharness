// Vai carder: góp ý một thẻ ôn người học tự viết. Không lưu gì; người học tự quyết có sửa hay không.
import { z } from "zod";
import type { ModelRef, Settings } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";

export const CardFeedback = z.strictObject({ ok: z.boolean(), issues: z.array(z.string()), front: z.string(), back: z.string() });
export type CardFeedback = z.infer<typeof CardFeedback>;

/** Thẻ chưa đạt thì màn hình nêu issues và mời người học dùng front/back thay bản đang viết.
 *  Không có issues thì người học không biết thẻ sai ở đâu; một mặt trống thì xóa chữ họ đã viết ở mặt đó. */
function checkFeedback(o: CardFeedback): string[] {
  if (o.ok) return [];
  const errors: string[] = [];
  if (!o.front.trim() || !o.back.trim()) errors.push("ok = false thì front và back là bản sửa của cả thẻ, không được trống.");
  if (!o.issues.length) errors.push("ok = false thì cần liệt kê issues.");
  return errors;
}

export async function cardFeedback(
  card: { front: string; back: string; kind: "basic" | "reinvent" },
  claimText: string | null,
  d: { loadSettings: () => Promise<Settings>; engineFor: (r: ModelRef) => Engine; signal?: AbortSignal },
): Promise<CardFeedback> {
  const ref = (await d.loadSettings()).roles.carder;
  const prompt = [
    claimText ? `# Mệnh đề trong đồ thị mà thẻ này ôn\n${claimText}` : "",
    `# Thẻ người học viết (${card.kind === "reinvent" ? "thẻ phát minh lại" : "thẻ hỏi đáp"})\n## Mặt trước\n${card.front}\n## Mặt sau\n${card.back}`,
    "# Việc cần làm\nGóp ý thẻ này theo hướng dẫn vai trò.",
  ].filter(Boolean).join("\n\n");
  const res = await runStructured(d.engineFor(ref), {
    role: "carder", expect: "card", system: await buildSystemPrompt("carder", []), prompt,
    model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal,
    meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, CardFeedback, checkFeedback);
  return res.output;
}
