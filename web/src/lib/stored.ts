import { useCallback, useEffect, useRef, useState } from "react";

function read<T>(key: string): T | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    return raw === null ? undefined : (JSON.parse(raw) as T);
  } catch {
    return undefined;
  }
}

/**
 * useState có lưu vào sessionStorage theo key: lỡ bấm sang trang khác rồi quay lại vẫn còn bài đang viết.
 * - Giá trị bằng `initial` (xóa hết, hoặc gửi xong và ô được xóa) thì xóa khỏi bộ nhớ.
 * - Đổi key (ví dụ đã trả lời xong, tới câu hỏi mới) thì xóa bản nháp của key cũ và đọc bản nháp của key mới.
 * - Rời trang (unmount) thì giữ nguyên bản nháp.
 */
export function useStoredState<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const [state, setState] = useState(() => ({ k: key, v: read<T>(key) ?? initial }));
  // Key đổi: dựng lại giá trị ngay trong lần render này để không bao giờ ghi giá trị cũ dưới key mới.
  const cur = state.k === key ? state : { k: key, v: read<T>(key) ?? initial };
  if (cur !== state) setState(cur);

  const prevKey = useRef(key);
  useEffect(() => {
    if (prevKey.current === key) return;
    try { sessionStorage.removeItem(prevKey.current); } catch { /* không sao */ }
    prevKey.current = key;
  }, [key]);

  const empty = JSON.stringify(initial);
  useEffect(() => {
    try {
      const raw = JSON.stringify(cur.v);
      if (raw === empty) sessionStorage.removeItem(cur.k);
      else sessionStorage.setItem(cur.k, raw);
    } catch {
      // Hết chỗ lưu thì thôi, bài vẫn nằm trong ô nhập.
    }
  }, [cur.k, cur.v, empty]);

  const set = useCallback((u: T | ((old: T) => T)) => {
    setState((s) => ({ k: s.k, v: typeof u === "function" ? (u as (old: T) => T)(s.v) : u }));
  }, []);
  return [cur.v, set];
}
