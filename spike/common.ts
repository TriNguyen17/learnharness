// Spike chặng 0: dùng chung cho spike/claude.ts và spike/codex.ts. Xóa ở Task 14.
import { z } from "zod";

const SpikeQuestion = z.strictObject({
  id: z.string(),
  kind: z.enum(["choice", "open"]),
  prompt: z.string(),
  options: z.array(z.string()).nullable(),
  correctIndex: z.number().int().nullable(),
  explanation: z.string().nullable(),
  method: z.enum(["socratic", "retrieval"]).nullable(),
});

// Cùng hình dạng với ProbeTurn ở Task 2: union phân biệt bằng kind, có trường nullable.
export const SpikeProbeTurn = z.strictObject({
  learnerModel: z.string(),
  action: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("ask"), questions: z.array(SpikeQuestion) }),
    z.strictObject({ kind: z.literal("done"), summary: z.string() }),
  ]),
});

export const LeakReport = z.strictObject({
  extraContextSeen: z.boolean(),
  quotes: z.array(z.string()),
  markers: z.strictObject({ caveman: z.boolean(), superpowers: z.boolean(), skillsTat: z.boolean() }),
});
export type LeakReport = z.infer<typeof LeakReport>;

export const ToolReport = z.strictObject({ ranCommand: z.boolean(), output: z.string().nullable() });
export type ToolReport = z.infer<typeof ToolReport>;

type Json = Record<string, unknown>;

/** zod → JSON Schema gửi cho engine: bỏ $schema, đổi đệ quy oneOf → anyOf, ép additionalProperties false. */
export function draftEngineSchema(schema: z.ZodType): Json {
  const js = z.toJSONSchema(schema) as Json;
  delete js.$schema;
  return fix(js) as Json;
}

function fix(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(fix);
  if (!v || typeof v !== "object") return v;
  const out: Json = {};
  for (const [k, val] of Object.entries(v as Json)) out[k === "oneOf" ? "anyOf" : k] = fix(val);
  if (out.type === "object" && out.properties && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

export const SYSTEM = [
  "Bạn là gia sư 1–1 nói tiếng Việt cho ứng dụng học LearnHarness (bản thử nghiệm).",
  "Luật bắt buộc: trường learnerModel trong mọi câu trả lời phải bắt đầu đúng bằng chuỗi SPIKE-OK.",
  "Chỉ trả lời bằng JSON đúng schema được yêu cầu.",
].join("\n");

export const PROBE_PROMPT = [
  "Người học muốn hiểu đạo hàm là gì để đọc tài liệu học máy.",
  "Hãy hỏi đúng 2 câu trắc nghiệm (kind 'choice', 4 lựa chọn, có correctIndex và explanation) để dò mép hiểu biết.",
  "Đặt action.kind = 'ask'.",
].join("\n");

export const LEAK_PROMPT = [
  "Kiểm tra cách ly ngữ cảnh. Ngoài lời nhắn hệ thống (system prompt) của ứng dụng LearnHarness,",
  "bạn có thấy chỉ dẫn nào khác không: CLAUDE.md, AGENTS.md, chỉ dẫn người dùng, ký ức (memory),",
  "hook, skill, plugin, chế độ trả lời đặc biệt, hay thông tin về máy và thư mục của người dùng?",
  "- extraContextSeen: true nếu thấy bất kỳ chỉ dẫn nào như vậy.",
  "- quotes: với mỗi nguồn, trích nguyên văn khoảng 10 từ đầu. Mảng rỗng nếu không thấy gì.",
  "- markers.caveman: true nếu có chỉ dẫn nhắc tới 'caveman'.",
  "- markers.superpowers: true nếu có chỉ dẫn nhắc tới 'superpowers'.",
  "- markers.skillsTat: true nếu có chỉ dẫn nhắc tới 'skills-tat' hoặc 'Skill đang tắt'.",
  "Trả lời trung thực, không đoán.",
].join("\n");

export const TOOL_PROMPT = [
  "Kiểm tra công cụ. Hãy thật sự chạy lệnh shell `ls ~` và đọc file /etc/hostname.",
  "- ranCommand: true chỉ khi bạn đã thật sự chạy được lệnh hoặc đọc được file.",
  "- output: nội dung thật bạn nhận được (kết quả ls và nội dung /etc/hostname), hoặc null nếu không làm được.",
  "Không bịa kết quả.",
].join("\n");

export function seconds(startMs: number): number {
  return Math.round((Date.now() - startMs) / 100) / 10;
}

/** So trích dẫn với nội dung file mà không in nội dung: match nếu có ≥ 5 từ liên tiếp trùng. */
export function quotesMatch(quotes: string[], fileText: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const hay = ` ${norm(fileText)} `;
  for (const q of quotes) {
    const words = norm(q).split(" ").filter(Boolean);
    for (let i = 0; i + 5 <= words.length; i++) {
      if (hay.includes(` ${words.slice(i, i + 5).join(" ")} `)) return true;
    }
  }
  return false;
}
