import { FolderPlus, Sparkles } from "lucide-react";
import { useState } from "react";
import type { Subject } from "../../../server/store/subjects";
import { SubjectDialog } from "./SubjectDialog";
import { Select } from "./ui/field";

/** Chọn môn cho buổi học mới, kèm gợi ý môn và nút tạo môn ngay tại chỗ. */
export function SubjectPicker({ subjects, value, onChange, suggestion, onCreated }: {
  subjects: Subject[];
  value: string | null;
  onChange: (id: string | null) => void;
  suggestion: string | null;
  onCreated: (s: Subject) => void;
}) {
  const [open, setOpen] = useState(false);
  const sugg = suggestion && suggestion !== value ? subjects.find((s) => s.id === suggestion) : null;
  const fields = [...new Set(subjects.map((s) => s.field).filter(Boolean))];
  return (
    <div>
      <div className="flex gap-2">
        <Select id="subject" className="h-9" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">Chưa xếp môn</option>
          {fields.length > 0
            ? [...fields.sort((a, b) => a.localeCompare(b, "vi")), ""].map((f) => {
                const items = subjects.filter((s) => s.field === f);
                if (!items.length) return null;
                return <optgroup key={f || "_"} label={f || "Chưa phân lĩnh vực"}>{items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>;
              })
            : subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <button type="button" onClick={() => setOpen(true)} title="Tạo môn mới" aria-label="Tạo môn mới"
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line-strong bg-raised text-muted transition-colors hover:border-faint hover:text-bright">
          <FolderPlus className="size-4" />
        </button>
      </div>
      {sugg && (
        <button type="button" onClick={() => onChange(sugg.id)} className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-xs text-muted hover:text-text">
          <Sparkles className="size-3.5 text-star" />Có vẻ thuộc môn <span className="text-text underline decoration-faint underline-offset-2">{sugg.name}</span>
        </button>
      )}
      <SubjectDialog open={open} fields={fields} onClose={() => setOpen(false)} onSaved={(s) => { setOpen(false); onCreated(s); onChange(s.id); }} />
    </div>
  );
}
