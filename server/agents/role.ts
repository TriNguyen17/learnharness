import type { z } from "zod";
import type { Claim } from "../../shared/graph";
import type { Source } from "../../shared/schemas";
import type { Extraction } from "../graph";
import type {
  Calibration, Expect, LearnerProfile, MaterialMeta, NewEvent, ProfileSynthesis, Question, QuestionRole, RoleName, Session, Settings,
} from "../../shared/schemas";

export type RoleContext = {
  session: Session;
  profile: LearnerProfile | null;
  calibration: Calibration;
  settings: Settings;
  expect: Expect;
  now: string;
  newId: () => string;
  materials: { meta: MaterialMeta; text: string }[];
  /** Những gì đã học ở các buổi khác cùng môn (formatSubjectMemory); null nếu không có. */
  subjectMemory?: string | null;
  /** Buổi học gốc khi session.reviewOf khác null. */
  source?: Session | null;
  /** Mệnh đề cũ trong đồ thị liên quan tới buổi này (cho vai extractor). */
  related?: Claim[];
  /** Vị trí trong lộ trình dài hạn (cho planner). */
  roadmap?: string | null;
  /** Nguồn đọc thêm đã kiểm link (buổi + môn). */
  sources?: Source[];
  /** Mệnh đề đã học ở buổi khác, liên quan tới nút đang giảng (cho teacher), kèm ghi chú Obsidian của người học. */
  priorClaims?: Claim[];
  /** Buổi luyện tập: mệnh đề đang luyện và tiền đề của chúng. */
  practice?: { claims: Claim[]; premises: Claim[] };
};

export type ApplyResult = { session: Session; next: { role: RoleName; expect: Expect } | null; profile?: ProfileSynthesis; extraction?: Extraction; practiceResult?: { claimIds: string[]; correct: boolean; exerciseId: string; hintsUsed: number; mistake: string | null } };

export interface Role<T> {
  name: RoleName;
  schema: z.ZodType<T>;
  /** Schema hẹp hơn cho một loại lượt (chỉ các hành động lượt đó được dùng); không có thì dùng schema. */
  schemaFor?(expect: Expect): z.ZodType<T>;
  prompt(ctx: RoleContext): string;
  check(ctx: RoleContext, out: T): string[];
  apply(ctx: RoleContext, out: T): ApplyResult;
}

/** Trả session mới với các event được gắn id và thời điểm. */
export function withEvents(ctx: RoleContext, s: Session, events: NewEvent[], patch: Partial<Session> = {}): Session {
  return {
    ...s,
    ...patch,
    events: [...s.events, ...events.map((e) => ({ ...e, id: ctx.newId(), at: ctx.now }) as Session["events"][number])],
    updatedAt: ctx.now,
  };
}

export function questionCount(s: Session, role: QuestionRole): number {
  return s.events.filter((e) => e.type === "question" && e.role === role).length;
}

/** Cặp câu hỏi và câu trả lời (nếu có) theo thứ tự, lọc theo vai trò câu hỏi. */
export function questionAnswers(s: Session, roles: QuestionRole[]) {
  const answers = new Map<string, Extract<Session["events"][number], { type: "answer" }>>();
  for (const e of s.events) if (e.type === "answer") answers.set(e.answer.questionId, e);
  return s.events
    .filter((e): e is Extract<Session["events"][number], { type: "question" }> => e.type === "question" && roles.includes(e.role))
    .map((q) => ({ q, a: answers.get(q.question.id) ?? null }));
}

/** Kiểm câu trắc nghiệm có đáp án (dùng cho probe, predict, check). */
export function checkGradedChoice(q: Question, label: string, min = 3, max = 5): string[] {
  const errs: string[] = [];
  if (q.kind !== "choice") return [`${label}: phải là câu trắc nghiệm (kind 'choice').`];
  const n = q.options?.length ?? 0;
  if (n < min || n > max) errs.push(`${label}: cần ${min}–${max} lựa chọn (đang có ${n}).`);
  if (q.correctIndex === null || q.correctIndex < 0 || q.correctIndex >= n) errs.push(`${label}: correctIndex phải trỏ tới một lựa chọn có thật.`);
  if (!q.explanation?.trim()) errs.push(`${label}: cần explanation ngắn.`);
  if (!q.prompt.trim()) errs.push(`${label}: prompt rỗng.`);
  return errs;
}

export function checkOpen(q: Question, label: string): string[] {
  const errs: string[] = [];
  if (!q.prompt.trim()) errs.push(`${label}: prompt rỗng.`);
  if (q.options !== null || q.correctIndex !== null) errs.push(`${label}: câu mở phải có options và correctIndex là null.`);
  return errs;
}

export const GOAL_LABEL = { deep: "Hiểu sâu", task: "Đủ để làm việc", review: "Ôn lại", check: "Kiểm tra mức độ" } as const;

export function goalSection(s: Session): string {
  return [
    "# Mục tiêu của người học",
    s.goal,
    s.context.trim() ? `Bối cảnh: ${s.context.trim()}` : "",
    `Kiểu mục tiêu: ${GOAL_LABEL[s.goalType]} (goalType: ${s.goalType})`,
  ].filter(Boolean).join("\n");
}

export const join = (parts: string[]) => parts.filter((p) => p && p.trim()).join("\n\n");

/**
 * Xáo thứ tự phương án của mọi câu trắc nghiệm có đáp án trong output của model (cập nhật correctIndex).
 * Model hay đặt đáp án đúng ở giữa và dài nhất; xáo bằng code thì vị trí không còn lộ đáp án.
 * Prompt dặn không nhắc phương án bằng chữ cái, nên explanation vẫn đúng sau khi xáo.
 */
export function shuffleChoices<T>(out: T, rand: () => number = Math.random): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    const o = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    if (o.kind === "choice" && Array.isArray(o.options) && typeof o.correctIndex === "number" && o.correctIndex >= 0 && o.correctIndex < o.options.length) {
      const order = o.options.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      return { ...o, options: order.map((i) => (o.options as unknown[])[i]), correctIndex: order.indexOf(o.correctIndex) };
    }
    return o;
  };
  return walk(out) as T;
}
