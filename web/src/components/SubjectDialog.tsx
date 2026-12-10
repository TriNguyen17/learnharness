import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { SUBJECT_COLORS } from "../../../shared/subjects";
import type { Subject } from "../../../server/store/subjects";
import { api } from "../api";
import { cn } from "../lib/cn";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";
import { Input, Label } from "./ui/field";

/** Hộp thoại tạo hoặc sửa môn học. `subject` có giá trị thì là sửa. */
export function SubjectDialog({ open, subject, fields, onClose, onSaved }: {
  open: boolean;
  subject?: Subject | null;
  fields: string[];
  onClose: () => void;
  onSaved: (s: Subject) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [field, setField] = useState("");
  const [color, setColor] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setName(subject?.name ?? "");
      setField(subject?.field ?? "");
      setColor(subject?.color);
      setError(null);
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open, subject]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Hộp này có thể nằm trong một form khác (form tạo buổi học ở Trang chủ): không để submit nổi bọt lên đó.
    e.stopPropagation();
    if (!name.trim()) return setError("Hãy đặt tên môn.");
    setBusy(true);
    setError(null);
    try {
      const body = { name, field, ...(color ? { color } : {}) };
      onSaved(subject ? await api.updateSubject(subject.id, body) : await api.createSubject(body));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Gắn vào body: không lồng <form> trong <form> ở DOM.
  return createPortal(
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className="m-auto w-[440px] rounded-xl border border-line-strong bg-surface p-0 text-text shadow-[0_30px_80px_-20px_#000] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <form onSubmit={submit} className="flex flex-col gap-4 p-5">
        <h2 className="text-[15px] font-semibold">{subject ? "Sửa môn học" : "Môn học mới"}</h2>
        <div>
          <Label htmlFor="sub-name">Tên môn</Label>
          <Input id="sub-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Ví dụ: Giải tích, Python, Kinh tế vĩ mô" />
        </div>
        <div>
          <Label htmlFor="sub-field">Lĩnh vực <span className="font-normal text-muted">(không bắt buộc)</span></Label>
          <Input id="sub-field" list="sub-fields" value={field} onChange={(e) => setField(e.target.value)} maxLength={60} placeholder="Ví dụ: Toán, Lập trình, Ngoại ngữ" />
          <datalist id="sub-fields">{fields.map((f) => <option key={f} value={f} />)}</datalist>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium">Màu</legend>
          <div className="flex gap-2">
            {SUBJECT_COLORS.map((c) => (
              <button key={c} type="button" aria-label={`Màu ${c}`} aria-pressed={color === c} onClick={() => setColor(c)}
                className={cn("size-6 cursor-pointer rounded-full border-2 transition-transform", color === c ? "scale-110 border-bright" : "border-transparent hover:scale-105")}
                style={{ background: c }} />
            ))}
          </div>
        </fieldset>
        <ErrorNote message={error} />
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button variant="ghost" onClick={onClose}>Hủy</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{subject ? "Lưu" : "Tạo môn"}</Button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

export function SubjectDot({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", className)} style={{ background: color }} />;
}
