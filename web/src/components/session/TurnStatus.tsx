import { Loader2, RotateCcw, Square, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { TurnState } from "../../../../shared/schemas";
import { Button } from "../ui/button";

const DOING: Record<string, string> = {
  ask_or_done: "AI đang soạn câu hỏi", done: "AI đang tổng hợp", plan: "AI đang vẽ lộ trình", predict: "AI đang chuẩn bị câu đoán",
  explain: "AI đang soạn bài giảng", explain_or_advance: "AI đang xem câu trả lời của bạn", explain_back: "AI đang chuẩn bị phần tổng kết", finish: "AI đang nhận xét phần tổng kết",
};

export function TurnStatus({ turn, onAbort, onRetry, busy }: { turn: TurnState; onAbort: () => void; onRetry: () => void; busy: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (turn.status !== "running") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [turn.status]);

  if (turn.status === "error") {
    return (
      <div className="flex items-center gap-4 rounded-2xl border border-bad/40 bg-bad/10 px-5 py-4">
        <TriangleAlert className="size-5 shrink-0 text-bad" />
        <p className="flex-1 text-sm">{turn.error}</p>
        <Button variant="primary" onClick={onRetry} disabled={busy}><RotateCcw />Thử lại</Button>
      </div>
    );
  }
  const secs = turn.startedAt ? Math.max(0, Math.floor((now - Date.parse(turn.startedAt)) / 1000)) : 0;
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-line bg-surface px-5 py-4">
      <Loader2 className="size-5 shrink-0 animate-spin text-star" />
      <p className="flex-1 text-sm">{DOING[turn.expect ?? ""] ?? "AI đang suy nghĩ"}… <span className="tabular-nums text-muted">{secs}s</span></p>
      <Button variant="ghost" size="sm" onClick={onAbort}><Square />Dừng</Button>
    </div>
  );
}
