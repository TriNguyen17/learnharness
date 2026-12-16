import { Loader2, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Card } from "../../../server/store/cards";
import { api, type CardDraft } from "../api";
import { cn } from "../lib/cn";
import { ErrorNote } from "./ErrorNote";
import { InlineMarkdown } from "./Markdown";
import { Button } from "./ui/button";
import { Label, Textarea } from "./ui/field";
import { useBackdropClose } from "../lib/backdrop";

/**
 * Viết hoặc sửa một thẻ ôn. Người học tự viết (diễn đạt lại là một phần của việc học);
 * AI chỉ góp ý khi được nhờ, và người học tự chọn có dùng bản sửa hay không.
 */
export function CardEditor({ open, card, seed, onClose, onSaved }: {
  open: boolean;
  card?: Card | null;
  seed?: { claimId?: string | null; claimText?: string | null; sessionId?: string | null; subjectId?: string | null };
  onClose: () => void;
  /** current false: lần lưu về muộn, sau khi hộp đã đóng hay mở cho thẻ khác; nơi gọi chỉ tải lại, không đóng hộp. */
  onSaved: (c: Card, current: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdrop = useBackdropClose(onClose);
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [kind, setKind] = useState<"basic" | "reinvent">("basic");
  const [fb, setFb] = useState<{ ok: boolean; issues: string[]; front: string; back: string } | null>(null);
  const [busy, setBusy] = useState<"save" | "ai" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Mỗi lần mở hay đóng hộp là một lượt mới: góp ý hay kết quả lưu của thẻ trước về muộn không được rơi vào thẻ đang viết.
  const gen = useRef(0);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open !== d.open) gen.current++;
    if (open && !d.open) {
      setBusy(null);
      setFront(card?.front ?? "");
      setBack(card?.back ?? "");
      setKind(card?.kind ?? "basic");
      setFb(null);
      setError(null);
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open, card]);

  const draft = (): CardDraft => ({ front, back, kind, claimId: card?.claimId ?? seed?.claimId ?? null, sessionId: card?.sessionId ?? seed?.sessionId ?? null, subjectId: card?.subjectId ?? seed?.subjectId ?? null });
  const save = async () => {
    const my = gen.current;
    setBusy("save");
    setError(null);
    try {
      const saved = card ? await api.updateCard(card.id, draft()) : await api.createCard(draft());
      onSaved(saved, my === gen.current);
    } catch (e) {
      if (my === gen.current) setError((e as Error).message);
    } finally {
      if (my === gen.current) setBusy(null);
    }
  };
  const ask = async () => {
    const my = gen.current;
    setBusy("ai");
    setError(null);
    try {
      const r = await api.cardFeedback(draft());
      if (my === gen.current) setFb(r);
    } catch (e) {
      if (my === gen.current) setError((e as Error).message);
    } finally {
      if (my === gen.current) setBusy(null);
    }
  };

  return (
    <dialog ref={ref} onClose={onClose} {...backdrop}
      className="m-auto w-[560px] rounded-xl border border-line-strong bg-surface p-0 text-text shadow-[0_30px_80px_-20px_#000] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]">
      <div className="flex flex-col gap-4 p-5">
        <h2 className="text-[15px] font-semibold">{card ? "Sửa thẻ ôn" : "Viết thẻ ôn"}</h2>
        {seed?.claimText && <p className="rounded-md border border-line bg-raised/50 px-3 py-2 text-[13px] text-muted">Mệnh đề: <span className="text-text"><InlineMarkdown>{seed.claimText}</InlineMarkdown></span></p>}
        <div role="radiogroup" aria-label="Loại thẻ" className="flex gap-0.5 self-start rounded-md border border-line-strong p-0.5">
          {([["basic", "Hỏi đáp"], ["reinvent", "Phát minh lại"]] as const).map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={kind === id} onClick={() => setKind(id)}
              className={cn("h-7 cursor-pointer rounded px-3 text-xs transition-colors", kind === id ? "bg-raised text-bright" : "text-muted hover:text-text")}>{label}</button>
          ))}
        </div>
        <div>
          <Label htmlFor="card-front">Mặt trước</Label>
          <Textarea id="card-front" autoFocus rows={2} value={front} onChange={(e) => setFront(e.target.value)} maxLength={2000}
            placeholder={kind === "reinvent" ? "Ví dụ: Tự suy ra lại vì sao đạo hàm của x² là 2x, chỉ từ định nghĩa độ dốc." : "Ví dụ: Vì sao độ dốc tại một điểm phải lấy giới hạn?"} />
        </div>
        <div>
          <Label htmlFor="card-back">Mặt sau</Label>
          <Textarea id="card-back" rows={3} value={back} onChange={(e) => setBack(e.target.value)} maxLength={4000}
            placeholder={kind === "reinvent" ? "Các bước then chốt khi suy ra lại" : "Câu trả lời ngắn, bằng lời của bạn"} />
        </div>
        {fb && (
          <div className={cn("rounded-lg border px-4 py-3 text-[13px]", fb.ok ? "border-good/30" : "border-star/30")}>
            <p className={cn("mb-1.5 text-xs", fb.ok ? "text-good" : "text-star")}>{fb.ok ? "Thẻ đã ổn" : "Góp ý của AI"}</p>
            {fb.issues.length > 0 && <ul className="mb-2 list-disc pl-4 text-text">{fb.issues.map((x) => <li key={x}>{x}</li>)}</ul>}
            {!fb.ok && (fb.front !== front || fb.back !== back) && (
              <div className="mt-2 border-t border-line pt-2">
                <p className="text-xs text-muted">Bản sửa đề xuất</p>
                <p className="mt-1"><span className="text-muted">Trước:</span> {fb.front}</p>
                <p><span className="text-muted">Sau:</span> {fb.back}</p>
                <Button size="sm" className="mt-2" onClick={() => { setFront(fb.front); setBack(fb.back); setFb(null); }}>Dùng bản này</Button>
              </div>
            )}
          </div>
        )}
        <ErrorNote message={error} />
        <div className="flex items-center gap-2 border-t border-line pt-4">
          <Button variant="ghost" size="sm" disabled={busy !== null || !front.trim() || !back.trim()} onClick={ask}>
            {busy === "ai" ? <Loader2 className="animate-spin" /> : <Sparkles />}Nhờ AI góp ý
          </Button>
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>Hủy</Button>
          <Button variant="primary" disabled={busy !== null || !front.trim() || !back.trim()} onClick={save}>{busy === "save" && <Loader2 className="animate-spin" />}Lưu thẻ</Button>
        </div>
      </div>
    </dialog>
  );
}
