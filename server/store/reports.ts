// Người học báo một nội dung AI viết là sai ("Báo sai"): lỗi đã lọt qua mọi lớp soát. Lưu kèm bản chụp nội dung lúc báo
// (buổi học có thể bị sửa sau đó) và model đã viết, để thành mẫu mới cho bộ đo ảo giác (npm run reports).
import { join } from "node:path";
import { z } from "zod";
import { Question, type Session } from "../../shared/schemas";
import { readJson, writeJsonAtomic } from "./files";

export const MAX_REPORT_NOTE = 2000;
const REPORTABLE = ["explanation", "teacher_reply", "coach", "question"] as const;
type Reportable = (typeof REPORTABLE)[number];

const Report = z.strictObject({
  id: z.string(), at: z.string(), sessionId: z.string(), goal: z.string(), eventId: z.string(), eventType: z.enum(REPORTABLE),
  /** Điều người học thấy sai (có thể rỗng: chỉ bấm báo). */
  note: z.string(),
  /** Nội dung bị báo, chụp lúc báo. */
  content: z.string(),
  /** Lượt AI gần nhất trước nội dung đó (vai, engine, model); null nếu buổi không ghi. */
  author: z.strictObject({ role: z.string(), engine: z.string(), model: z.string().nullable() }).nullable(),
  /** Câu hỏi bị báo (khi eventType là question), để dựng lại thành mẫu lô câu hỏi. */
  question: Question.optional(),
});
export type Report = z.infer<typeof Report>;
const File = z.strictObject({ version: z.literal(1), reports: z.array(Report) });

const showQuestion = (q: Question) => [
  q.prompt,
  ...(q.options ?? []).map((o, i) => `${i}. ${o}${q.correctIndex === i ? " (đáp án)" : ""}`),
  q.explanation ? `Giải thích: ${q.explanation}` : "",
].filter(Boolean).join("\n");

/** Bản chụp nội dung và người viết của một sự kiện báo được; null nếu sự kiện không có hay không phải nội dung AI viết. */
export function snapshot(s: Session, eventId: string): Pick<Report, "eventType" | "content" | "author" | "question"> | null {
  const e = s.events.find((x) => x.id === eventId);
  if (!e || !(REPORTABLE as readonly string[]).includes(e.type)) return null;
  let content: string;
  if (e.type === "explanation") content = `${e.markdown}\n\nTóm tắt: ${e.stepSummary}`;
  else if (e.type === "teacher_reply") content = e.markdown;
  else if (e.type === "coach") content = [e.feedback, e.hint ? `Gợi ý: ${e.hint}` : "", e.solution ? `Lời giải:\n${e.solution}` : ""].filter(Boolean).join("\n\n");
  else if (e.type === "question") content = showQuestion(e.question);
  else return null;
  const u = s.usage.filter((x) => x.at <= e.at && x.role !== "reviewer").at(-1);
  return {
    eventType: e.type as Reportable, content, author: u ? { role: u.role, engine: u.engine, model: u.model ?? null } : null,
    ...(e.type === "question" ? { question: e.question } : {}),
  };
}

/** Các lần báo sai, lưu ở <dir>/reports.json; ghi tuần tự. */
export class ReportStore {
  private readonly path: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(dir: string) {
    this.path = join(dir, "reports.json");
  }
  async all(): Promise<Report[]> {
    return (await readJson(this.path, File))?.reports ?? [];
  }
  add(r: Report): Promise<Report> {
    const run = this.queue.then(async () => {
      await writeJsonAtomic(this.path, { version: 1, reports: [...(await this.all()), r] });
      return r;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
