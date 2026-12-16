import { CheckCircle2, Eye, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type DueCard } from "../api";
import { useStoredState } from "../lib/stored";
import { ErrorNote } from "../components/ErrorNote";
import { InlineMarkdown, Markdown } from "../components/Markdown";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/field";
import { libraryChanged } from "../library";
import { cn } from "../lib/cn";
import { loadState } from "../lib/loadState";
import { isControl, isTyping, overlayOpen } from "../lib/keys";
import { go } from "../router";

const RATINGS = [
  { r: 1, label: "Quên", key: "1", tone: "border-bad/40 text-bad hover:bg-bad/10" },
  { r: 2, label: "Khó", key: "2", tone: "border-line-strong text-text hover:bg-raised" },
  { r: 3, label: "Được", key: "3", tone: "border-good/40 text-good hover:bg-good/10" },
  { r: 4, label: "Dễ", key: "4", tone: "border-nebula/40 text-nebula hover:bg-nebula-dim" },
] as const;

/** Khoảng thời gian tới lần ôn sau, viết ngắn. */
function span(iso: string): string {
  const m = Math.max(1, Math.round((Date.parse(iso) - Date.now()) / 60_000));
  if (m < 60) return `${m} phút`;
  if (m < 1440) return `${Math.round(m / 60)} giờ`;
  const d = Math.round(m / 1440);
  return d < 30 ? `${d} ngày` : d < 365 ? `${Math.round(d / 30)} tháng` : `${(d / 365).toFixed(1)} năm`;
}

