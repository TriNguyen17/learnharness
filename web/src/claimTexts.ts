// Chữ của các mệnh đề mà bài luyện nhắm tới, lấy từ đồ thị: tải một lần cho cả bản ghi buổi học, không mỗi bài một lần.

/** ready: looked là các id đã tra trong lần tải đó; id khác (bài mới vừa nhắc tới) là chưa tra. failedKey: tập id của lần tải lỗi. */
export type ClaimTexts =
  | { status: "loading" }
  | { status: "error"; failedKey: string }
  | { status: "ready"; texts: Map<string, string>; looked: Set<string>; failedKey?: string };

/**
 * Trạng thái để hiện cho tập id key: lỗi của lần tra một tập khác (kể cả lần tải đầu) không áp cho các id lần này, chúng
 * "đang tải" ngay từ lần render đầu, trước khi effect tra tập mới chạy.
 */
export function lookupStart(t: ClaimTexts, key: string): ClaimTexts {
  if (t.status === "error" && t.failedKey !== key) return { status: "loading" };
  return t.status === "ready" && t.failedKey && t.failedKey !== key ? { ...t, failedKey: undefined } : t;
}

/** Nhãn của một mệnh đề. Chỉ nói "đã xóa" khi đã tra nó trong đồ thị mà không có; chưa tra, đang tải hay tải lỗi thì nói đúng. */
export function targetLabel(t: ClaimTexts, id: string): string {
  if (t.status === "error" || (t.status === "ready" && !t.looked.has(id) && t.failedKey)) return "không tải được mệnh đề";
  if (t.status === "loading" || (t.status === "ready" && !t.looked.has(id))) return "đang tải…";
  return t.texts.get(id) ?? "mệnh đề đã xóa";
}
