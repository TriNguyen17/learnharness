// Lấy chữ từ từng định dạng tài liệu, hoàn toàn trong app: thư viện JS đi kèm (mammoth, word-extractor, SheetJS, unpdf)
// và các bộ đọc tự viết dưới đây. Không gọi chương trình nào cài ngoài app.
import { posix } from "node:path";
import mammoth from "mammoth";
import { extractText as unpdfText, getDocumentProxy } from "unpdf";
import { fitOutline, withOutline } from "./outline";
import { type OpenZip, openZip } from "./archive";
import WordExtractor from "word-extractor";
import * as XLSX from "xlsx";
import * as cptable from "xlsx/dist/cpexcel.full.mjs";
import { decodeText } from "./formats";

// Bảng mã cho Excel 95 trở về trước (chữ lưu theo bảng mã Windows, ví dụ 1258 cho tiếng Việt).
XLSX.set_cptable(cptable);

/** Sáu tên cơ bản; trang cũ có khi viết hoa (&AMP; &NBSP;) nên tra không phân biệt hoa thường. */
const BASIC: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** Tên có phân biệt hoa thường (&Agrave; khác &agrave;): chữ Latin-1 (U+00A1…U+00FF theo đúng thứ tự), dấu câu hay gặp, chữ Việt. */
const NAMED: Record<string, string> = {
  ...Object.fromEntries((
    "iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest "
    + "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig "
    + "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
  ).split(" ").map((n, i) => [n, String.fromCharCode(0xa1 + i)])),
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", bull: "•", middot: "·",
  laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", dagger: "†", Dagger: "‡", permil: "‰", prime: "′", Prime: "″", euro: "€", trade: "™",
  ensp: " ", emsp: " ", thinsp: " ", minus: "−", larr: "←", rarr: "→", uarr: "↑", darr: "↓", harr: "↔", rArr: "⇒", hArr: "⇔",
  le: "≤", ge: "≥", ne: "≠", asymp: "≈", infin: "∞",
  Abreve: "Ă", abreve: "ă", Dstrok: "Đ", dstrok: "đ", Itilde: "Ĩ", itilde: "ĩ", Utilde: "Ũ", utilde: "ũ",
  // Chữ Hy Lạp theo đúng thứ tự Unicode: hoa từ U+0391 (bỏ U+03A2, không có chữ), thường từ U+03B1 (có sigmaf).
  ...Object.fromEntries("Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega"
    .split(" ").map((n, i) => [n, String.fromCharCode(0x391 + i)]).filter(([n]) => n !== "-")),
  ...Object.fromEntries("alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega"
    .split(" ").map((n, i) => [n, String.fromCharCode(0x3b1 + i)])),
  sum: "∑", prod: "∏", radic: "√", isin: "∈", notin: "∉", ni: "∋", forall: "∀", exist: "∃", part: "∂", nabla: "∇", int: "∫",
  prop: "∝", and: "∧", or: "∨", cap: "∩", cup: "∪", sub: "⊂", sup: "⊃", sube: "⊆", supe: "⊇", equiv: "≡", empty: "∅",
  sdot: "⋅", lowast: "∗", perp: "⊥", ang: "∠", there4: "∴", sim: "∼", cong: "≅", oplus: "⊕", otimes: "⊗", lArr: "⇐", uArr: "⇑", dArr: "⇓",
};

/** Giải mã entity HTML/XML (&amp; &#39; &#x1F600; &agrave;…). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] !== "#") return NAMED[e] ?? BASIC[e.toLowerCase()] ?? m;
    const cp = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    // Số ngoài dải Unicode (trang viết hỏng) thì để nguyên: String.fromCodePoint sẽ ném lỗi và làm hỏng cả file.
    return cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
  });
}

/**
 * Chuỗi dấu cách rất dài (từ 100 ký tự) thành một dấu cách. Các regex sau như /[ \t]+\| / thử lại từ mỗi dấu cách nên chạy
 * theo bình phương độ dài chuỗi (100.000 dấu cách mất 9 giây). Chuỗi ngắn giữ nguyên, kẻo mất thụt dòng của code trong <pre>.
 */
const squeeze = (s: string) => s.replace(/[ \t]{100,}/g, " ");

/**
 * Thay từng khối mở bằng `open` tới thẻ đóng gần nhất `close(tên thẻ)` bằng `fn`. Thẻ mở không có thẻ đóng phía sau thì giữ
 * nguyên (HTML được bỏ thẻ đóng </head>, </td>). Chỗ thẻ đóng kế tiếp được nhớ theo tên thẻ, nên hàng vạn thẻ mở không đóng
 * vẫn chạy theo độ dài, không theo bình phương như regex [\s\S]*?<\/thẻ>.
 */
function replaceBlocks(html: string, open: RegExp, close: (tag: string) => RegExp, fn: (inner: string, tag: string) => string): string {
  const next = new Map<string, number>();
  const out: string[] = [];
  let at = 0;
  open.lastIndex = 0;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const tag = m[1].toLowerCase();
    let c = next.get(tag);
    if (c === undefined || (c >= 0 && c < open.lastIndex)) {
      const re = close(tag);
      re.lastIndex = open.lastIndex;
      const found = re.exec(html);
      c = found ? found.index : -1;
      next.set(tag, c);
    }
    if (c < 0) continue;
    const re = close(tag);
    re.lastIndex = c;
    const end = c + re.exec(html)![0].length;
    out.push(html.slice(at, m.index), fn(html.slice(open.lastIndex, c), tag));
    at = end;
    open.lastIndex = end;
  }
  out.push(html.slice(at));
  return out.join("");
}

/**
 * Bỏ các ô trống " | " ở cuối dòng, đi lùi từng ô. Regex /( \| ?)+$/ chạy theo bình phương khi giữa dòng có hàng vạn ô trống
 * rồi mới tới ô có chữ (ô lạc ở cột XFD: 0,8 giây mỗi hàng).
 */
