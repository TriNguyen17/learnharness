import { useCallback, useEffect, useRef, useState } from "react";

/** Báo cho ô đang mở cùng key rằng bản nháp vừa được sửa từ một ô đã bị gỡ. */
const CHANGED = "lh-stored-changed";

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
 * - Gửi xong thì gọi `clear` (phần tử thứ ba): xóa bản nháp khỏi bộ nhớ ngay, kể cả khi ô nhập đã bị gỡ khỏi màn hình
 *   trước lúc request trả về (SSE báo "đang chạy" thường tới trước), khi đó setState không còn tác dụng.
 * - Gọi setter sau khi ô đã bị gỡ (kết quả chép ảnh về muộn) thì sửa thẳng bản nháp đã lưu; trang đã mở lại thì ô mới nhận luôn.
 */
export function useStoredState<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void, () => void] {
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

  // Key và giá trị rỗng của lần render gần nhất; sau khi gỡ khỏi màn hình vẫn giữ key lúc gửi.
  const latest = useRef({ key, initial });
  latest.current = { key, initial };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const on = (e: Event) => {
      const k = (e as CustomEvent<string>).detail;
      if (k === latest.current.key) setState({ k, v: read<T>(k) ?? latest.current.initial });
    };
    window.addEventListener(CHANGED, on);
    return () => { mounted.current = false; window.removeEventListener(CHANGED, on); };
  }, []);

  const set = useCallback((u: T | ((old: T) => T)) => {
    const apply = (old: T) => (typeof u === "function" ? (u as (old: T) => T)(old) : u);
    if (mounted.current) {
      setState((s) => ({ k: s.k, v: apply(s.v) }));
      return;
    }
    const { key: k, initial: init } = latest.current;
    try {
      sessionStorage.setItem(k, JSON.stringify(apply(read<T>(k) ?? init)));
      window.dispatchEvent(new CustomEvent(CHANGED, { detail: k }));
    } catch { /* hết chỗ lưu thì thôi */ }
  }, []);
  const clear = useCallback(() => {
    try { sessionStorage.removeItem(latest.current.key); } catch { /* không sao */ }
    setState((s) => ({ k: s.k, v: latest.current.initial }));
  }, []);
  return [cur.v, set, clear];
}
