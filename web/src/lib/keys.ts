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
