import { Loader2, RotateCcw, Square, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { TurnState } from "../../../../shared/schemas";
import { Button } from "../ui/button";

const DOING: Record<string, string> = {
  ask_or_done: "AI đang soạn câu hỏi", done: "AI đang tổng hợp", plan: "AI đang vẽ lộ trình", predict: "AI đang chuẩn bị câu đoán",
  explain: "AI đang soạn bài giảng", explain_or_advance: "AI đang xem câu trả lời của bạn", explain_back: "AI đang chuẩn bị phần tổng kết", finish: "AI đang nhận xét phần tổng kết", extract: "AI đang ghi buổi học vào đồ thị tri thức", read: "AI đang đọc ảnh",
  exercise: "AI đang ra bài luyện", coach: "AI đang xem bài làm của bạn", practice_finish: "AI đang tổng kết buổi luyện",
};

export function TurnStatus({ turn, onAbort, onRetry, busy }: { turn: TurnState; onAbort: () => void; onRetry: () => void; busy: boolean }) {
  const [now, setNow] = useState(Date.now());
  // Đã bấm Dừng cho lượt này: khóa nút, tránh bấm nhiều lần trong lúc chờ lượt dừng hẳn.
  const [stopping, setStopping] = useState<string | null>(null);
  useEffect(() => {
    if (turn.status !== "running") return;
    // Lượt mới bắt đầu: tính giờ lại ngay, không đợi tới nhịp 1 giây kế tiếp.
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [turn.status, turn.startedAt]);

  if (turn.status === "error") {
    return (
      <div className="flex items-center gap-4 rounded-xl border border-bad/40 bg-bad/10 px-5 py-4">
        <TriangleAlert className="size-5 shrink-0 text-bad" />
        <p className="flex-1 text-sm">{turn.error}</p>
        <Button variant="primary" onClick={onRetry} disabled={busy}><RotateCcw />Thử lại</Button>
      </div>
    );
  }
  const secs = turn.startedAt ? Math.max(0, Math.floor((now - Date.parse(turn.startedAt)) / 1000)) : 0;
  return (
    <div className="relative flex items-center gap-4 overflow-hidden rounded-xl border border-line bg-surface px-5 py-4">
      <span aria-hidden className="absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,var(--color-star),transparent)] bg-[length:40%_100%] bg-no-repeat [animation:scan_1.8s_linear_infinite]" />
      <Loader2 className="size-4 shrink-0 animate-spin text-star" />
      <p className="flex-1 text-[13.5px]">{DOING[turn.expect ?? ""] ?? "AI đang suy nghĩ"}…</p>
      <span className="tabular text-xs text-muted">{String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}</span>
      <Button variant="ghost" size="sm" disabled={stopping === turn.startedAt} onClick={() => { setStopping(turn.startedAt); onAbort(); }}><Square />{stopping === turn.startedAt ? "Đang dừng…" : "Dừng"}</Button>
    </div>
  );
}
