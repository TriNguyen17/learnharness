import type { Session } from "./schemas";

/** Khoảng cách ôn (ngày) theo mốc; mốc cuối lặp lại mãi. */
export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 16, 35];
/** Tỉ lệ đúng tối thiểu (%) để lên mốc kế tiếp. */
export const REVIEW_PASS = 70;

export type ReviewItem = {
  sessionId: string;
  title: string;
  /** Mốc khoảng cách hiện tại, chỉ số trong REVIEW_INTERVALS_DAYS (không vượt mốc cuối). */
  step: number;
  /** Số buổi ôn đã xong của chuỗi này. */
  reviewsDone: number;
  lastAt: string;
  dueAt: string;
  overdue: boolean;
  /** Buổi ôn đang làm dở của chuỗi này, nếu có. */
  activeReviewId: string | null;
};

/**
 * % đúng (làm tròn) của buổi ôn; null nếu không có câu nào được chấm. Câu đoán trước (predict) là kiểm tra trước khi học, sai là
 * bình thường: không bao giờ tính.
 * Buổi ôn mới (gradeByProbe): chỉ tính câu dò, lần tự nhớ lại trước khi được giảng lại. Câu kiểm tra đến ngay sau bài giảng lại
 * nên dễ đúng; chỉ dùng chúng khi không có câu dò nào được chấm. Buổi ôn cũ: câu dò và câu kiểm tra tính chung, như lúc chấm.
 */
export function reviewAccuracy(s: Session): number | null {
  const role = new Map<string, string>();
  for (const e of s.events) if (e.type === "question") role.set(e.question.id, e.role);
  const score = (roles: string[]) => {
    let n = 0, right = 0;
    for (const e of s.events) {
      if (e.type !== "answer" || e.correct === null || !roles.includes(role.get(e.answer.questionId) ?? "")) continue;
      n++;
      if (e.correct) right++;
    }
    return n ? Math.round((right / n) * 100) : null;
  };
  return s.gradeByProbe ? score(["probe"]) ?? score(["check"]) : score(["probe", "check"]);
}

const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86_400_000).toISOString();

/** Một mục cho mỗi buổi học gốc đã xong, sắp theo ngày đến hạn tăng dần. */
export function reviewSchedule(sessions: Session[], now: string): ReviewItem[] {
  // Buổi "Kiểm tra mức độ" chưa dạy bước nào thì chưa có gì để ôn.
  const roots = sessions.filter((s) => s.kind === "learn" && s.phase === "done" && s.reviewOf === null && !(s.goalType === "check" && s.completedNodeIds.length === 0));
  const doneAt = (s: Session) => s.completedAt ?? s.updatedAt;
  return roots
    .map((root) => {
      const chain = sessions.filter((s) => s.reviewOf === root.id);
      const reviews = chain.filter((s) => s.phase === "done").sort((a, b) => doneAt(a).localeCompare(doneAt(b)));
      const last = REVIEW_INTERVALS_DAYS.length - 1;
      let step = 0;
      let lastAt = doneAt(root);
      for (const r of reviews) {
        const acc = reviewAccuracy(r);
        // Ôn chưa đạt thì lùi 2 nấc chứ không về 1 ngày: một lần quên không xóa hết công đã ôn trước đó.
        // Nấc dừng ở mốc cuối: ôn đạt thêm không cộng dồn, nên một lần ôn trượt luôn rút ngắn khoảng cách.
        if (acc !== null) step = acc >= REVIEW_PASS ? Math.min(last, step + 1) : Math.max(0, step - 2);
        lastAt = doneAt(r);
      }
      const dueAt = addDays(lastAt, REVIEW_INTERVALS_DAYS[step]);
      const active = chain.filter((s) => s.phase !== "done").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      return { sessionId: root.id, title: root.title, step, reviewsDone: reviews.length, lastAt, dueAt, overdue: dueAt < now, activeReviewId: active?.id ?? null };
    })
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}
