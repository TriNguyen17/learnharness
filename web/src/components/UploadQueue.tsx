import { AlertCircle, Check, Clock, Loader2, X } from "lucide-react";
import type { UploadItem } from "../drop";
import { cn } from "../lib/cn";

/** Tiến độ tải từng file; file lỗi giữ lại kèm lý do. */
export function UploadQueue({ items, onDismiss, onCancel, className }: { items: UploadItem[]; onDismiss: (key: string) => void; onCancel?: (key: string) => void; className?: string }) {
  if (!items.length) return null;
  return (
    <ul className={cn("flex flex-col gap-1", className)} aria-live="polite">
      {items.map((x) => (
        <li key={x.key} className={cn("flex items-start gap-2 rounded-md px-2 py-1.5 text-xs", x.status === "error" ? "bg-bad/8 text-bad" : "bg-raised/60 text-muted")}>
          {x.status === "uploading" ? <Loader2 className="mt-px size-3.5 shrink-0 animate-spin text-star" /> : x.status === "done" ? <Check className="mt-px size-3.5 shrink-0 text-good" /> : x.status === "error" ? <AlertCircle className="mt-px size-3.5 shrink-0" /> : <Clock className="mt-px size-3.5 shrink-0" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-text">{x.name}</span>
            {x.status === "uploading" && x.label && <span>{x.label}</span>}
            {x.status === "uploading" && !x.label && x.image && <span>Claude đang đọc ảnh…</span>}
            {x.status === "uploading" && !x.label && !x.image && <span>{x.media ? "Đang gửi file…" : "Đang đọc file…"}</span>}
            {x.status === "error" && <span>{x.error}</span>}
          </span>
          {x.status === "uploading" && x.media && onCancel && (
            <button type="button" aria-label={`Hủy chép lời ${x.name}`} title="Hủy" onClick={() => onCancel(x.key)} className="cursor-pointer text-muted hover:text-text"><X className="size-3.5" /></button>
          )}
          {x.status === "error" && <button type="button" aria-label="Ẩn" onClick={() => onDismiss(x.key)} className="cursor-pointer text-muted hover:text-text"><X className="size-3.5" /></button>}
        </li>
      ))}
    </ul>
  );
}
