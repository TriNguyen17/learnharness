import { graphWindow } from "../shared/plan";
import type { Session } from "../shared/schemas";

/**
 * Mã của một lần ghi buổi học vào đồ thị: theo phần buổi được ghi (sự kiện nội dung đầu và cuối trong cửa sổ), không theo
 * kết quả AI, để thử lại (AI trả lời khác) vẫn nhận ra phần đó đã ghi rồi.
 */
export function extractOp(s: Session): string {
  const w = graphWindow(s);
  const content = s.events.slice(w.start, w.end).filter((e) => e.type === "explanation" || e.type === "answer" || e.type === "finish");
  return `extract:${s.id}:${content[0]?.id ?? "-"}:${content.at(-1)?.id ?? "-"}`;
}

/**
 * Đồ thị đã nhận một phần đầu của cửa sổ ghi lần này (lần ghi trước xong nhưng lưu buổi lỗi), và sau phần đó người học đã
 * học thêm: dời mốc đã ghi của buổi tới cuối phần đồ thị đã nhận, để lần ghi này chỉ gồm phần mới (mã thao tác của cửa sổ
 * dài hơn là mã khác, nên không nhận ra được phần đã ghi nữa). Cửa sổ không có gì sau phần đã ghi thì giữ nguyên: thử lại
 * đúng lần ghi đó đã được mã thao tác chặn.
 */
export function skipApplied(s: Session, ops: string[]): Session {
  const w = graphWindow(s);
  const isContent = (e: Session["events"][number]) => e.type === "explanation" || e.type === "answer" || e.type === "finish";
  let last = -1;
  for (const op of ops) {
    const [kind, sid, , end] = op.split(":");
    if (kind !== "extract" || sid !== s.id) continue;
    const i = s.events.findIndex((e) => e.id === end);
    if (i >= w.start && i < w.end && i > last) last = i;
  }
  if (last < 0 || !s.events.slice(last + 1, w.end).some(isContent)) return s;
  return { ...s, graphedThrough: s.events[last].id };
}