function dropTrailingCells(line: string): string {
  let end = line.length;
  for (;;) {
    if (end >= 3 && line.startsWith(" | ", end - 3)) end -= 3;
    else if (end >= 2 && line.startsWith(" |", end - 2)) end -= 2;
    else return line.slice(0, end);
  }
}

/** Số dấu "<" ">" tối đa trong các giá trị có ngoặc của một thẻ, khi công quét uổng của cả trang đã hết (xem tagEnd). */
const TAG_BRACKETS = 32;
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12;

/**
 * Vị trí ngay sau ">" của thẻ bắt đầu ở i (h[i] là "<"); -1 nếu đó không phải thẻ. Ngoặc chỉ mở giá trị khi đứng ngay sau "="
 * (có thể cách bằng khoảng trắng), như trình duyệt: giá trị trong ngoặc được chứa "<" và ">" (alt="a<b" của ảnh công thức,
 * data-mathml của MathJax 2), còn ngoặc thừa ở chỗ khác (width="10"", title=it's) là ký tự thường. Ngoài ngoặc gặp "<" là không
 * phải thẻ. Ngoặc không đóng: bỏ qua ngoặc, thẻ dừng ở ">" đầu tiên (như "<[^<>]+>").
 * Thẻ đọc được thì phần đã quét không bị quét lại; chỉ lượt thất bại là quét uổng, và số ký tự quét uổng trừ vào budget (của cả
 * trang). Hết budget thì quá TAG_BRACKETS dấu "<" ">" trong ngoặc cũng coi như ngoặc không đóng, nên trang hỏng kiểu gì vẫn tuyến tính.
 */
function tagEnd(h: string, i: number, budget: { left: number }): number {
  const cap = budget.left > 0 ? Infinity : TAG_BRACKETS;
  let brackets = 0;
  let afterEq = false;
  let j = i + 1;
  for (; j < h.length; j++) {
    const c = h.charCodeAt(j);
    if (c === 62) return j + 1; // >
    if (c === 60) break; // <
    if ((c === 34 || c === 39) && afterEq) {
      let k = j + 1;
      for (; k < h.length && h.charCodeAt(k) !== c; k++) {
        const x = h.charCodeAt(k);
        if ((x === 60 || x === 62) && ++brackets > cap) break;
      }
      if (k >= h.length || h.charCodeAt(k) !== c) {
        budget.left -= k - i;
        return plainTagEnd(h, i);
      }
      j = k;
      afterEq = false;
    } else if (c === 61) afterEq = true; // =
    else if (!isSpace(c)) afterEq = false;
  }
  budget.left -= j - i;
  return j < h.length ? -1 : plainTagEnd(h, i);
}
function plainTagEnd(h: string, i: number): number {
  for (let j = i + 1; j < h.length; j++) {
    const c = h.charCodeAt(j);
    if (c === 62) return j + 1;
    if (c === 60) return -1;
  }
  return -1;
}

const TAG_NAME = /[A-Za-z][\w:-]*/y;

/**
 * Một lượt từ trái sang: bỏ chú thích và khối script/style/head (cái nào mở trước thì xét trước: "<!--" trong chuỗi của script
 * không mở chú thích, "<script>" trong chú thích không mở script), mọi thẻ khác viết lại gọn thành <tên> hay </tên>, bỏ thuộc
 * tính. Dấu "<" không mở thẻ (như "a < b") thành "&lt;", để các bước sau chỉ gặp thẻ đã viết gọn. Chú thích hay khối không đóng:
 * bỏ phần mở, giữ chữ phía sau. Vị trí đóng tìm được (hay "không còn") được nhớ, nên không tìm lại từ đầu cho mỗi lần mở.
 */
function markup(h: string): string {
  // Chỉ hạ A–Z (tên thẻ chỉ có các chữ đó): toLowerCase đổi "İ" thành 2 ký tự, làm lệch mọi vị trí dùng để cắt h.
  const lower = h.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  const found = new Map<string, { at: number; end: number } | null>();
  const closing = (key: string, from: number, end: (at: number) => number): { at: number; end: number } | null => {
    const known = found.get(key);
    if (known === null || (known && known.at >= from)) return known;
    for (let at = lower.indexOf(key, from); at >= 0; at = lower.indexOf(key, at + 1)) {
      const e = end(at);
      if (e >= 0) {
        found.set(key, { at, end: e });
        return { at, end: e };
      }
    }
    found.set(key, null);
    return null;
  };
  // "</script" đóng khối khi ngay sau là khoảng trắng, "/" hay ">", như trình duyệt; thẻ đóng dừng ở ">" kế tiếp.
  const closeTagEnd = (name: string) => (at: number) => {
    const c = lower.charCodeAt(at + name.length + 2);
    return c === 62 || c === 47 || isSpace(c) ? plainTagEnd(h, at) : -1;
  };
  // Công quét uổng cho phép của cả trang (xem tagEnd): đủ cho mọi trang đúng chuẩn, vẫn chặn trang hỏng làm chậm theo bình phương.
  const budget = { left: 4 * h.length };
  const out: string[] = [];
  const text = (from: number, to: number) => out.push(h.slice(from, to).replace(/</g, "&lt;"));
  let from = 0;
  let i = h.indexOf("<");
  while (i >= 0) {
    let end = -1;
    let tag = "";
    if (h.startsWith("<!--", i)) {
      // "<!-->" và "<!--->" là chú thích rỗng, như trình duyệt.
      const c = h.startsWith(">", i + 4) ? { end: i + 5 } : h.startsWith("->", i + 4) ? { end: i + 6 } : closing("-->", i + 4, (at) => at + 3);
      end = c ? c.end : tagEnd(h, i, budget);
    } else {
      const close = h[i + 1] === "/";
      TAG_NAME.lastIndex = i + (close ? 2 : 1);
      const name = TAG_NAME.exec(h)?.[0].toLowerCase();
      if (name || h[i + 1] === "!" || h[i + 1] === "?") end = tagEnd(h, i, budget);
      // Thẻ đóng hỏng (</>, </ p>) bỏ tới đúng ">" đầu tiên, kể cả ">" sau =", như trình duyệt: nó không có thuộc tính.
      else if (close) end = plainTagEnd(h, i);
      if (end >= 0 && name && !close && (name === "script" || name === "style" || name === "head")) {
        const c = closing(`</${name}`, end, closeTagEnd(name));
        if (c) end = c.end;
      } else if (end >= 0 && name) tag = close ? `</${name}>` : `<${name}>`;
    }
    if (end < 0) {
      i = h.indexOf("<", i + 1);
      continue;
    }
    text(from, i);
    out.push(tag);
    from = end;
    i = h.indexOf("<", end);
  }
  text(from, h.length);
  return out.join("");
}

