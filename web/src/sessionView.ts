// Hàm thuần cho màn buổi học: số token rút gọn kiểu "9.1k", màu thanh độ tự tin, và vai chính mà lựa chọn model
// trong buổi áp vào.
import type { Effort, RoleName, Session, SessionModel, UsageEntry } from "../../shared/schemas";

/** 950 → "950", 9100 → "9.1k", 1100000 → "1.1M". */
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** Tổng token đã dùng trong buổi (đầu vào + đầu ra của mọi lượt). */
export const totalTokens = (usage: UsageEntry[]): number => usage.reduce((s, u) => s + u.input + u.output, 0);

/** Màu thanh độ tự tin: chưa chọn thì mờ; dưới 40% hổ phách, 40–69% xanh thép, từ 70% xanh lá. */
export function confidenceColor(v: number | null): string {
  if (v === null) return "var(--color-faint)";
  if (v < 40) return "var(--color-star)";
  if (v < 70) return "var(--color-nebula)";
  return "var(--color-good)";
}

/** Vai mà model riêng của buổi áp vào ở giai đoạn này; phỏng vấn hồ sơ không có. */
export function mainRole(s: Pick<Session, "kind" | "phase">): RoleName | null {
  if (s.kind === "practice") return "coach";
  if (s.kind === "profile") return null;
  if (s.phase === "probe" || s.phase === "report") return "prober";
  if (s.phase === "plan") return "planner";
  return "teacher";
}

/**
 * Lựa chọn model riêng của buổi sau khi đổi một pill: chỉ trường được chọn đổi, trường kia giữ nguyên (null = theo Cài đặt
 * của từng vai, để đổi mức suy nghĩ không kéo cả ba vai chính về cùng một model). Cả hai null thì bỏ lựa chọn riêng.
 */
export function nextModelChoice(value: SessionModel | null, change: { model?: string | null; effort?: Effort | null }): SessionModel | null {
  const next: SessionModel = {
    model: change.model !== undefined ? change.model : value?.model ?? null,
    effort: change.effort !== undefined ? change.effort : value?.effort ?? null,
  };
  return next.model === null && next.effort === null ? null : next;
}

/** Dòng gợi ý dưới ô lái bài học: Enter sẽ làm gì lúc này. */
export function steerHint(s: { running: boolean; queued: boolean; failed: boolean; later: boolean; error: string | null }): string {
  if (s.error) return s.error;
  if (s.running) return s.queued ? "Sẽ gửi khi AI xong lượt này." : "AI đang làm; ↵ để gửi ngay khi xong lượt này.";
  if (s.failed) return "Lượt AI đang lỗi: tin nhắn được ghi lại, AI đọc khi bạn bấm Thử lại.";
  if (s.later) return "Tin nhắn được ghi lại; AI đọc ở lượt kế tiếp.";
  return "↵ gửi · ⇧↵ xuống dòng";
}

/**
 * Người học đã thử bài luyện này chưa (gửi suy nghĩ, xin gợi ý hay xem lời giải sau khi bài hiện ra). Chưa thử thì chưa
 * hiện bài luyện mệnh đề nào: biết trước kiến thức cần dùng là đã được gợi ý mất một nửa.
 */
export function exerciseTried(events: Session["events"], exerciseId: string): boolean {
  const i = events.findIndex((e) => e.id === exerciseId);
  if (i < 0) return false;
  for (const e of events.slice(i + 1)) {
    if (e.type === "exercise") return false;
    if (e.type === "attempt") return true;
  }
  return false;
}
