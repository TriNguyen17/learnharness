// Giọng nói: hiểu câu trả lời trắc nghiệm đọc bằng giọng và chuẩn bị chữ để đọc to.

const WORDS: Record<string, number> = { "một": 1, "mốt": 1, "nhất": 1, "hai": 2, "nhì": 2, "ba": 3, "bốn": 4, "tư": 4, "năm": 5, "sáu": 6 };
const LETTERS = "abcdef";
/** Cách nhận dạng giọng nói tiếng Việt thường viết tên chữ cái. */
const LETTER_NAMES: Record<string, number> = { "a": 0, "bê": 1, "bờ": 1, "xê": 2, "cê": 2, "cờ": 2, "đê": 3, "dê": 3, "đờ": 3, "e": 4, "ê": 4, "ép": 5, "ép-phờ": 5, "đ": 3 };
const FILLER = ["tôi chọn", "em chọn", "mình chọn", "phương án", "đáp án", "lựa chọn", "chọn", "câu", "là", "số", "thứ", "ạ", "nhé", "nha", "đi"];

/** Số thứ tự (0-based) của lựa chọn nghe được, "dontKnow", hoặc null khi không rõ hay ngoài phạm vi. */
export function parseChoice(heard: string, optionCount: number): number | "dontKnow" | null {
  let t = heard.normalize("NFC").toLowerCase().replace(/[.,!?;:"'()]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (/không (biết|rõ)|chịu|bỏ qua/.test(t)) return "dontKnow";
  for (const f of FILLER) t = t.replace(new RegExp(`(^|\\s)${f}(?=\\s|$)`, "g"), " ");
  t = t.replace(/\s+/g, " ").trim();
  let n: number | null = null;
  if (t.length === 1 && LETTERS.includes(t)) n = LETTERS.indexOf(t);
  else if (t in LETTER_NAMES) n = LETTER_NAMES[t];
  else if (/^\d$/.test(t)) n = Number(t) - 1;
  else if (t in WORDS) n = WORDS[t] - 1;
  return n !== null && n >= 0 && n < optionCount ? n : null;
}

/** Bỏ khối code, thay công thức bằng "công thức", bỏ ký hiệu Markdown. */
export function speakableText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, "")
    .replace(/\$\$[\s\S]*?\$\$/g, " công thức ")
    .replace(/\$[^$\n]+\$/g, "công thức")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