/** Chữ trong HTML/XHTML: bỏ script/style, xuống dòng ở thẻ khối, giải mã entity. */
export function htmlToText(html: string): string {
  let h = markup(squeeze(html));
  // Ô bảng: các đoạn trong ô nối bằng dấu cách, ô cách nhau " | ", mỗi hàng một dòng. Thẻ đã viết gọn (markup): <td>, <br>…
  h = replaceBlocks(h, /<(t[dh])>/g, (t) => new RegExp(`</${t}>`, "g"), (c) => `${c.replace(/<\/(p|div|li|h[1-6])>|<br>/g, " ").trim()} | `);
  const text = squeeze(decodeEntities(h
    .replace(/<br>/g, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote|pre)>/g, "\n\n")
    .replace(/<[^<>]*>/g, "")))
    .replace(/[ \t]+\| /g, " | ");
  return text.split("\n").map(dropTrailingCells).join("\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\u00a0/g, " ");
}

/** Gọn dấu cách quanh " | ", bỏ ô trống ở cuối hàng và khoảng trắng đầu, cuối mỗi dòng. */
const tidyRows = (s: string) =>
  s.replace(/[ \t]+\| /g, " | ").split("\n").map((l) => dropTrailingCells(l).trim()).join("\n");

// ——— PDF, Word ———

/**
 * Chữ của PDF. Gần hết các trang chỉ có ảnh (hay dấu chìm, số trang): ocr thì trả rỗng để nơi gọi cho AI đọc ảnh trang như bản
 * scan; không có AI đọc ảnh (PDF trong file nén, bản xem trước của iWork) thì giữ chữ của các trang có chữ, đánh dấu bị cắt.
 */
export async function pdfText(bytes: Uint8Array, ocr = false): Promise<string | { text: string; cut: boolean }> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const pages = (await unpdfText(pdf, { mergePages: false })).text;
  const own = ownPageTexts(pages);
  if (looksScanned(own)) return ocr ? "" : { text: own.filter(Boolean).join("\n\n"), cut: true };
  // Gộp các trang như unpdf (mergePages: true).
  const text = pages.join("\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n");
  const outline = await pdfOutline(pdf).catch(() => "");
  return outline && text.trim() ? withOutline(outline, text) : text;
}

/** Chữ riêng của từng trang PDF (xem ownPageTexts); trang scan là "". */
export async function pdfOwnPages(bytes: Uint8Array): Promise<string[]> {
  return ownPageTexts((await unpdfText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false })).text);
}

/** Dòng số trang, hay dòng dấu chìm của app scan điện thoại ("Scanned by CamScanner", "Scanned with Adobe Scan"…). */
const STAMP_LINE = /^[ \t]*(?:\d{1,4}|(?:scanned|digitized) (?:by|with|using)\b.{0,60}|.{0,40}\b(?:camscanner|adobe scan|microsoft lens|office lens|genius scan|scanbot|vflat)\b.{0,40})[ \t]*$/gimu;

/**
 * Chữ riêng của từng trang: bỏ dòng số trang và dấu chìm quen thuộc (STAMP_LINE), và dòng ngắn lặp lại ở gần như mọi trang (từ 3
 * trang, 90% số trang; bỏ chữ số khi so để "… 1", "… 2" vẫn là một dòng). Trang chỉ có những thứ đó là "": chữ thật nằm trong ảnh.
 */
function ownPageTexts(pages: string[]): string[] {
  const own = pages.map((p) => p.replace(STAMP_LINE, "").trim());
  if (pages.length < 3) return own;
  const norm = own.map((p) => p.replace(/[\d\s]+/g, " ").trim().toLowerCase());
  const counts = new Map<string, number>();
  for (const p of norm) if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
  const [top, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  return top && top.length <= 80 && n >= 0.9 * pages.length ? own.map((p, i) => (norm[i] === top ? "" : p)) : own;
}

/** Bản scan: từ 3/4 số trang trở lên không có chữ riêng (bìa đánh máy và vài trang có chữ không đổi điều đó). */
function looksScanned(own: string[]): boolean {
  return own.length > 0 && own.filter((t) => !t).length >= 0.75 * own.length;
}

type OutlineItem = { title: string; items?: OutlineItem[] };
const OUTLINE_DEPTH = 3;
const OUTLINE_CHARS = 8000;

/** Dấu trang của PDF (tới ba cấp, thụt lề theo cấp), gọn trong 8000 ký tự: mục lục để lập lộ trình cả cuốn. */
async function pdfOutline(pdf: { getOutline(): Promise<OutlineItem[] | null> }): Promise<string> {
  const lines: string[] = [];
  const walk = (items: OutlineItem[] | undefined, depth: number) => {
    for (const it of items ?? []) {
      lines.push(`${"  ".repeat(depth)}- ${it.title.replace(/\s+/g, " ").trim()}`);
      if (depth + 1 < OUTLINE_DEPTH) walk(it.items, depth + 1);
    }
  };
  walk((await pdf.getOutline()) ?? [], 0);
  return fitOutline(lines.join("\n"), OUTLINE_CHARS) ?? "";
}

/** Word (.docx): qua HTML của mammoth để giữ bảng (ô cách " | "); bỏ dữ liệu ảnh và mũi tên quay lại ở chú thích. */
export async function docxText(bytes: Uint8Array): Promise<string> {
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, {
    convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
  });
  return htmlToText(value.replace(/<a href="#(?:footnote|endnote)-ref-[^"]*">[^<]*<\/a>/g, ""));
}

/** Word 97-2003 (.doc, cả .wps của WPS Office): thân bài, khung chữ, chú thích cuối trang và cuối bài. */
export async function docText(bytes: Uint8Array): Promise<string> {
  const doc = await new WordExtractor().extract(Buffer.from(bytes));
  const raw = { filterUnicode: false };
  return [doc.getBody(raw), doc.getTextboxes({ ...raw, includeHeadersAndFooters: false }), doc.getFootnotes(raw), doc.getEndnotes(raw)]
    .filter((t) => t?.trim()).join("\n\n");
}

/**
 * Word 2003 XML và Word "Flat OPC" (.xml): chữ trong các thẻ <w:t>, xuống dòng theo đoạn, ô bảng cách nhau " | ",
 * chú thích cuối trang đặt trong ngoặc ngay tại chỗ.
 */
export function wordXmlText(xml: string): string {
  const out: string[] = [];
  let cell = 0;
  let note = 0;
  const re = /<w:t\b[^>]*>([^<]*)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>|<(\/?)w:(tc|footnote|endnote)\b[^>]*>|<\/w:(p|tr)>/g;
  for (const m of xml.matchAll(re)) {
    if (m[1] !== undefined) out.push(decodeEntities(m[1]));
    else if (m[2]) out.push(m[2] === "tab" ? "\t" : "\n");
    else if (m[4] && m[0].endsWith("/>")) continue; // thẻ tự đóng: không mở ô hay chú thích nào
    else if (m[4] === "tc") {
      if (m[3]) {
        cell--;
        out.push(" | ");
      } else cell++;
    } else if (m[4]) {
      note += m[3] ? -1 : 1;
      out.push(m[3] ? ")" : " (");
    } else out.push(m[5] === "tr" ? "\n" : cell > 0 || note > 0 ? " " : "\n");
  }
  // Chú thích phân cách (Flat OPC có sẵn vài cái rỗng) thành "()": bỏ đi.
  return tidyRows(out.join("").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/\s*\(\)/g, ""));
}

