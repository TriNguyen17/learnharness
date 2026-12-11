// Thanh nhập nổi ở màn chính: chữ trong ô cộng chế độ (Học | Luyện) và các mệnh đề đang chọn trên đồ thị quyết định
// việc cần làm. Hàm thuần để test được.

/** Số mệnh đề tối đa cho một buổi luyện (giới hạn của API). */
export const MAX_PICK = 10;

export type PromptAction =
  | { kind: "learn"; goal: string }
  | { kind: "practice_picked"; claimIds: string[]; focus: string | null }
  | { kind: "practice_own"; ownProblem: string }
  | { kind: "practice_weak" }
  | { kind: "empty" };

/**
 * Học: chữ là mục tiêu (rỗng thì không làm gì). Luyện: có mệnh đề đang chọn thì chữ là trọng tâm (không bắt buộc);
 * không chọn gì mà có chữ thì đó là đề bài của người học; ô trống thì luyện các mệnh đề yếu.
 */
export function promptAction(mode: "learn" | "practice", text: string, picked: string[]): PromptAction {
  const t = text.trim();
  if (mode === "learn") return t ? { kind: "learn", goal: t } : { kind: "empty" };
  if (picked.length) return { kind: "practice_picked", claimIds: picked.slice(0, MAX_PICK), focus: t || null };
  return t ? { kind: "practice_own", ownProblem: t } : { kind: "practice_weak" };
}
