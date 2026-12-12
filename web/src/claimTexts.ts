// Chữ của các mệnh đề mà bài luyện nhắm tới, lấy từ đồ thị: tải một lần cho cả bản ghi buổi học, không mỗi bài một lần.

export type ClaimTexts = { status: "loading" } | { status: "error" } | { status: "ready"; texts: Map<string, string> };

/** Nhãn của một mệnh đề. Chỉ nói "đã xóa" khi đồ thị đã tải xong mà không có nó; đang tải hay tải lỗi thì nói đúng như vậy. */
export function targetLabel(t: ClaimTexts, id: string): string {
  if (t.status === "loading") return "đang tải…";
  if (t.status === "error") return "không tải được mệnh đề";
  return t.texts.get(id) ?? "mệnh đề đã xóa";
}
