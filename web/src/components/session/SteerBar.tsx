import { CornerDownLeft, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Session } from "../../../../shared/schemas";
import { returnStep } from "../../../../shared/plan";
import { api } from "@/api";
import { cn } from "@/lib/cn";
import { useStoredState } from "@/lib/stored";
import { steerHint } from "@/sessionView";
import { MicButton } from "./Voice";

/** Phần còn lại trong ô sau khi gửi xong tin `sent`: bỏ đúng phần đã gửi, giữ chữ thêm vào trong lúc gửi (đọc bằng micro). */
export function afterSend(current: string, sent: string): string {
  // So theo tin đã bỏ khoảng trắng cuối: micro nối chữ sau khi bỏ khoảng trắng cuối của ô.
  const s = sent.trimEnd();
  return current.startsWith(s) ? current.slice(s.length).trimStart() : current;
}

/**
 * Ô "Hỏi, trả lời hoặc lái bài học…" ở cuối buổi học (như video): gõ tự do bất cứ lúc nào. Lúc đang dạy hay đã xong thì gia
 * sư trả lời ngay; lúc đang dò hay lập lộ trình thì tin nhắn được ghi lại cho lượt sau. AI đang chạy thì chờ gửi sau.
 */
export function SteerBar({ s }: { s: Session }) {
  const [text, setText, clearText] = useStoredState(`lh.draft.msg.${s.id}`, "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = s.turn.status === "running";
  // Enter lúc AI đang chạy: giữ chữ và tự gửi ngay khi lượt xong (server từ chối tin nhắn giữa lượt).
  const [queued, setQueued] = useState(false);
  // Mọi thay đổi bản nháp (gõ phím hay đọc bằng micro) đều hủy lượt gửi đang chờ: Enter lại mới gửi bản mới.
  const edit = (next: (old: string) => string) => { setText(next); setError(null); setQueued(false); };
  // Còn hiển thị không: rời trang trong lúc gửi thì xóa hẳn bản nháp đã lưu, kẻo lần sau mở lại thấy tin đã gửi.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const send = async () => {
    const raw = text;
    const t = raw.trim();
    if (!t || busy) return;
    if (running) return setQueued(true);
    setBusy(true);
    setError(null);
    try {
      await api.message(s.id, t);
      // Chỉ bỏ đúng tin vừa gửi, tính trên nội dung mới nhất của ô (micro có thể vừa nối thêm chữ mà ô chưa vẽ lại).
      if (mounted.current) setText((cur) => afterSend(cur, raw));
      else clearText();
    } catch (e) {
      // Gửi lỗi (mất mạng, AI vừa bắt đầu lượt mới…) thì giữ nguyên chữ để gửi lại.
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // Lượt xong: bỏ cờ chờ trước rồi mới gửi, để ô đã bị xóa trắng trong lúc chờ không giữ vòng quay mãi.
  useEffect(() => {
    if (!queued || running) return;
    setQueued(false);
    void send();
    // send đổi mỗi lần render; chỉ cần chạy khi cờ chờ hay trạng thái lượt đổi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queued, running]);
  // Câu hỏi gia sư đã hẹn trả lời sau: nhắc ngay dưới ô nhập để người học biết chưa bị quên.
  const parked = s.openQuestions.filter((q) => q.status === "parked").map((q) => (returnStep(s, q) ? `${q.text} (→ ${returnStep(s, q)})` : q.text));
  const later = s.phase === "probe" || s.phase === "plan" || s.phase === "report";
  return (
    <div className="sticky bottom-0 z-10 bg-[linear-gradient(transparent,var(--color-void)_35%)] pt-6 pb-4">
      {/* Ô nhập tắt viền focus riêng: khung bao sáng lên thay. */}
      <div className="flex items-end gap-2 rounded-lg border border-line-strong bg-surface/95 p-2 pl-3 backdrop-blur-md transition-colors focus-within:border-star/70 focus-within:ring-1 focus-within:ring-star/40">
        <textarea
          aria-label="Hỏi, trả lời hoặc lái bài học"
          value={text}
          // Sửa tin sau khi đã bấm Enter (đang chờ AI xong lượt): hủy lượt gửi chờ, để không tự gửi bản đã sửa. Bấm Enter lại để gửi.
          onChange={(e) => { const v = e.target.value; edit(() => v); }}
          // Đang gửi: không cho gõ thêm, kẻo phần gõ thêm bị xóa cùng tin vừa gửi.
          readOnly={busy}
          rows={Math.min(6, Math.max(1, text.split("\n").length))}
          maxLength={4000}
          placeholder="Hỏi, trả lời hoặc lái bài học…"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          className="max-h-40 min-h-7 flex-1 resize-none bg-transparent py-1 text-[13.5px] text-bright placeholder:text-faint focus:outline-none focus-visible:outline-none"
        />
        <MicButton onText={(t) => edit((old) => (old.trim() ? `${old.trimEnd()} ${t}` : t))} />
        <button type="button" aria-label="Gửi tin nhắn" disabled={busy || queued || !text.trim()} onClick={() => void send()}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line-strong text-muted transition-colors hover:border-white/30 hover:text-bright disabled:cursor-default disabled:opacity-40">
          {busy || queued ? <Loader2 className="size-3.5 animate-spin" /> : <CornerDownLeft className="size-3.5" />}
        </button>
      </div>
      <p className={cn("mt-1 px-1 font-mono text-[10px]", error ? "text-bad" : queued || running ? "text-star" : "text-faint")}>
        {steerHint({ running, queued, failed: s.turn.status === "error", later, error })}
      </p>
      {parked.length > 0 && (
        <p className="mt-0.5 truncate px-1 text-[12px] text-muted" title={parked.map((q) => `• ${q}`).join("\n")}>
          Để sau ({parked.length}): {parked.join(" · ")}
        </p>
      )}
    </div>
  );
}
