/**
 * Trạng thái một lần tải: có dữ liệu thì "ready" (dù lần tải lại sau đó lỗi); chưa có mà đã lỗi thì "error" (hiện lỗi và
 * nút thử lại, không quay "đang tải" mãi, không coi là rỗng); còn lại là đang tải.
 */
export function loadState(value: unknown, error: string | null): "loading" | "error" | "ready" {
  if (value !== null && value !== undefined) return "ready";
  return error ? "error" : "loading";
}
