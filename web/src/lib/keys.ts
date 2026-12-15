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

/** Các lớp phủ đang mở (thanh bên, bảng bên ở cửa sổ hẹp), theo thứ tự mở. */
const overlays: object[] = [];

/** Ghi một lớp phủ vừa mở; trả hàm gọi khi nó đóng. */
export function openOverlay(o: object): () => void {
  overlays.push(o);
  return () => { const i = overlays.lastIndexOf(o); if (i >= 0) overlays.splice(i, 1); };
}

export const isTopOverlay = (o: object) => overlays.at(-1) === o;

/** Có lớp phủ đang mở thì phím tắt của trang phía sau (chấm thẻ 1–4…) phải chờ. */
export const overlayOpen = () => overlays.length > 0;

/**
 * Lớp phủ chỉ có ở cửa sổ hẹp hơn `below` px: Esc đóng lớp mở sau cùng; nới cửa sổ quá `below` thì nó thôi là lớp phủ, nên
 * đóng luôn, kẻo phím tắt của trang chờ một lớp phủ không còn thấy.
 */
export function useOverlay(open: boolean, setOpen: (open: boolean) => void, below: number): void {
  useEffect(() => {
    if (!open) return;
    const me = {};
    const close = openOverlay(me);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && isTopOverlay(me)) setOpen(false); };
    const wide = window.matchMedia(`(min-width: ${below}px)`);
    const resize = () => { if (wide.matches) setOpen(false); };
    window.addEventListener("keydown", esc);
    wide.addEventListener("change", resize);
    return () => { close(); window.removeEventListener("keydown", esc); wide.removeEventListener("change", resize); };
  }, [open, setOpen, below]);
}
