// Mục lục đặt ở đầu chữ của tài liệu (hiện chỉ PDF có dấu trang): lộ trình đọc nó để thấy cả cuốn, còn việc tìm đoạn
// liên quan thì bỏ nó ra, vì một đoạn mục lục khớp từ khóa của mọi bài.
const START = "[Mục lục theo dấu trang của tài liệu]";
const END = "[Hết mục lục]";

export function withOutline(outline: string, text: string): string {
  return `${START}\n${outline}\n${END}\n\n${text}`;
}

/** Tách mục lục (nếu có) khỏi phần thân. */
export function splitOutline(text: string): { outline: string | null; body: string } {
  if (!text.startsWith(START)) return { outline: null, body: text };
  const end = text.indexOf(`\n${END}`);
  if (end < 0) return { outline: null, body: text };
  return { outline: text.slice(START.length + 1, end), body: text.slice(end + END.length + 1).replace(/^\n+/, "") };
}

/** Mục lục vừa `max` ký tự: bỏ bớt cấp sâu nhất trước để vẫn thấy cả cuốn; chỉ còn cấp đầu mà vẫn dài thì cắt đuôi. */
export function fitOutline(outline: string, max: number): string | null {
  if (max < 200) return null;
  const lines = outline.split("\n");
  const depth = (l: string) => (l.length - l.trimStart().length) / 2;
  for (let d = lines.reduce((m, l) => Math.max(m, depth(l)), 0); d >= 0; d--) {
    const kept = lines.filter((l) => depth(l) <= d).join("\n");
    if (kept.length <= max) return kept;
    if (d === 0) {
      const cut = kept.lastIndexOf("\n", max - 2);
      return cut > 0 ? `${kept.slice(0, cut)}\n…` : null;
    }
  }
  return null;
}
