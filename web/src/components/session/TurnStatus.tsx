import { RotateCcw, Square, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TurnState } from "../../../../shared/schemas";
import { AnimatedShinyText } from "../magicui/animated-shiny-text";
import { Button } from "../ui/button";

const DOING: Record<string, string> = {
  ask_or_done: "AI đang soạn câu hỏi", done: "AI đang tổng hợp", plan: "AI đang vẽ lộ trình", predict: "AI đang chuẩn bị câu đoán",
  explain: "AI đang soạn bài giảng", explain_or_advance: "AI đang xem câu trả lời của bạn", explain_back: "AI đang chuẩn bị phần tổng kết", finish: "AI đang nhận xét phần tổng kết", extract: "AI đang ghi buổi học vào đồ thị tri thức", read: "AI đang đọc ảnh",
  exercise: "AI đang ra bài luyện", coach: "AI đang xem bài làm của bạn", practice_finish: "AI đang tổng kết buổi luyện", reply: "AI đang trả lời tin nhắn của bạn",
};

/** Trạng thái lượt AI: dòng chữ mono có vệt sáng chạy qua, đồng hồ và nút Dừng; lỗi thì có nút Thử lại. */
export function TurnStatus({ turn, onAbort, onRetry, busy }: { turn: TurnState; onAbort: () => Promise<unknown>; onRetry: () => void; busy: boolean }) {
  const [now, setNow] = useState(Date.now());
  // Đã bấm Dừng cho lượt này: khóa nút, tránh bấm nhiều lần trong lúc chờ lượt dừng hẳn. Gọi dừng lỗi thì mở lại nút.
  const [stopping, setStopping] = useState<string | null>(null);
  const [stopError, setStopError] = useState<string | null>(null);
  // Lượt khác bắt đầu: bỏ trạng thái dừng và lỗi dừng của lượt trước; phản hồi muộn của lượt trước thì bỏ qua.
  const current = useRef(turn.startedAt);
  useEffect(() => {
    current.current = turn.startedAt;
    setStopError(null);
  }, [turn.startedAt]);
  useEffect(() => {
    if (turn.status !== "running") return;
    // Lượt mới bắt đầu: tính giờ lại ngay, không đợi tới nhịp 1 giây kế tiếp.
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [turn.status, turn.startedAt]);

  if (turn.status === "error") {
    return (
      <div role="alert" className="flex items-center gap-3 rounded-md border border-bad/40 bg-bad/10 px-4 py-3">
        <TriangleAlert className="size-4 shrink-0 text-bad" />
        <p className="flex-1 text-[13px]">{turn.error}</p>
        <Button variant="primary" size="sm" onClick={onRetry} disabled={busy}><RotateCcw />Thử lại</Button>
      </div>
    );
  }
  const secs = turn.startedAt ? Math.max(0, Math.floor((now - Date.parse(turn.startedAt)) / 1000)) : 0;
  return (
    <div className="flex items-center gap-3 rounded-md border border-line bg-surface/60 px-4 py-3">
      <span className="label-caption shrink-0">AI</span>
      {/* Trình đọc màn hình đọc khi việc AI đang làm đổi; đồng hồ nằm ngoài vùng này để không bị đọc lại mỗi giây. */}
      <span role="status" className="flex-1"><AnimatedShinyText className="font-mono text-[12px]">{DOING[turn.expect ?? ""] ?? "AI đang suy nghĩ"}…</AnimatedShinyText></span>
      <span className="tabular text-[11px] text-faint">{String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}</span>
      {stopError && <span role="alert" className="text-[11px] text-bad">{stopError}</span>}
      <button type="button" disabled={stopping === turn.startedAt}
        onClick={() => {
          setStopping(turn.startedAt);
          setStopError(null);
          const turnAt = turn.startedAt;
          onAbort().catch((e: Error) => {
            if (current.current !== turnAt) return;
            setStopping(null);
            setStopError(`Chưa dừng được: ${e.message}`);
          });
        }}
        className="flex h-6 cursor-pointer items-center gap-1 rounded-md border border-bad/40 px-2 font-mono text-[11px] text-bad transition-colors hover:bg-bad/10 disabled:cursor-default disabled:opacity-50 [&_svg]:size-3">
        <Square />{stopping === turn.startedAt ? "Đang dừng…" : "Dừng"}
      </button>
    </div>
  );
}
