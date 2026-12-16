import { useRef } from "react";

/**
 * Đóng hộp thoại khi bấm vào nền: chỉ khi cả lúc nhấn lẫn lúc nhả chuột đều ở trên nền. Nhấn trong ô chữ rồi kéo ra nền để
 * chọn chữ thì trình duyệt vẫn phát click trên chính hộp thoại; không kiểm lúc nhấn thì hộp đóng và chữ đang viết mất.
 */
export function useBackdropClose(onClose: () => void) {
  const downOnBackdrop = useRef(false);
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { downOnBackdrop.current = e.target === e.currentTarget; },
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (e.target === e.currentTarget && downOnBackdrop.current) onClose();
      downOnBackdrop.current = false;
    },
  };
}
