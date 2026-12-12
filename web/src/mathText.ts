// Sửa công thức trước khi đưa cho KaTeX.

/** Đoạn code (khối ``` và `một dòng`) giữ nguyên; phần còn lại mới xét công thức. */
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/;
/** Công thức $$…$$ hoặc $…$, bỏ qua dấu \$ đã thoát. */
const MATH = /(?<!\\)\$\$[\s\S]+?(?<!\\)\$\$|(?<!\\)\$[^$\n]+?(?<!\\)\$/g;
/** \\ đứng sát trước tên lệnh hay dấu thường đi sau \ (\{ \} \| \, \; \!). */
const DOUBLED = /\\\\(?=[A-Za-z{}|,;!])/g;

/**
 * Sửa lỗi AI hay gặp khi viết công thức trong JSON: thoát gạch ngược hai lần, nên `\to` thành `\\to` và KaTeX hiểu `\\` là
 * xuống dòng ("h → 0" hiện thành "h", xuống dòng, "to0"). Trong công thức không có môi trường (\begin, \substack), `\\`
 * sát trước chữ cái hay `{ } | , ; !` được đưa về một `\`. Xuống dòng thật (`\\` rồi khoảng trắng), code và chữ ngoài
 * công thức giữ nguyên.
 */
export function fixMathEscapes(md: string): string {
  if (!md.includes("\\\\")) return md;
  return md.split(CODE).map((part, i) => (i % 2 ? part : part.replace(MATH, (m) => {
    if (/begin\{|substack/.test(m)) return m;
    // Thoát ba, bốn lần (\\\to) thì lặp tới khi không còn gì để sửa.
    let out = m;
    for (let k = 0; k < 3; k++) {
      const next = out.replace(DOUBLED, "\\");
      if (next === out) break;
      out = next;
    }
    return out;
  }))).join("");
}
