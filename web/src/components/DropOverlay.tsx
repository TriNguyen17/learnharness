import { FileUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { collectFiles, currentTarget, sameTarget, setPending } from "../drop";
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
      let got: Awaited<ReturnType<typeof collectFiles>>;
      // Đích lúc thả: đọc thư mục lớn mất vài giây, người học có thể đã sang trang khác (môn khác) trong lúc đó.
      const target = currentTarget();
      try {
        got = await collectFiles(e.dataTransfer!, target?.limit, target?.accept);
      } catch (err) {
        setNote(`Không đọc được các file vừa thả: ${(err as Error).message}`);
        return;
      }
      const { files, skipped } = got;
      if (skipped) setNote(`Bỏ qua ${skipped} file không đọc được hoặc vượt giới hạn.`);
      else setNote(null);
      if (!files.length) return;
      const t = currentTarget();
      if (!sameTarget(target, t)) {
        setNote("Trang đã đổi trong lúc đọc các file vừa thả, nên chưa thêm file nào. Hãy thả lại vào đúng chỗ.");
        return;
      }
      if (t) t.onFiles(files);
      // Đặt file chờ trước rồi mới chuyển trang: Trang chủ lấy file chờ ngay khi hiện, không phụ thuộc thời gian.
      else { setPending(files); go("/"); }
    };
    const onDrop = (e: DragEvent) => void drop(e);
    // Kéo ra khỏi cửa sổ thật nhanh, nhả chuột ngoài cửa sổ, hoặc bấm Esc: một số trình duyệt không bắn đủ dragleave.
    const reset = () => { depth.current = 0; setLabel(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") reset(); };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", reset);
    window.addEventListener("blur", reset);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("blur", reset);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", onDrop);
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
            <p className="max-w-[70ch] text-center text-[13px] text-muted">Nhận cả thư mục. Đọc được văn bản, PDF, Word, PowerPoint, EPUB, trang web, code, notebook và ảnh; ảnh và PDF scan được AI đọc.</p>
          </div>
        </div>
      )}
      {note && <div role="status" className="fixed right-6 bottom-6 z-40 rounded-lg border border-line-strong bg-surface px-4 py-2.5 text-[13px] text-muted shadow-[0_20px_40px_-20px_#000]">{note}</div>}
    </>
  );
}
