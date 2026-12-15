import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { useOverlay } from "../../lib/keys";

/**
 * Bảng bên phải của buổi học (lộ trình, số liệu luyện tập). Cửa sổ dưới 1280px thì thu lại để bài giảng giữ đủ chiều rộng:
 * một nút ở góc trên phải mở nó thành lớp phủ.
 */
export function SidePanel({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useOverlay(open, setOpen, 1280);
  return (
    <>
      <button
        type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? `Đóng ${label}` : `Mở ${label}`} title={label}
        className="fixed top-3 right-3 z-50 flex size-8 cursor-pointer items-center justify-center rounded-md border border-line-strong bg-surface text-muted hover:text-bright min-[1280px]:hidden"
      >
        {open ? <PanelRightClose className="size-4" /> : <PanelRightOpen className="size-4" />}
      </button>
      <aside className={cn(
        "flex h-screen w-[300px] shrink-0 flex-col overflow-y-auto border-l border-line bg-[#0b0b0c]",
        "max-[1280px]:fixed max-[1280px]:top-0 max-[1280px]:right-0 max-[1280px]:z-40 max-[1280px]:pt-12 max-[1280px]:shadow-[-20px_0_40px_-20px_#000]",
        !open && "max-[1280px]:hidden",
      )}>
        {children}
      </aside>
    </>
  );
}
