import { useEffect } from "react";

// Phím tắt toàn trang (ôn thẻ…) không được giành phím của ô nhập hay nút đang được focus.

type KeyTarget = { tagName: string; isContentEditable?: boolean; getAttribute?: (name: string) => string | null } | null;

/** Ô đang gõ chữ: mọi phím là của ô đó. */
export function isTyping(el: KeyTarget): boolean {
  return !!el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT" || !!el.isContentEditable);
}

/** Enter/Space trên nút, link hay điều khiển khác là để bấm điều khiển đó, không phải phím tắt của trang. */
export function isControl(el: KeyTarget): boolean {
  if (!el) return false;
  if (["BUTTON", "A", "SUMMARY"].includes(el.tagName)) return true;
  const role = el.getAttribute?.("role");
  return !!role && ["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "option"].includes(role);
}

/** Nhóm lựa chọn tự dựng (role="radio"): phím mũi tên đi tới/lui (vòng quanh), Home/End về đầu/cuối, như radio gốc. */
export function radioStep(key: string, index: number, count: number): number | null {
  if (key === "ArrowDown" || key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowUp" || key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** Lớp phủ đang mở (thanh bên, bảng bên ở cửa sổ hẹp) thì Esc đóng nó. */
export function useEscape(open: boolean, setOpen: (open: boolean) => void): void {
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, setOpen]);
}