// ——— RTF ———

/** Nhóm RTF chỉ chứa dữ liệu phụ (bảng font, ảnh, thông tin file…), không phải nội dung: bỏ qua cả nhóm. */
const RTF_SKIP = new Set([
  "fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "objdata", "header", "headerl", "headerr", "headerf", "footer",
  "footerl", "footerr", "footerf", "annotation", "atnid", "atnauthor", "xmlnstbl", "listtable", "listoverridetable", "rsidtbl",
  "generator", "datastore", "themedata", "colorschememapping", "latentstyles", "revtbl", "pgdsctbl", "filetbl", "fldinst",
  "bkmkstart", "bkmkend", "shppict", "nonshppict", "sp", "sn", "sv", "docvar", "userprops", "wgrffmtfilter", "mmathPr", "template",
  "xe", "tc", "private", "ftnsep", "ftnsepc", "aftnsep", "aftnsepc", "operator", "company", "pnseclvl", "blipuid",
]);
const RTF_TEXT: Record<string, string> = {
  par: "\n", line: "\n", sect: "\n\n", page: "\n\n", row: "\n", cell: " | ", nestcell: " | ", tab: "\t", emdash: "—", endash: "–",
  bullet: "•", lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", emspace: " ", enspace: " ", qmspace: " ",
};
const CODEPAGE: Record<number, string> = { 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 874: "windows-874", 10000: "macintosh", 65001: "utf-8" };
const decoderFor = (cp: number | null) => {
  const label = cp && cp >= 1250 && cp <= 1258 ? `windows-${cp}` : CODEPAGE[cp ?? 0] ?? "windows-1252";
  try {
    return new TextDecoder(label);
  } catch {
    return new TextDecoder("windows-1252");
  }
};

/** Chữ trong file RTF: theo đúng cách RTF lưu chữ (\uN, \'hh theo bảng mã \ansicpg), bỏ các nhóm không phải nội dung. */
export function rtfText(bytes: Uint8Array): string {
  const s = Buffer.from(bytes).toString("latin1");
  const out: string[] = [];
  const stack: { skip: boolean; uc: number }[] = [];
  let g = { skip: false, uc: 1 };
  let decoder = decoderFor(1252);
  let pending: number[] = [];
  let skipChars = 0;
  let groupStart = false;
  const flush = () => {
    if (pending.length && !g.skip) out.push(decoder.decode(Uint8Array.from(pending)));
    pending = [];
  };
  const emit = (t: string) => {
    flush();
    if (!g.skip) out.push(t);
  };
  const word = /\\([a-zA-Z]{1,32})(-?\d{1,10})? ?/y;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "{") {
      flush();
      stack.push(g);
      g = { ...g };
      groupStart = true;
      i++;
    } else if (c === "}") {
      flush();
      g = stack.pop() ?? g;
      groupStart = false;
      i++;
    } else if (c === "\\") {
      const n = s[i + 1];
      if (n === "'") {
        const b = parseInt(s.slice(i + 2, i + 4), 16);
        i += 4;
        if (skipChars > 0) skipChars--;
        else if (!Number.isNaN(b)) pending.push(b);
        groupStart = false;
        continue;
      }
      if (n === "*") {
        if (groupStart) g.skip = true;
        i += 2;
        continue;
      }
      if (n === "\\" || n === "{" || n === "}") {
        if (skipChars > 0) skipChars--;
        else emit(n);
        i += 2;
        groupStart = false;
        continue;
      }
      if (n === "~" || n === "_" || n === "-" || n === "\n" || n === "\r") {
        emit(n === "~" ? " " : n === "_" ? "-" : n === "-" ? "" : "\n");
        i += 2;
        groupStart = false;
        continue;
      }
      word.lastIndex = i;
      const m = word.exec(s);
      if (!m) {
        i += 2;
        continue;
      }
      i = word.lastIndex;
      const name = m[1];
      const param = m[2] === undefined ? null : Number(m[2]);
      if (groupStart && RTF_SKIP.has(name)) g.skip = true;
      groupStart = false;
      if (name === "bin") {
        i += Math.max(0, param ?? 0);
      } else if (name === "uc") {
        g.uc = param ?? 1;
      } else if (name === "u" && param !== null) {
        emit(String.fromCharCode(param < 0 ? param + 65536 : param));
        skipChars = g.uc;
        continue;
      } else if (name === "ansicpg") {
        flush();
        decoder = decoderFor(param);
      } else if (RTF_TEXT[name] !== undefined) {
        emit(RTF_TEXT[name]);
      }
      skipChars = 0;
    } else if (c === "\r" || c === "\n") {
      i++;
    } else {
      if (skipChars > 0) skipChars--;
      else pending.push(s.charCodeAt(i));
      groupStart = false;
      i++;
    }
  }
  flush();
  return tidyRows(out.join(""));
}

