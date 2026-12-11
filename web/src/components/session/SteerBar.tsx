import { CornerDownLeft, Loader2 } from "lucide-react";
import { useState } from "react";
import type { Session } from "../../../../shared/schemas";
import { api } from "@/api";
import { useStoredState } from "@/lib/stored";
import { MicButton } from "./Voice";

/**
 * Ô "Hỏi, trả lời hoặc lái bài học…" ở cuối buổi học (như video): gõ tự do bất cứ lúc nào. Lúc đang dạy hay đã xong thì gia
 * sư trả lời ngay; lúc đang dò hay lập lộ trình thì tin nhắn được ghi lại cho lượt sau. AI đang chạy thì chờ gửi sau.
 */
export function SteerBar({ s }: { s: Session }) {
  const [text, setText, clearText] = useStoredState(`lh.draft.msg.${s.id}`, "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = s.turn.status === "running";
  const send = async () => {
    const t = text.trim();
    if (!t || busy || running) return;
    setBusy(true);
    setError(null);
    try {
      await api.message(s.id, t);
      clearText();
    } catch (e) {
      // Gửi lỗi (mất mạng, AI vừa bắt đầu lượt mới…) thì giữ nguyên chữ để gửi lại.
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const later = s.phase === "probe" || s.phase === "plan" || s.phase === "report";
  return (
    <div className="sticky bottom-0 z-10 bg-[linear-gradient(transparent,var(--color-void)_35%)] pt-6 pb-4">
      <div className="flex items-end gap-2 rounded-lg border border-line-strong bg-surface/95 p-2 pl-3 backdrop-blur-md">
        <textarea
          aria-label="Hỏi, trả lời hoặc lái bài học"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={Math.min(6, Math.max(1, text.split("\n").length))}
          maxLength={4000}
          placeholder={running ? "AI đang làm, gửi lại khi xong lượt này…" : "Hỏi, trả lời hoặc lái bài học…"}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          className="max-h-40 min-h-7 flex-1 resize-none bg-transparent py-1 text-[13.5px] text-bright placeholder:text-faint focus:outline-none focus-visible:outline-none"
        />
        <MicButton onText={(t) => setText((old) => (old.trim() ? `${old.trimEnd()} ${t}` : t))} disabled={running} />
        <button type="button" aria-label="Gửi tin nhắn" disabled={busy || running || !text.trim()} onClick={() => void send()}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line-strong text-muted transition-colors hover:border-white/30 hover:text-bright disabled:cursor-default disabled:opacity-40">
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <CornerDownLeft className="size-3.5" />}
        </button>
      </div>
      <p className="mt-1 px-1 font-mono text-[10px] text-faint">
        {error ? <span className="text-bad">{error}</span> : later ? "Tin nhắn được ghi lại; AI đọc ở lượt kế tiếp." : "↵ gửi · ⇧↵ xuống dòng"}
      </p>
    </div>
  );
}
