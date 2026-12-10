import type { z } from "zod";
import { toEngineSchema } from "./schema";
import type { Engine, EngineRequest, TokenUsage } from "./types";

export class StructuredOutputError extends Error {
  constructor(readonly errors: string[]) {
    super(`AI trả lời sai định dạng 2 lần: ${errors[0] ?? "không rõ lỗi"}`);
    this.name = "StructuredOutputError";
  }
}

const add = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite,
});

function validate<T>(schema: z.ZodType<T>, check: (out: T) => string[], raw: unknown): { value: T | null; errors: string[] } {
  const p = schema.safeParse(raw);
  if (!p.success) return { value: null, errors: p.error.issues.map((i) => `${i.path.join(".") || "(gốc)"}: ${i.message}`) };
  const errors = check(p.data);
  return { value: errors.length ? null : p.data, errors };
}

/** Gọi engine tối đa 2 lần; lần 2 kèm danh sách lỗi. EngineError được ném lại ngay. */
export async function runStructured<T>(
  engine: Engine,
  req: Omit<EngineRequest, "schema">,
  schema: z.ZodType<T>,
  check: (out: T) => string[],
): Promise<{ output: T; usage: TokenUsage; durationMs: number; attempts: 1 | 2; model: string | null }> {
  const js = toEngineSchema(schema);
  const first = await engine.run({ ...req, schema: js });
  const v1 = validate(schema, check, first.output);
  if (v1.value !== null) return { output: v1.value, usage: first.usage, durationMs: first.durationMs, attempts: 1, model: first.model };

  // Ghi lại để biết vai nào hay trả sai định dạng: mỗi lần thử lại tốn gấp đôi thời gian và token.
  console.warn(`[${req.role}/${req.expect}] trả lời sai định dạng, thử lại: ${v1.errors.join(" | ").slice(0, 600)}`);
  const prompt = `${req.prompt}\n\n# Lỗi ở lần trả lời trước\nLần trước bạn trả JSON vi phạm các điểm sau. Hãy trả lại toàn bộ JSON, đã sửa:\n${v1.errors.map((e) => `- ${e}`).join("\n")}`;
  const second = await engine.run({ ...req, prompt, schema: js });
  const usage = add(first.usage, second.usage);
  const v2 = validate(schema, check, second.output);
  if (v2.value === null) throw new StructuredOutputError(v2.errors);
  return { output: v2.value, usage, durationMs: first.durationMs + second.durationMs, attempts: 2, model: second.model };
}
