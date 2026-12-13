// Tóm tắt một buổi học cho danh sách (API trả về, web hiển thị). Không phụ thuộc server/.
import type { Session } from "./schemas";

export type SessionSummary = Pick<Session, "id" | "kind" | "title" | "phase" | "goalType" | "createdAt" | "updatedAt" | "completedAt" | "reviewOf"> & {
  /** Tính từ lượt AI và việc đang chờ người học, không lưu riêng trong file buổi. */
  status: "running" | "error" | "waiting" | "idle";
  /** Số bước trong lộ trình và số bước đã học xong (0 khi chưa có lộ trình). */
  nodes: number;
  done: number;
  /** Thời điểm người học trả lời, để vẽ nhịp học trên trang chủ. */
  activity: string[];
  /** Số câu đã chấm và số câu đúng. */
  graded: number;
  correct: number;
  /** Chỗ còn hổng và bước tiếp theo từ phần tổng kết gần nhất. */
  gaps: string[];
  nextSteps: string[];
  /** Môn học của buổi; điền ở tầng API từ subjects.json. */
  subjectId: string | null;
};
