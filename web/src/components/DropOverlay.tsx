import { FileUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ACCEPTED_EXTENSIONS } from "../../../shared/filetypes";
import { collectFiles, currentTarget, setPending } from "../drop";
import { go } from "../router";

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");

/** Kéo file vào bất cứ đâu trong cửa sổ: phủ một lớp ghi rõ file sẽ vào đâu. */
export function DropOverlay() {
  const [label, setLabel] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const depth = useRef(0);

  useEffect(() => {
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      setLabel(currentTarget()?.label ?? "Thả để bắt đầu một buổi học mới với các file này");
    };
    const over = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth.current <= 0) { depth.current = 0; setLabel(null); } };
    const drop = async (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setLabel(null);
      const { files, skipped } = await collectFiles(e.dataTransfer!);
      if (skipped) setNote(`Bỏ qua ${skipped} file không đọc được hoặc vượt giới hạn.`);
      else setNote(null);
      if (!files.length) return;
      const t = currentTarget();
      if (t) t.onFiles(files);
      else { go("/"); setTimeout(() => setPending(files), 50); }
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(t);
  }, [note]);

  return (
    <>
      {label && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-void/80 p-10 backdrop-blur-[2px]">
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-star/50 bg-star-dim/30">
            <FileUp className="size-10 text-star" />
            <p className="text-[17px] font-medium text-bright">{label}</p>
            <p className="max-w-[70ch] text-center text-xs text-muted">Nhận cả thư mục. Đọc được: {ACCEPTED_EXTENSIONS.join(" ")}. Ảnh và PDF scan được Claude đọc.</p>
          </div>
        </div>
      )}
      {note && <div role="status" className="fixed right-6 bottom-6 z-40 rounded-lg border border-line-strong bg-surface px-4 py-2.5 text-[13px] text-muted shadow-[0_20px_40px_-20px_#000]">{note}</div>}
    </>
  );
}
