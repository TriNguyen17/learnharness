// Hàm thuần cho màn buổi học: số token rút gọn kiểu "9.1k", màu thanh độ tự tin, và vai chính mà lựa chọn model
// trong buổi áp vào.
import type { RoleName, Session, UsageEntry } from "../../shared/schemas";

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
