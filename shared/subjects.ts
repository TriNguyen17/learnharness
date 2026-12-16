import type { SessionSummary } from "../shared/summary";

/** 8 màu dịu, đủ khác nhau trên nền đen; môn mới lấy màu tiếp theo chưa dùng. */
export const SUBJECT_COLORS = ["#d2a85b", "#8b9be8", "#5bbf9a", "#d8897a", "#b08fd8", "#6fb3c9", "#c9b46f", "#a3b07a"] as const;

/** Chữ thường, bỏ dấu tiếng Việt (kể cả đ), để tìm kiếm không cần gõ dấu. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().trim();
}

export type SubjectStats = {
  sessions: number;
  nodes: number;
  done: number;
  /** Tỉ lệ câu đúng trong các câu đã chấm, null nếu chưa có câu nào. */
  accuracy: number | null;
  due: number;
  lastAt: string | null;
  /** Buổi chưa xong được mở gần nhất, để "Học tiếp". */
  continueId: string | null;
  gaps: string[];
  nextSteps: string[];
};

const uniq = (xs: string[], n: number) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].slice(0, n);

/** subjectId null nghĩa là các buổi chưa xếp môn. */
export function subjectStats(subjectId: string | null, list: SessionSummary[], reviews: { sessionId: string; dueAt: string }[], now = Date.now()): SubjectStats {
  const mine = list.filter((s) => s.kind === "learn" && s.subjectId === subjectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const ids = new Set(mine.map((s) => s.id));
  const graded = mine.reduce((n, s) => n + s.graded, 0);
  const finished = mine.filter((s) => s.phase === "done");
  return {
    sessions: mine.length,
    nodes: mine.reduce((n, s) => n + s.nodes, 0),
    done: mine.reduce((n, s) => n + s.done, 0),
    accuracy: graded ? Math.round((mine.reduce((n, s) => n + s.correct, 0) / graded) * 100) : null,
    due: reviews.filter((r) => ids.has(r.sessionId) && Date.parse(r.dueAt) <= now).length,
    lastAt: mine[0]?.updatedAt ?? null,
    continueId: mine.find((s) => s.phase !== "done")?.id ?? null,
    gaps: uniq(finished.flatMap((s) => s.gaps), 8),
    nextSteps: uniq(finished.flatMap((s) => s.nextSteps), 6),
  };
}
