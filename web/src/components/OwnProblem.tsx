import { Dumbbell, FileUp, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MAX_OWN_PROBLEM, MAX_PRACTICE_FOCUS } from "../../../shared/practice";
import { api } from "../api";
import { go } from "../router";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";
import { Input, Textarea } from "./ui/field";

/**
 * Mở buổi luyện bằng bài người học tự đưa: dán đề, hoặc chọn file (ảnh, PDF, Word…) để app chép đề ra chữ.
 * claimIds: mệnh đề đang chọn trên đồ thị (nếu có), coi là kiến thức bài có thể dùng tới.
 */
export function OwnProblemDialog({ open, onClose, claimIds = [] }: { open: boolean; onClose: () => void; claimIds?: string[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState<"read" | "start" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const read = async (f: File) => {
    setBusy("read");
    setErr(null);
    try {
      const { text: t } = await api.transcribe(f);
      setText((old) => (old.trim() ? `${old.trimEnd()}\n\n${t}` : t).slice(0, MAX_OWN_PROBLEM));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const start = async () => {
    setBusy("start");
    setErr(null);
    try {
      const s = await api.practice({ ownProblem: text.trim(), ...(focus.trim() ? { focus: focus.trim() } : {}), ...(claimIds.length ? { claimIds: claimIds.slice(0, 10) } : {}) });
      onClose();
      go(`/s/${s.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="m-auto w-[640px] max-w-[92vw] rounded-xl border border-line-strong bg-surface p-0 text-text shadow-[0_30px_80px_-20px_#000] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]">
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold text-bright">Luyện bài của tôi</h2>
            <p className="mt-1 text-[13px] text-muted">Dán đề bài, hoặc chọn file (ảnh chụp, PDF, Word…) để app chép đề ra chữ. AI trình bày lại đúng đề rồi kèm bạn giải như một bài luyện: chỉ gợi ý khi bạn cần.{claimIds.length ? ` Bài sẽ gắn với ${claimIds.length} mệnh đề đang chọn.` : ""}</p>
          </div>
          <button type="button" aria-label="Đóng" onClick={onClose} className="cursor-pointer rounded p-1 text-muted hover:bg-raised hover:text-text"><X className="size-4" /></button>
        </div>
        <Textarea rows={10} value={text} onChange={(e) => setText(e.target.value.slice(0, MAX_OWN_PROBLEM))} placeholder="Đề bài…" className="font-serif text-[15px]" />
        <div className="flex items-center gap-2">
          <input ref={fileRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
          <Button size="sm" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
            {busy === "read" ? <Loader2 className="animate-spin" /> : <FileUp />}{busy === "read" ? "Đang chép đề…" : "Chọn file đề bài"}
          </Button>
          <span className="ml-auto text-[11px] text-faint tabular-nums">{text.length.toLocaleString("vi-VN")}/{MAX_OWN_PROBLEM.toLocaleString("vi-VN")}</span>
        </div>
        <Input aria-label="Trọng tâm" value={focus} maxLength={MAX_PRACTICE_FOCUS} onChange={(e) => setFocus(e.target.value)} placeholder="Trọng tâm cho các bài sau (không bắt buộc), ví dụ: thiên về chứng minh" />
        <ErrorNote message={err} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Hủy</Button>
          <Button variant="primary" disabled={!text.trim() || busy !== null} onClick={() => void start()}>
            {busy === "start" ? <Loader2 className="animate-spin" /> : <Dumbbell />}Bắt đầu luyện
          </Button>
        </div>
      </div>
    </dialog>
  );
}