// ——— OpenDocument (odt, odp, odg; cả bản một file XML .fodt/.fodp) ———

/** Đoạn bên trong ô bảng hay chú thích: nối bằng dấu cách thay vì xuống dòng. */
const inline = (xml: string) => xml.replace(/<\/text:(p|h)>/g, " ");

/**
 * Chữ trong phần thân OpenDocument: khoảng trắng gộp như chuẩn ODF, xuống dòng theo đoạn, ô bảng cách " | ", chú thích
 * cuối trang đặt trong ngoặc ngay tại chỗ.
 */
function odfBodyText(xml: string): string {
  return tidyRows(decodeEntities(xml
    .replace(/<office:annotation\b[\s\S]*?<\/office:annotation>/g, "")
    .replace(/<text:tracked-changes\b[\s\S]*?<\/text:tracked-changes>/g, "")
    .replace(/<presentation:notes\b[\s\S]*?<\/presentation:notes>/g, "")
    .replace(/\s+/g, " ")
    .replace(/<text:note\b[\s\S]*?<text:note-body\b[^>]*>([\s\S]*?)<\/text:note-body>\s*<\/text:note>/g, (_, b: string) => ` (${inline(b).trim()})`)
    .replace(/<table:(?:covered-)?table-cell\b[^>]*\/>/g, " | ")
    .replace(/<table:(?:covered-)?table-cell\b[^>]*>([\s\S]*?)<\/table:(?:covered-)?table-cell>/g, (_, c: string) => `${inline(c)} | `)
    .replace(/<text:s\b([^>]*)\/>/g, (_, a: string) => " ".repeat(Math.min(Number(a.match(/text:c="(\d+)"/)?.[1] ?? 1), 200)))
    .replace(/<text:tab\b[^>]*\/>/g, "\t")
    .replace(/<text:line-break\b[^>]*\/>/g, "\n")
    .replace(/<\/text:(p|h)>/g, "\n")
    .replace(/<\/table:table-row>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\(\s+/g, "(").replace(/\s+\)/g, ")")));
}

export async function odfText(bytes: Uint8Array, slides: boolean): Promise<string> {
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const xml = zipped ? await (await openZip(bytes)).text("content.xml") : decodeText(bytes);
  if (!xml) throw new Error("thiếu phần nội dung (content.xml)");
  const body = xml.match(/<office:body\b[^>]*>([\s\S]*)<\/office:body>/)?.[1] ?? xml;
  if (!slides) return odfBodyText(body);
  return [...body.matchAll(/<draw:page\b[^>]*>([\s\S]*?)<\/draw:page>/g)]
    .map((m, i) => `## Slide ${i + 1}\n${odfBodyText(m[1]).trim()}`).join("\n\n");
}

// ——— PowerPoint ———

/** Chữ trong slide: mọi thẻ <a:t>, kể cả khi có thuộc tính (như xml:space="preserve"). */
const xmlText = (xml: string) => [...xml.matchAll(/<a:t\b[^>]*>([^<]*)<\/a:t>/g)].map((m) => htmlToText(m[1])).join(" ");

/** Mỗi đoạn (<a:p>) của slide một dòng, các mẩu chữ trong đoạn nối liền; slide không chia đoạn thì như xmlText. */
function slideText(xml: string): string {
  const paras = [...xml.matchAll(/<a:p(?:\s[^>]*[^/])?>([\s\S]*?)<\/a:p>/g)];
  if (!paras.length) return xmlText(xml);
  return paras
    .map((p) => [...p[1].matchAll(/<a:t\b[^>]*>([^<]*)<\/a:t>|<a:(br|tab)\b[^>]*\/>/g)]
      .map((t) => (t[1] !== undefined ? htmlToText(t[1]) : t[2] === "tab" ? "\t" : "\n")).join(""))
    .filter((l) => l.trim())
    .join("\n");
}

/**
 * Thứ tự slide như người trình bày thấy: danh sách <p:sldId r:id> trong presentation.xml, tra sang file qua
 * presentation.xml.rels (tên slideN.xml không đổi khi kéo đổi chỗ slide). Thiếu hay hỏng thì theo số trong tên file.
 */
async function slideOrder(z: OpenZip): Promise<string[]> {
  const { zip } = z;
  const byName = Object.keys(zip.files)
    .map((f) => ({ f, n: Number(f.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1]) }))
    .filter((x) => x.n)
    .sort((a, b) => a.n - b.n)
    .map((x) => x.f);
  const pres = await z.text("ppt/presentation.xml");
  const rels = await z.text("ppt/_rels/presentation.xml.rels");
  if (!pres || !rels) return byName;
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/\bId="([^"]+)"/)?.[1];
    const t = m[0].match(/\bTarget="([^"]+)"/)?.[1];
    // Đích tương đối với thư mục ppt/ (có thể có "./" hay ".."), hoặc tuyệt đối từ gốc gói.
    if (id && t) target.set(id, posix.normalize(t.startsWith("/") ? t.slice(1) : `ppt/${t}`));
  }
  const ordered = [...new Set([...pres.matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)].map((m) => target.get(m[1])).filter((f): f is string => !!f && !!zip.file(f)))];
  // Slide nào không tra được qua danh sách (quan hệ thiếu hay lạ): vẫn đọc, xếp sau theo tên, không bỏ mất.
  return [...ordered, ...byName.filter((f) => !ordered.includes(f))];
}

