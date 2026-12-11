import { RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { TurnState } from "../../../../shared/schemas";
import { AnimatedShinyText } from "../magicui/animated-shiny-text";
import { Button } from "../ui/button";

const DOING: Record<string, string> = {
  ask_or_done: "AI đang soạn câu hỏi", done: "AI đang tổng hợp", plan: "AI đang vẽ lộ trình", predict: "AI đang chuẩn bị câu đoán",
  explain: "AI đang soạn bài giảng", explain_or_advance: "AI đang xem câu trả lời của bạn", explain_back: "AI đang chuẩn bị phần tổng kết", finish: "AI đang nhận xét phần tổng kết", extract: "AI đang ghi buổi học vào đồ thị tri thức", read: "AI đang đọc ảnh",
  exercise: "AI đang ra bài luyện", coach: "AI đang xem bài làm của bạn", practice_finish: "AI đang tổng kết buổi luyện", reply: "AI đang trả lời tin nhắn của bạn",
};

/** Trạng thái lượt AI: dòng chữ mono có vệt sáng chạy qua kèm đồng hồ (nút Dừng nằm ở chân thẻ); lỗi thì có nút Thử lại. */
export function TurnStatus({ turn, onRetry, busy }: { turn: TurnState; onRetry: () => void; busy: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (turn.status !== "running") return;
    // Lượt mới bắt đầu: tính giờ lại ngay, không đợi tới nhịp 1 giây kế tiếp.
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [turn.status, turn.startedAt]);

  if (turn.status === "error") {
    return (
      <div className="flex items-center gap-3 rounded-md border border-bad/40 bg-bad/10 px-4 py-3">
        <TriangleAlert className="size-4 shrink-0 text-bad" />
        <p className="flex-1 text-[13px]">{turn.error}</p>
        <Button variant="primary" size="sm" onClick={onRetry} disabled={busy}><RotateCcw />Thử lại</Button>
      </div>
    );
  }
  const secs = turn.startedAt ? Math.max(0, Math.floor((now - Date.parse(turn.startedAt)) / 1000)) : 0;
  return (
    <div className="flex items-center gap-3 rounded-md border border-line bg-surface/60 px-4 py-3">
      <span className="label-mono shrink-0">AI</span>
      <AnimatedShinyText className="flex-1 font-mono text-[12px]">{DOING[turn.expect ?? ""] ?? "AI đang suy nghĩ"}…</AnimatedShinyText>
      <span className="tabular text-[11px] text-faint">{String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}</span>
    </div>
  );
}
