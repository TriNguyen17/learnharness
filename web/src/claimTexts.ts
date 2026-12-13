// Chữ của các mệnh đề mà bài luyện nhắm tới, lấy từ đồ thị: tải một lần cho cả bản ghi buổi học, không mỗi bài một lần.

/** ready: looked là các id đã tra trong lần tải đó; id khác (bài mới vừa nhắc tới) là chưa tra; failed: lần tải lại sau đó lỗi. */
export type ClaimTexts = { status: "loading" } | { status: "error" } | { status: "ready"; texts: Map<string, string>; looked: Set<string>; failed?: boolean };

/** Bắt đầu một lần tra mới: lỗi của lần trước (kể cả lần tải đầu) không áp cho các id lần này, chúng "đang tải" tới khi có kết quả. */
export function lookupStart(t: ClaimTexts): ClaimTexts {
  if (t.status === "error") return { status: "loading" };
  return t.status === "ready" && t.failed ? { ...t, failed: false } : t;
}

/** Nhãn của một mệnh đề. Chỉ nói "đã xóa" khi đã tra nó trong đồ thị mà không có; chưa tra, đang tải hay tải lỗi thì nói đúng. */
export function targetLabel(t: ClaimTexts, id: string): string {
  if (t.status === "error" || (t.status === "ready" && !t.looked.has(id) && t.failed)) return "không tải được mệnh đề";
  if (t.status === "loading" || (t.status === "ready" && !t.looked.has(id))) return "đang tải…";
  return t.texts.get(id) ?? "mệnh đề đã xóa";
}
