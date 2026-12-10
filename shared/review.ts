import type { Session } from "./schemas";

/** Khoảng cách ôn (ngày) theo mốc; mốc cuối lặp lại mãi. */
export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 16, 35];
/** Tỉ lệ đúng tối thiểu (%) để lên mốc kế tiếp. */
export const REVIEW_PASS = 70;

export type ReviewItem = {
  sessionId: string;
  title: string;
  step: number;
  lastAt: string;
  dueAt: string;
  overdue: boolean;
  /** Buổi ôn đang làm dở của chuỗi này, nếu có. */
  activeReviewId: string | null;
};

/** % đúng trên các câu đã chấm (làm tròn); null nếu không có câu nào được chấm. */
export function reviewAccuracy(s: Session): number | null {
  // Câu đoán trước (predict) là kiểm tra trước khi học, sai là bình thường: không tính vào kết quả ôn.
  const graded = new Set(s.events.filter((e) => e.type === "question" && (e.role === "probe" || e.role === "check")).map((e) => e.type === "question" ? e.question.id : ""));
  let n = 0, right = 0;
  for (const e of s.events) {
    if (e.type !== "answer" || e.correct === null || !graded.has(e.answer.questionId)) continue;
    n++;
    if (e.correct) right++;
  }
  return n ? Math.round((right / n) * 100) : null;
}

const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86_400_000).toISOString();

/** Một mục cho mỗi buổi học gốc đã xong, sắp theo ngày đến hạn tăng dần. */
export function reviewSchedule(sessions: Session[], now: string): ReviewItem[] {
  const roots = sessions.filter((s) => s.kind === "learn" && s.phase === "done" && s.reviewOf === null);
  return roots
    .map((root) => {
      const chain = sessions.filter((s) => s.reviewOf === root.id);
      const reviews = chain.filter((s) => s.phase === "done").sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
      let step = 0;
      let lastAt = root.updatedAt;
      for (const r of reviews) {
        const acc = reviewAccuracy(r);
        if (acc !== null) step = acc >= REVIEW_PASS ? step + 1 : 0;
        lastAt = r.updatedAt;
      }
      const dueAt = addDays(lastAt, REVIEW_INTERVALS_DAYS[Math.min(step, REVIEW_INTERVALS_DAYS.length - 1)]);
      const active = chain.filter((s) => s.phase !== "done").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      return { sessionId: root.id, title: root.title, step, lastAt, dueAt, overdue: dueAt < now, activeReviewId: active?.id ?? null };
    })
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}