export async function pptxText(bytes: Uint8Array): Promise<string> {
  const zip = await openZip(bytes);
  const out: string[] = [];
  for (const [i, f] of (await slideOrder(zip)).entries()) out.push(`## Slide ${i + 1}\n${slideText((await zip.text(f))!)}`);
  return out.join("\n\n");
}

// Mã các bản ghi trong luồng "PowerPoint Document" của file .ppt (theo đặc tả [MS-PPT]).
const RT = {
  Document: 0x03e8, Slide: 0x03ee, SlidePersistAtom: 0x03f3, SlideListWithText: 0x0ff0,
  TextCharsAtom: 0x0fa0, TextBytesAtom: 0x0fa8, PersistDirectoryAtom: 0x1772,
};
type Rec = { type: number; instance: number; container: boolean; start: number; end: number; at: number };

function* records(buf: Buffer, start: number, end: number): Generator<Rec> {
  let p = start;
  while (p + 8 <= end) {
    const head = buf.readUInt16LE(p);
    const len = buf.readUInt32LE(p + 4);
    yield { type: buf.readUInt16LE(p + 2), instance: head >> 4, container: (head & 0xf) === 0xf, start: p + 8, end: Math.min(p + 8 + len, end), at: p };
    p += 8 + len;
  }
}

/** Chữ của một bản ghi chữ (.ppt dùng \r cho xuống đoạn, \v cho xuống dòng), null nếu không phải bản ghi chữ. */
function atomText(buf: Buffer, r: Rec): string | null {
  if (r.type === RT.TextCharsAtom) return buf.toString("utf16le", r.start, r.end);
  if (r.type === RT.TextBytesAtom) return buf.toString("latin1", r.start, r.end);
  return null;
}

/** Mọi chữ trong một bản ghi chứa, kể cả trong hình vẽ (khung chữ của slide). */
function textsIn(buf: Buffer, start: number, end: number, out: string[], depth = 0): string[] {
  if (depth > 40) return out;
  for (const r of records(buf, start, end)) {
    const t = atomText(buf, r);
    if (t !== null) out.push(t);
    else if (r.container) textsIn(buf, r.start, r.end, out, depth + 1);
  }
  return out;
}

const cleanPpt = (t: string) => t.replace(/[\r\v]/g, "\n").replace(/[\u0000-\u0008\u000e-\u001f\ufffc]/g, "").trim();

/**
 * PowerPoint 97-2003 (.ppt, cả .dps của WPS Office): slide theo đúng thứ tự trình chiếu. Chữ trong ô giữ chỗ (tiêu đề,
 * nội dung) nằm ở danh sách slide của Document; chữ trong khung chữ tự vẽ nằm trong chính slide, tìm qua bảng persist.
 */
export function pptText(bytes: Uint8Array): string {
  const cfb = XLSX.CFB.read(Buffer.from(bytes), { type: "buffer" });
  const entry = XLSX.CFB.find(cfb, "PowerPoint Document");
  if (!entry?.content) throw new Error("thiếu phần nội dung slide");
  const buf = Buffer.from(entry.content as Uint8Array);
  const persist = new Map<number, number>();
  const slideAt = new Map<number, Rec>();
  let doc: Rec | null = null;
  for (const r of records(buf, 0, buf.length)) {
    if (r.type === RT.Document) doc = r;
    else if (r.type === RT.Slide) slideAt.set(r.at, r);
    else if (r.type === RT.PersistDirectoryAtom) {
      // Mỗi mục: 20 bit mã persist đầu, 12 bit số lượng, rồi từng vị trí. Bản lưu sau (nằm sau trong luồng) thắng.
      for (let p = r.start; p + 4 <= r.end;) {
        const h = buf.readUInt32LE(p);
        const first = h & 0xfffff;
        const count = h >>> 20;
        p += 4;
        for (let k = 0; k < count && p + 4 <= r.end; k++, p += 4) persist.set(first + k, buf.readUInt32LE(p));
      }
    }
  }
  const slides: { texts: string[]; persistId: number }[] = [];
  if (doc) {
    for (const list of records(buf, doc.start, doc.end)) {
      if (list.type !== RT.SlideListWithText || list.instance !== 0) continue;
      for (const r of records(buf, list.start, list.end)) {
        if (r.type === RT.SlidePersistAtom) slides.push({ texts: [], persistId: buf.readUInt32LE(r.start) });
        else {
          const t = atomText(buf, r);
          if (t !== null && slides.length) slides.at(-1)!.texts.push(t);
        }
      }
    }
  }
  const render = (groups: string[][]) => groups
    .map((texts, i) => `## Slide ${i + 1}\n${[...new Set(texts.map(cleanPpt).filter((t) => t && t !== "*"))].join("\n")}`)
    .join("\n\n");
  if (slides.length) {
    return render(slides.map((s) => {
      const rec = slideAt.get(persist.get(s.persistId) ?? -1);
      return rec ? [...s.texts, ...textsIn(buf, rec.start, rec.end, [])] : s.texts;
    }));
  }
  // Không có danh sách slide (file lạ): lấy slide theo thứ tự trong luồng.
  return render([...slideAt.values()].map((r) => textsIn(buf, r.start, r.end, [])));
}

// ——— Bảng tính (xlsx, xlsm, xlsb, xls, ods, fods, Numbers, Excel XML…) ———

const SHEET_ROWS = 20_000;

/**
 * Mỗi trang tính một mục "## tên", mỗi hàng một dòng, các ô cách nhau " | " (giữ đúng vị trí cột, bỏ hàng trống). Chỉ lấy
 * SHEET_ROWS hàng đầu; cut: có trang dài hơn và đã bị cắt.
 */
