import type { Assessment, GoalType, Phase, ProfileDimension } from "../../shared/schemas";
import type { SessionSummary } from "../../shared/summary";
import type { Status } from "../../server/status";

export const PHASE: Record<Phase, string> = {
  interview: "Khám phá bạn", probe: "Đo hiểu biết", report: "Kết quả kiểm tra", plan: "Lộ trình", teach: "Đang dạy", wrapup: "Tổng kết", practice: "Đang luyện", done: "Hoàn thành",
};

export const GOAL_TYPE: Record<GoalType, { label: string; hint: string }> = {
  deep: { label: "Hiểu sâu", hint: "Hiểu tận gốc, tự giải thích lại được" },
  task: { label: "Đủ để làm việc", hint: "Học vừa đủ để làm được một việc cụ thể" },
  review: { label: "Ôn lại", hint: "Đã học rồi, cần củng cố chỗ quên" },
  check: { label: "Kiểm tra mức độ", hint: "Học dở rồi, muốn biết mình đang ở đâu" },
};

export const LEVEL: Record<Assessment["level"], string> = { beginner: "Mới bắt đầu", basic: "Nắm cơ bản", solid: "Khá vững", advanced: "Thành thạo" };

export const TOPIC_STATUS: Record<Assessment["topics"][number]["status"], string> = {
  solid: "Vững", shaky: "Lung lay", misconception: "Hiểu sai", unknown: "Chưa biết",
};

export const DIMENSION: Record<ProfileDimension, string> = {
  goals: "Mục tiêu và ý nghĩa", background: "Nền tảng", approach: "Cách tiếp cận cái mới", difficulty: "Khi gặp khó",
  metacognition: "Tự đánh giá", pace: "Nhịp độ và lịch học", representation: "Cách trình bày ưa thích",
  personality: "Tính cách khi học", tone: "Giọng dạy mong muốn", ai_habits: "Thói quen dùng AI",
};

export const CONFIDENCE = { low: "thấp", medium: "vừa", high: "cao" } as const;

export const ROLE: Record<string, { label: string; hint: string }> = {
  profiler: { label: "Phỏng vấn hồ sơ", hint: "Hỏi để hiểu cách bạn học" },
  prober: { label: "Đo hiểu biết", hint: "Dò xem bạn đã biết gì" },
  planner: { label: "Lập lộ trình", hint: "Chia chủ đề thành các bước" },
  teacher: { label: "Giảng dạy", hint: "Dạy từng bước, kiểm tra ngay" },
  reader: { label: "Đọc ảnh", hint: "Chép lại ảnh và PDF scan bạn thả vào" },
  extractor: { label: "Ghi đồ thị", hint: "Rút mệnh đề sau mỗi buổi để nối vào đồ thị" },
  coach: { label: "Huấn luyện", hint: "Ra bài luyện tập, gợi ý tối thiểu" },
  carder: { label: "Góp ý thẻ ôn", hint: "Nhận xét thẻ bạn tự viết khi được nhờ" },
  reviewer: { label: "Soát bài giảng", hint: "Soát bài giảng, câu dò, câu đoán và lời giải. Nên khác model của các vai viết ra chúng để bắt lỗi tốt hơn" },
  researcher: { label: "Tìm nguồn", hint: "Tìm trên web khi bạn bấm, rồi app kiểm link" },
  adapter: { label: "Thử nghiệm cách học", hint: "Đọc hành vi học thật, đề xuất chỉnh cách dạy" },
  illustrator: { label: "Vẽ minh họa", hint: "Sơ đồ SVG hoặc demo tương tác khi bạn bấm Minh họa" },
  curriculum: { label: "Lộ trình dài hạn", hint: "Chia mục tiêu lớn của môn thành chuỗi buổi học" },
};

export function relTime(iso: string, now = Date.now()): string {
  const d = (now - Date.parse(iso)) / 1000;
  if (d < 60) return "vừa xong";
  if (d < 3600) return `${Math.floor(d / 60)} phút trước`;
  if (d < 86400) return `${Math.floor(d / 3600)} giờ trước`;
  if (d < 86400 * 7) return `${Math.floor(d / 86400)} ngày trước`;
  return new Date(iso).toLocaleDateString("vi-VN");
}

/** Theo ngày lịch (giờ máy): hạn hôm qua 23:00 thì sáng nay là "quá hạn từ hôm qua", không phải "hôm nay". */
export function dueLabel(iso: string, now = Date.now()): string {
  const day = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const days = Math.round((day(Date.parse(iso)) - day(now)) / 86_400_000);
  if (days < -1) return `quá hạn ${-days} ngày`;
  if (days === -1) return "quá hạn từ hôm qua";
  if (days === 0) return "hôm nay";
  if (days === 1) return "ngày mai";
  return `sau ${days} ngày`;
}

/** Dòng trạng thái của một buổi trong thanh bên: đang chờ ai, và đã bao lâu. */
/**
 * Dòng trạng thái của một buổi ở thanh bên: việc đang chờ, tiến độ bước, buổi ôn thứ mấy, xong khi nào, để phân biệt các
 * buổi trùng tên. reviewNo: buổi ôn này là lần ôn thứ mấy của buổi gốc.
 */
export function sessionStatusLine(
  s: Pick<SessionSummary, "status" | "phase" | "updatedAt"> & Partial<Pick<SessionSummary, "kind" | "reviewOf" | "nodes" | "done" | "completedAt">>,
  now = Date.now(), reviewNo?: number,
): string {
  // Bước đang học chỉ có nghĩa lúc đang dạy: lúc duyệt lộ trình chưa học bước nào, lúc tổng kết đã học hết.
  const step = s.nodes && s.phase === "teach" ? ` · Bước ${Math.min((s.done ?? 0) + 1, s.nodes)}/${s.nodes}` : "";
  if (s.status === "running") return `AI đang làm…${step}`;
  if (s.status === "error") return "Lượt AI bị lỗi";
  // Buổi đã xong tính từ lúc hoàn thành: đổi tên hay thêm hình minh họa sau đó không làm nó thành "vừa xong".
  const when = relTime(s.phase === "done" ? s.completedAt ?? s.updatedAt : s.updatedAt, now);
  const kind = s.reviewOf ? `Ôn lần ${reviewNo ?? 1} · ` : s.kind === "practice" ? "Luyện tập · " : "";
  if (s.phase === "done") return `${kind}Đã xong · ${when}`;
  if (s.status === "waiting") return `${kind}${s.phase === "plan" ? "Chờ bạn duyệt lộ trình" : "Chờ bạn trả lời"}${step} · ${when}`;
  if (kind) return `${kind}${when}`;
  return `${step ? "Đang học" : PHASE[s.phase]}${step} · ${when}`;
}

/** Dòng trạng thái server ở cuối thanh bên. Demo chỉ hứa "dữ liệu riêng" khi đúng là đang dùng thư mục riêng của demo. */
export function serverStatusLine(status: Status | null): string {
  if (status === null) return "Đang kiểm tra…";
  if (status.demo) return status.demoDataSeparate ? "DEMO · dữ liệu riêng" : "DEMO · dùng LH_DATA_DIR";
  return status.claude.ok ? "Claude sẵn sàng" : "Claude chưa sẵn sàng";
}
