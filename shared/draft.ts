/** Trường chữ dài được hiện dần khi AI đang viết: bài giảng, bài tập (markdown) và nhận xét (feedback). */
export const DRAFT_FIELDS = ["markdown", "feedback"] as const;

const ESC: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

/** Đọc một chuỗi JSON bắt đầu sau dấu nháy mở. Chuỗi chưa đóng thì trả phần đã đọc được, bỏ escape còn dở. */
function readString(s: string, start: number): { value: string; end: number; done: boolean } {
  let out = "";
  let i = start;
  while (i < s.length) {
    const c = s[i];
    if (c === '"') return { value: out, end: i + 1, done: true };
    if (c !== "\\") {
      out += c;
      i++;
      continue;
    }
    const e = s[i + 1];
    if (e === undefined) break;
    if (e === "u") {
      const hex = s.slice(i + 2, i + 6);
      if (hex.length < 4) break;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 6;
    } else {
      out += ESC[e] ?? e;
      i += 2;
    }
  }
  return { value: out, end: s.length, done: false };
}

/**
 * Lấy giá trị của trường chữ được mở sau cùng (trong `fields`) từ JSON đang viết dở.
 * Trả null nếu chưa tới trường nào.
 */
export function draftText(partialJson: string, fields: readonly string[] = DRAFT_FIELDS): string | null {
  let result: string | null = null;
  let candidateKey: string | null = null;
  let valueKey: string | null = null;
  let i = 0;
  while (i < partialJson.length) {
    const c = partialJson[i];
    if (c === '"') {
      const str = readString(partialJson, i + 1);
      if (valueKey !== null) {
        if (fields.includes(valueKey)) result = str.value;
        valueKey = null;
      } else {
        candidateKey = str.value;
      }
      if (!str.done) break;
      i = str.end;
      continue;
    }
    if (c === ":") {
      valueKey = candidateKey;
      candidateKey = null;
    } else if (c === "," || c === "{" || c === "[" || c === "}" || c === "]") {
      candidateKey = null;
      valueKey = null;
    }
    i++;
  }
  return result;
}