/** Ôn thẻ đến hạn: nhớ lại trước (có thể gõ ra), rồi lật thẻ và tự chấm. */
export function ReviewPage() {
  const [queue, setQueue] = useState<DueCard[] | null>(null);
  const [shown, setShown] = useState(false);

  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const loadQueue = () => { setError(null); api.dueCards().then(setQueue).catch((e) => setError((e as Error).message)); };
  useEffect(loadQueue, []);
  const card = queue?.[0];
  // Phần đang nhớ lại của thẻ này giữ qua lúc rời trang; chấm xong thì xóa.
  const [attempt, setAttempt] = useStoredState(`lh.draft.recall.${card?.id ?? ""}`, "");

  const rate = async (r: 1 | 2 | 3 | 4) => {
    if (!card || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.reviewCard(card.id, r, card.srs.reps, { front: card.front, back: card.back }).catch((e: Error & { status?: number }) => {
        // Thẻ đã được chấm (lần bấm trước tưởng lỗi, hay tab khác), đã bị sửa hay bị xóa ở tab khác: bỏ thẻ này khỏi hàng, sang
        // thẻ kế (thẻ bị sửa còn đến hạn thì hiện lại ở lần mở trang sau với nội dung mới).
        if (e.status === 409 || e.status === 404) return null;
        throw e;
      });
      if (!updated) {
        setShown(false);
        setAttempt("");
        setQueue((q) => (q ? q.slice(1) : q));
        libraryChanged();
        return;
      }
      setDone((n) => n + 1);
      setShown(false);
      setAttempt("");
      // Quên thì thẻ quay lại cuối hàng trong buổi này.
      setQueue((q) => (q ? (r === 1 ? [...q.slice(1), { ...q[0], srs: updated.srs, preview: updated.preview }] : q.slice(1)) : q));
      libraryChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Phím gõ vào ô nhập (kể cả ô tìm nhanh Ctrl+F/Ctrl+K), trong hộp thoại hay lúc thanh bên phủ lên trang không phải để lật hay chấm thẻ.
      const el = e.target as HTMLElement | null;
      if (isTyping(el)) return;
      if (e.ctrlKey || e.metaKey || e.altKey || overlayOpen() || document.querySelector("dialog[open]")) return;
      // Enter/Space trên nút hay link (Về danh sách thẻ…) là bấm nút đó, không lật thẻ.
      if (!shown && (e.key === " " || e.key === "Enter") && !isControl(el)) { e.preventDefault(); setShown(true); }
      // Đang gửi thì bỏ qua phím: bấm hai lần không chấm một thẻ hai lần.
      if (shown && !busy && ["1", "2", "3", "4"].includes(e.key)) void rate(Number(e.key) as 1 | 2 | 3 | 4);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return (
    <div className="mx-auto flex min-h-screen max-w-[760px] flex-col gap-5 px-10 py-10">
      <div className="flex items-center gap-3 text-[13px] text-muted">
        <span className="flex-1">Ôn thẻ</span>
        {queue && <span className="tabular">đã ôn {done}, còn {queue.length}</span>}
        <Button size="sm" variant="ghost" onClick={() => go("/cards")}>Về danh sách thẻ</Button>
      </div>
      <ErrorNote message={error} />
      {loadState(queue, error) === "error" ? <div><Button variant="ghost" onClick={loadQueue}>Thử lại</Button></div>
        : !queue ? <p className="flex items-center gap-2 text-muted"><Loader2 className="size-4 animate-spin" />Đang tải…</p> : !card ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-line bg-surface px-6 py-16 text-center">
          <CheckCircle2 className="size-9 text-good" />
          <p className="text-[16px] font-medium text-bright">{done ? `Xong ${done} thẻ. Hết thẻ đến hạn hôm nay.` : "Chưa có thẻ nào đến hạn."}</p>
          <p className="text-[13px] text-muted">FSRS sẽ hẹn lại từng thẻ đúng lúc bạn sắp quên.</p>
          <Button className="mt-2" onClick={() => go("/cards")}>Xem thẻ</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-7">
          <div className="flex items-center gap-2">{card.kind === "reinvent" && <Badge tone="nebula">phát minh lại</Badge>}</div>
          <div className="text-[19px] leading-relaxed text-bright"><Markdown className="prose-lesson">{card.front}</Markdown></div>
          {!shown ? (
            <>
              <Textarea rows={card.kind === "reinvent" ? 6 : 3} value={attempt} onChange={(e) => setAttempt(e.target.value)} placeholder="Thử nhớ lại hoặc tự suy ra trước khi lật thẻ (không bắt buộc)" />
              <Button variant="primary" size="lg" className="self-start" onClick={() => setShown(true)}><Eye />Lật thẻ <kbd className="ml-1 text-[11px] opacity-70">Space</kbd></Button>
            </>
          ) : (
            <>
              {attempt.trim() && <div className="rounded-lg bg-raised px-4 py-3 text-[13.5px] whitespace-pre-wrap text-muted"><span className="mb-1 block text-xs text-faint">Bạn đã viết</span>{attempt}</div>}
              <div className="border-t border-line pt-4 text-[15px] leading-relaxed"><Markdown className="prose-lesson">{card.back}</Markdown></div>
              {card.kind === "reinvent" && card.premises.length > 0 && (
                <div className="text-[13px] text-muted"><p className="mb-1 text-xs text-faint">Tiền đề trong đồ thị</p><ul className="list-disc pl-4">{card.premises.map((p) => <li key={p}><InlineMarkdown>{p}</InlineMarkdown></li>)}</ul></div>
              )}
              {card.claim && <p className="text-xs text-faint">Mệnh đề: <InlineMarkdown>{card.claim}</InlineMarkdown></p>}
              <div className="grid grid-cols-4 gap-2 pt-2">
                {RATINGS.map((x) => (
                  <button key={x.r} type="button" disabled={busy} onClick={() => rate(x.r)}
                    className={cn("flex cursor-pointer flex-col items-center gap-0.5 rounded-lg border py-2.5 transition-colors disabled:opacity-40", x.tone)}>
                    <span className="text-[14px] font-medium">{x.label}</span>
                    <span className="tabular text-[11px] opacity-70">{span(card.preview[x.key])} · {x.key}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
