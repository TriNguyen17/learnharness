import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "./ui/button";

/**
 * Hộp xác nhận thay cho window.confirm(): trong Electron trên Windows, confirm() gốc làm ô nhập mất focus
 * sau khi đóng. Gọi `if (!(await askConfirm("…"))) return;`.
 */
export function askConfirm(message: string, opts: { confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (ok: boolean) => {
      root.unmount();
      host.remove();
      resolve(ok);
    };
    root.render(<ConfirmDialog message={message} confirmLabel={opts.confirmLabel ?? "Đồng ý"} danger={opts.danger ?? false} onDone={done} />);
  });
}

function ConfirmDialog({ message, confirmLabel, danger, onDone }: { message: string; confirmLabel: string; danger: boolean; onDone: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const prev = useRef<Element | null>(document.activeElement);
  useEffect(() => {
    ref.current?.showModal();
    // Trả focus về chỗ cũ khi đóng.
    const back = prev.current;
    return () => { if (back instanceof HTMLElement) back.focus(); };
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => { e.preventDefault(); onDone(false); }}
      className="m-auto w-[420px] rounded-xl border border-line-strong bg-surface p-0 text-text shadow-[0_30px_80px_-20px_#000] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex flex-col gap-5 p-5">
        <p className="text-[14px] leading-relaxed text-bright">{message}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onDone(false)}>Hủy</Button>
          <Button variant={danger ? "danger" : "primary"} autoFocus onClick={() => onDone(true)}>{confirmLabel}</Button>
        </div>
      </div>
    </dialog>
  );
}
