import type { MethodId } from "./schemas";

/** Bước tự tổng kết cuối buổi gồm những phần nào, theo hai công tắc phương pháp trong Cài đặt: giải thích lại toàn bộ
 *  (feynman) và 3 điều rút ra, 3 bước tiếp (reflection). Tắt cả hai thì buổi học bỏ qua bước này. */
export function wrapupParts(enabled: readonly MethodId[]): { explain: boolean; reflect: boolean } {
  return { explain: enabled.includes("feynman"), reflect: enabled.includes("reflection") };
}