export function sheetText(bytes: Uint8Array): { text: string; cut: boolean } {
  // dateNF: ngày theo định dạng mặc định của Excel hiện yyyy-mm-dd (rõ nghĩa), thay vì m/d/yy kiểu Mỹ. Đọc dư một hàng làm mốc:
  // hàng đó có dữ liệu là bị cắt, kể cả khi file không khai vùng (thiếu <dimension>, SheetJS không có "!fullref").
  const wb = XLSX.read(Buffer.from(bytes), { type: "buffer", dense: true, sheetRows: SHEET_ROWS + 1, cellHTML: false, cellFormula: false, dateNF: "yyyy-mm-dd" });
  let cut = false;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const data = ws["!data"];
    // Vùng gốc (khai trong file) dài hơn phần đọc: bị cắt, kể cả khi quanh hàng SHEET_ROWS toàn hàng trống. Trừ vùng khai tới
    // hàng cuối của định dạng (A1:A1048576, hay 65536 với xls): thường là khai cho có, chỉ tin hàng mốc.
    const full = ws["!fullref"] ? XLSX.utils.decode_range(ws["!fullref"]).e.r : -1;
    if ((data?.length ?? 0) > SHEET_ROWS || (full > SHEET_ROWS && full !== 1_048_575 && full !== 65_535)) cut = true;
    if (data && data.length > SHEET_ROWS) data.length = SHEET_ROWS;
    if (ws["!ref"]) {
      const r = XLSX.utils.decode_range(ws["!ref"]);
      r.e.r = Math.min(r.e.r, SHEET_ROWS - 1);
      // ODS: SheetJS điền đủ ô lặp (number-columns-repeated) nhưng chỉ tính ô đầu vào vùng, nên nới vùng theo dữ liệu thật.
      for (const row of data ?? []) if (row && row.length - 1 > r.e.c) r.e.c = row.length - 1;
      ws["!ref"] = XLSX.utils.encode_range(r);
    }
  }
  return { text: sheetLines(wb), cut };
}

/**
 * Nối các ô của một hàng bằng " | ". Ô không có chữ được bỏ qua, nên khoảng trống từ 200 ô viết gọn thành " | … | ":
 * ô lạc ở cột XFD trên nhiều hàng làm mỗi hàng dài 49.000 ký tự, ăn hết trần chữ hoặc làm hết bộ nhớ.
 */
function rowText(r: unknown[]): string {
  let out = "";
  let last = -1;
  r.forEach((c, i) => {
    const t = String(c ?? "").replace(/\s+/g, " ").trim();
    if (!t) return; // forEach chỉ bỏ qua lỗ; công thức trả về "" hay ô chỉ có dấu cách cũng là ô trống
    const n = last < 0 ? i : i - last; // số " | " đứng trước ô này
    out += (n > 200 ? " | … | " : " | ".repeat(n)) + t;
    last = i;
  });
  return out;
}

function sheetLines(wb: XLSX.WorkBook): string {
  return wb.SheetNames.map((name) => {
    // Không defval: ô trống thành lỗ trong mảng, nên hàng chỉ dài tới ô có chữ cuối cùng. defval: "" tạo đủ ô trống theo bề
    // rộng của cả trang cho mọi hàng: một hàng kẻ kín 16.384 cột (hay một ô lạc ở cột XFD) với 20.000 hàng là 327 triệu ô.
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: false, blankrows: false });
    const lines = rows.map((r) => dropTrailingCells(rowText(r)).trim()).filter((l) => l.replace(/[\s|]/g, ""));
    return lines.length ? `## ${name}\n${lines.join("\n")}` : "";
  }).filter(Boolean).join("\n\n");
}

// ——— Sách, notebook, XPS, Pages/Keynote ———

export async function epubText(bytes: Uint8Array): Promise<string> {
  const z = await openZip(bytes);
  const container = await z.text("META-INF/container.xml");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  const opf = opfPath ? await z.text(opfPath) : undefined;
  if (!opfPath || !opf) throw new Error("thiếu mục lục (OPF)");
  const baseDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const href = new Map([...opf.matchAll(/<item\b[^>]*>/g)].map((m) => [m[0].match(/id="([^"]+)"/)?.[1], m[0].match(/href="([^"]+)"/)?.[1]]));
  const out: string[] = [];
  for (const m of opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)) {
    const h = href.get(m[1]);
    // href hỏng (%zz…) thì bỏ qua chương đó, không làm hỏng cả file.
    let path: string | null = null;
    try { path = h ? baseDir + decodeURIComponent(h) : null; } catch { path = null; }
    const file = path ? z.zip.file(path) : null;
    if (file) out.push(htmlToText((await z.text(file))!).trim());
  }
  return out.filter(Boolean).join("\n\n");
}

export function notebookText(raw: string): string {
  const nb = JSON.parse(raw) as { cells?: { cell_type: string; source: string | string[]; outputs?: { text?: string | string[]; data?: Record<string, string | string[]> }[] }[]; metadata?: { kernelspec?: { language?: string } } };
  const lang = nb.metadata?.kernelspec?.language ?? "";
  const join = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join("") : (v ?? ""));
  return (nb.cells ?? []).map((c) => {
    const src = join(c.source).trim();
    if (c.cell_type !== "code") return src;
    const outs = (c.outputs ?? []).map((o) => join(o.text ?? o.data?.["text/plain"])).filter((t) => t.trim()).join("\n").trim();
    return `\`\`\`${lang}\n${src}\n\`\`\`${outs ? `\nKết quả:\n${outs}` : ""}`;
  }).filter(Boolean).join("\n\n");
}

/** XPS/OXPS (máy in "Microsoft XPS Document Writer"): chữ của từng trang lấy từ thuộc tính UnicodeString. */
export async function xpsText(bytes: Uint8Array): Promise<string> {
  const zip = await openZip(bytes);
  const pages = zip.zip.file(/\.fpage$/i).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const out: string[] = [];
  for (const [i, p] of pages.entries()) {
    const runs = [...(await zip.text(p))!.matchAll(/<Glyphs\b[^>]*\sUnicodeString="([^"]*)"/g)].map((m) => decodeEntities(m[1]).replace(/^\{\}/, ""));
    out.push(`## Trang ${i + 1}\n${runs.join("\n")}`);
  }
  return out.join("\n\n");
}

