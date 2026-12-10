import { Loader2, Power } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Logo } from "./Logo";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";

/** Mở hộp xác nhận tắt hẳn LearnHarness từ bất kỳ đâu (thanh bên, Cài đặt). */
export const requestShutdown = () => window.dispatchEvent(new Event("lh:shutdown"));

/** Hộp xác nhận + màn hình "đã tắt". Server tắt rồi tự đóng cửa sổ app. */
export function Shutdown() {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<"idle" | "confirm" | "busy" | "off">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const on = () => { setError(null); setState("confirm"); };
    window.addEventListener("lh:shutdown", on);
    return () => window.removeEventListener("lh:shutdown", on);
  }, []);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if ((state === "confirm" || state === "busy") && !d.open) d.showModal();
    if ((state === "idle" || state === "off") && d.open) d.close();
  }, [state]);

  const stop = async () => {
    setState("busy");
    try {
      await api.shutdown();
      setState("off");
      // Cửa sổ thường được server đóng; nếu trình duyệt cho phép thì tự đóng luôn từ đây.
      setTimeout(() => window.close(), 1200);
    } catch (e) {
      setError((e as Error).message);
      setState("confirm");
    }
  };

  return (
    <>
      <dialog
        ref={ref}
        onClose={() => setState((s) => (s === "off" ? s : "idle"))}
        // Đang tắt thì Esc không đóng hộp (việc tắt vẫn đang chạy).
        onCancel={(e) => { if (state === "busy") e.preventDefault(); }}
        className="m-auto w-[400px] rounded-xl border border-line-strong bg-surface p-0 text-text shadow-[0_30px_80px_-20px_#000] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
      >
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-bad/30 bg-bad/10"><Power className="size-4 text-bad" /></span>
            <div>
              <h2 className="text-[15px] font-semibold">Tắt hẳn LearnHarness?</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-muted">Cửa sổ sẽ đóng và app không chạy nền nữa. Lượt AI đang chạy (nếu có) sẽ dừng; tiến độ đã lưu vẫn còn. Bấm shortcut LearnHarness để mở lại.</p>
            </div>
          </div>
          <ErrorNote message={error} />
          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button variant="ghost" onClick={() => setState("idle")} disabled={state === "busy"}>Hủy</Button>
            <Button variant="danger" onClick={stop} disabled={state === "busy"} autoFocus>
              {state === "busy" ? <Loader2 className="animate-spin" /> : <Power />}Tắt hẳn
            </Button>
          </div>
        </div>
      </dialog>
      {state === "off" && (
        <div role="status" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-void">
          <Logo className="size-10 opacity-60" />
          <p className="text-[15px] font-medium text-bright">Đã tắt LearnHarness</p>
          <p className="text-[13px] text-muted">Cửa sổ sẽ tự đóng. Nếu chưa đóng, bạn có thể đóng nó.</p>
        </div>
      )}
    </>
  );
}