/** Pages/Keynote: app đọc được bản xem trước PDF đi kèm (nếu file có); bản mới chỉ có ảnh xem trước thì báo cách xuất. */
export async function iworkText(bytes: Uint8Array): Promise<string | { text: string; cut: boolean }> {
  const preview = await (await openZip(bytes)).bytes("QuickLook/Preview.pdf");
  if (preview) return pdfText(preview);
  throw new Error("file Pages/Keynote đời mới lưu nội dung ở dạng riêng của Apple. Hãy mở file rồi xuất sang PDF hoặc Word/PowerPoint");
}

// ——— Email và trang web lưu một file ———

/** Email Outlook (.msg): tiêu đề, người gửi, người nhận và nội dung (chữ thường, không có thì từ bản HTML). */
export function msgText(bytes: Uint8Array): string {
  const cfb = XLSX.CFB.read(Buffer.from(bytes), { type: "buffer" });
  const paths = (cfb.FullPaths as string[]).map((p) => p.replace(/^[^/]*\//, ""));
  const stream = (name: string) => {
    const i = paths.indexOf(name);
    const c = i < 0 ? null : (cfb.FileIndex[i] as { content?: Uint8Array }).content;
    return c?.length ? Buffer.from(c) : null;
  };
  const prop = (id: string) => {
    const u = stream(`__substg1.0_${id}001F`);
    if (u) return u.toString("utf16le").replace(/\0+$/, "");
    const a = stream(`__substg1.0_${id}001E`);
    return a ? decodeText(a).replace(/\0+$/, "") : "";
  };
  const html = stream("__substg1.0_10130102");
  const body = prop("1000") || (html ? htmlToText(decodeText(html)) : "");
  const head = [["Tiêu đề", prop("0037")], ["Người gửi", prop("0C1A")], ["Gửi tới", prop("0E04")]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
  return [head.join("\n"), body].filter(Boolean).join("\n\n");
}

type MimePart = { headers: Record<string, string>; body: string };

function mimePart(raw: string): MimePart {
  const cut = raw.search(/\r?\n\r?\n/);
  const head = cut < 0 ? raw : raw.slice(0, cut);
  const headers: Record<string, string> = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const m = line.match(/^([\w-]+):\s*(.*)$/);
    if (m) headers[m[1].toLowerCase()] ??= m[2];
  }
  return { headers, body: cut < 0 ? "" : raw.slice(cut).replace(/^\r?\n\r?\n/, "") };
}

function quotedPrintable(s: string): Uint8Array {
  const src = s.replace(/=\r?\n/g, "");
  const out: number[] = [];
  const enc = new TextEncoder();
  for (let i = 0; i < src.length; i++) {
    const hex = src.slice(i + 1, i + 3);
    if (src[i] === "=" && /^[0-9a-f]{2}$/i.test(hex)) {
      out.push(parseInt(hex, 16));
      i += 2;
    } else {
      const code = src.charCodeAt(i);
      if (code < 128) out.push(code);
      else out.push(...enc.encode(src[i]));
    }
  }
  return Uint8Array.from(out);
}

const decodeWith = (charset: string | undefined, bytes: Uint8Array) => {
  try {
    return new TextDecoder(charset || "utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decodeText(bytes);
  }
};

function mimeBody(p: MimePart): string {
  const cte = (p.headers["content-transfer-encoding"] ?? "").trim().toLowerCase();
  const charset = p.headers["content-type"]?.match(/charset="?([^";\s]+)"?/i)?.[1];
  if (cte === "base64") return decodeWith(charset, Buffer.from(p.body.replace(/\s+/g, ""), "base64"));
  if (cte === "quoted-printable") return decodeWith(charset, quotedPrintable(p.body));
  return p.body;
}

/** Tiêu đề email mã hóa kiểu =?utf-8?B?…?= hay =?utf-8?Q?…?=. */
function mimeWords(s: string): string {
  return s.replace(/\?=\s+=\?/g, "?==?").replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs: string, enc: string, data: string) =>
    decodeWith(cs, enc.toLowerCase() === "b" ? Buffer.from(data, "base64") : quotedPrintable(data.replace(/_/g, " "))));
}

function mimeWalk(raw: string, found: { html: string[]; plain: string[] }, depth = 0): void {
  const p = mimePart(raw);
  const type = (p.headers["content-type"] ?? "text/plain").toLowerCase();
  if (type.startsWith("multipart/") && depth < 6) {
    const boundary = p.headers["content-type"].match(/boundary="?([^";]+)"?/i)?.[1];
    if (!boundary) return;
    for (const piece of p.body.split(`--${boundary}`).slice(1)) {
      if (!piece.startsWith("--")) mimeWalk(piece.replace(/^\r?\n/, ""), found, depth + 1);
    }
  } else if (/attachment/i.test(p.headers["content-disposition"] ?? "")) {
    return;
  } else if (type.startsWith("text/html")) found.html.push(mimeBody(p));
  else if (type.startsWith("text/plain")) found.plain.push(mimeBody(p));
}

/** Email (.eml) và trang web lưu một file (.mht/.mhtml, kể cả file .doc thực ra là MHT): lấy phần chữ hoặc HTML. */
export function mimeText(raw: string): string {
  const top = mimePart(raw);
  const found = { html: [] as string[], plain: [] as string[] };
  mimeWalk(raw, found);
  // Trang web lưu một file (multipart/related) thì phần HTML là nội dung chính; email thì ưu tiên bản chữ thường.
  const webPage = /multipart\/related/i.test(top.headers["content-type"] ?? "");
  const html = found.html.map(htmlToText).join("\n\n");
  const plain = found.plain.join("\n\n");
  const body = webPage ? html || plain : plain.trim() ? plain : html;
  const head = webPage ? [] : [["Tiêu đề", top.headers.subject], ["Người gửi", top.headers.from], ["Ngày", top.headers.date]]
    .filter(([, v]) => v).map(([k, v]) => `${k}: ${mimeWords(v!)}`);
  return [head.join("\n"), body].filter(Boolean).join("\n\n");
}
