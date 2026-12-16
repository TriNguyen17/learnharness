// Nhận dạng định dạng tài liệu theo nội dung file (chữ ký đầu file, cấu trúc bên trong), không tin đuôi file: file .doc
// thực ra là trang web, .xls thực ra là bảng HTML, file không đuôi… vẫn được đọc đúng. Đuôi file chỉ để phân biệt các
// loại cùng là chữ thuần (code, notebook…) và để báo lỗi dễ hiểu khi nội dung không nhận ra được.
import { openZip } from "./archive";
import { extname } from "node:path";
import * as XLSX from "xlsx";
import { type MaterialKind, fileKind, isAccepted, unsupportedReason } from "../shared/filetypes";

export class MaterialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MaterialError";
  }
}

/** Cách đọc một file: mỗi giá trị ứng với một bộ đọc trong materials.ts (ảnh thì reader.ts nhờ AI chép). */
export type Format =
  | "pdf" | "docx" | "doc" | "rtf" | "odt" | "odp" | "word-xml" | "xps" | "sheet" | "pptx" | "ppt" | "iwork" | "msg"
  | "epub" | "html" | "mime" | "eml" | "notebook" | "code" | "text" | "zip" | "archive" | "media"
  | "png" | "jpeg" | "gif" | "webp" | "bmp" | "tiff" | "heic" | "avif";

/** Kết quả nhận dạng: loại hiện cho người học, cách đọc, và tên định dạng dùng trong thông báo. */
export type Detected = { kind: MaterialKind; format: Format; label: string };

const KIND_OF: Record<Format, MaterialKind> = {
  pdf: "pdf", docx: "docx", doc: "document", rtf: "document", odt: "document", "word-xml": "document", xps: "document",
  iwork: "document", odp: "slides", pptx: "slides", ppt: "slides", sheet: "sheet", msg: "text", epub: "ebook",
  html: "web", mime: "web", eml: "text", notebook: "notebook", code: "code", text: "text", zip: "archive", archive: "archive",
  // Âm thanh hay video còn tùy file có luồng hình không: ffmpeg xem lúc chép lời (server/media).
  media: "video",
  png: "image", jpeg: "image", gif: "image", webp: "image", bmp: "image", tiff: "image", heic: "image", avif: "image",
};
const found = (format: Format, label: string): Detected => ({ kind: KIND_OF[format], format, label });

// ——— Chữ thuần ———

/**
 * UTF-16 không có BOM: cứ hai byte có một byte 0 ở cùng một phía (xét 4 KB đầu), và giải mã ra chữ đọc được (không có
 * ký tự điều khiển, ký tự lỗi), để file nhị phân có nhiều byte 0 không bị nhận nhầm.
 */
function utf16Guess(bytes: Uint8Array): "utf-16le" | "utf-16be" | null {
  const n = Math.min(bytes.length, 4096) & ~1;
  if (n < 8) return null;
  let evenZero = 0;
  let oddZero = 0;
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) evenZero++;
    if (bytes[i + 1] === 0) oddZero++;
  }
  const half = n / 2;
  const enc = oddZero > half * 0.4 && evenZero < half * 0.05 ? "utf-16le" : evenZero > half * 0.4 && oddZero < half * 0.05 ? "utf-16be" : null;
  if (!enc) return null;
  const sample = new TextDecoder(enc).decode(bytes.subarray(0, n));
  let bad = 0;
  for (const ch of sample) {
    const c = ch.codePointAt(0)!;
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0xfffd || (c >= 0xe000 && c <= 0xf8ff)) bad++;
  }
  return bad / sample.length < 0.01 ? enc : null;
}

/**
 * Chữ từ bytes: UTF-8 (bỏ BOM), UTF-16 (có hoặc không có BOM); không phải UTF-8 hợp lệ thì coi là Windows-1258 (bảng
 * mã tiếng Việt của Word/Notepad đời cũ) để không ra chữ lỗi.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  const utf16 = utf16Guess(bytes);
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    return new TextDecoder("windows-1258").decode(bytes);
  }
}

/** File có phải chữ thuần không: không có byte 0 (trừ UTF-16), rất ít ký tự điều khiển (xét 64 KB đầu). */
export function looksLikeText(bytes: Uint8Array): boolean {
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff) || utf16Guess(bytes)) return true;
  const n = Math.min(bytes.length, 65_536);
  let control = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) control++;
  }
  return n > 0 && control / n < 0.005;
}

/**
 * Phân loại chữ thuần. Đuôi quen của chữ (.md, .txt, .csv, code, notebook, .html…) thì đọc theo đuôi, vì nội dung
 * không phân biệt được markdown với văn bản thường. Đuôi lạ, không đuôi, hay đuôi của định dạng nhị phân (.doc, .xls
 * thực ra là trang web, email…) thì đoán theo nội dung.
 */
function textFormat(name: string, bytes: Uint8Array): Detected {
  const head = decodeText(bytes.subarray(0, 8192)).replace(/^\uFEFF/, "");
  const lead = head.trimStart();
  if (lead.startsWith("{\\rtf")) return found("rtf", "RTF");
  const byExt = fileKind(name);
  if (byExt === "code") return found("code", "code");
  if (byExt === "notebook") return found("notebook", "notebook");
  if (byExt === "web") return found("html", "trang web");
  if (byExt === "text" && extname(name).toLowerCase() !== ".xml") return found("text", "văn bản");
  const lower = lead.toLowerCase();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<(!doctype html|html|head|body|meta|table|div|style|title)\b/.test(lower)) return found("html", "trang web");
  if (lower.startsWith("<")) {
    if (/<office:document[\s>]/.test(lower)) {
      const mime = lower.match(/office:mimetype="application\/vnd\.oasis\.opendocument\.([a-z]+)/)?.[1] ?? "text";
      if (mime === "spreadsheet") return found("sheet", "bảng tính OpenDocument");
      return mime === "presentation" || mime === "graphics" ? found("odp", "slide OpenDocument") : found("odt", "văn bản OpenDocument");
    }
    if (/progid="excel\.sheet"|urn:schemas-microsoft-com:office:spreadsheet/.test(lower)) return found("sheet", "bảng tính Excel XML");
    if (/progid="word\.document"|<w:worddocument\b|<pkg:package\b/.test(lower)) return found("word-xml", "Word XML");
    if (/<html\b/.test(lower)) return found("html", "trang web");
  }
  // Thư điện tử và trang web lưu một file (.eml, .mht): khối tiêu đề "Tên: giá trị" rồi một dòng trống.
  const headers = head.split(/\r?\n\r?\n/, 1)[0];
  if (/^[a-z][\w-]*:/i.test(lead) && /^(mime-version|content-type):/im.test(headers)) {
    return /^(from|subject|received|to):/im.test(headers) ? found("eml", "email") : found("mime", "trang web lưu một file (MHT)");
  }
  if (lead.startsWith("{") && /"nbformat"\s*:/.test(head)) return found("notebook", "notebook");
  return found("text", "văn bản");
}

// ——— Bên trong file nén zip (Office mới, OpenDocument, EPUB, iWork, XPS) ———

async function zipFormat(bytes: Uint8Array): Promise<Detected> {
  const z = await openZip(bytes).catch(() => null);
  // JSZip không mở được (zip hỏng, chia phần…): để 7-Zip thử như một file nén thường.
  if (!z) return found("archive", "file nén");
  const { zip } = z;
  // Chỉ đọc vài file nhỏ để nhận dạng: có trần, file khai một đằng giải nén một nẻo thì coi như không có.
  const small = (p: string) => z.text(p, 1024 * 1024).catch(() => null);
  const has = (p: string) => zip.file(p) !== null;
  if (has("word/document.xml")) return found("docx", "Word");
  if (has("ppt/presentation.xml") || zip.file(/^ppt\/slides\/slide\d+\.xml$/).length) return found("pptx", "PowerPoint");
  if (has("xl/workbook.xml") || has("xl/workbook.bin")) return found("sheet", "Excel");
  const mime = (await small("mimetype"))?.trim() ?? "";
  // Có công cụ tạo EPUB bỏ sót file mimetype, nhưng mục lục META-INF/container.xml thì EPUB nào cũng có.
  if (mime === "application/epub+zip" || (!mime && has("META-INF/container.xml") && /\.opf"/.test((await small("META-INF/container.xml")) ?? ""))) {
    return found("epub", "EPUB");
  }
  const odf = mime.match(/^application\/vnd\.(?:oasis\.opendocument|sun\.xml)\.([a-z]+)/)?.[1];
  if (odf) {
    if (odf === "spreadsheet" || odf === "calc") return found("sheet", "bảng tính OpenDocument");
    if (/^(presentation|graphics|impress|draw)$/.test(odf)) return found("odp", "slide OpenDocument");
    return found("odt", "văn bản OpenDocument");
  }
  if (has("Index/CalculationEngine.iwa")) return found("sheet", "Numbers");
  if (has("Index/Document.iwa") || has("index.xml") || has("index.apxl") || has("QuickLook/Preview.pdf")) return found("iwork", "Pages/Keynote");
  if (has("FixedDocumentSequence.fdseq") || zip.file(/^Documents\/[^/]+\/Pages\/[^/]+\.fpage$/).length) return found("xps", "XPS");
  if (has("[Content_Types].xml") && zip.file(/^word\//).length) return found("docx", "Word");
  return found("zip", "file nén zip");
}

// ——— Bên trong file Office đời cũ (khuôn OLE2: doc, xls, ppt, msg…) ———

function oleFormat(bytes: Uint8Array): Detected | string {
  let names: Set<string>;
  try {
    const cfb = XLSX.CFB.read(Buffer.from(bytes), { type: "buffer" });
    names = new Set((cfb.FileIndex as { name: string }[]).map((f) => f.name));
  } catch {
    return "file Office đời cũ bị hỏng";
  }
  if (names.has("WordDocument")) return found("doc", "Word 97-2003");
  if (names.has("Workbook") || names.has("Book") || names.has("WORKBOOK")) return found("sheet", "Excel 97-2003");
  if (names.has("PowerPoint Document")) return found("ppt", "PowerPoint 97-2003");
  if (names.has("EncryptedPackage") || names.has("EncryptionInfo")) return "file Office có đặt mật khẩu. Hãy mở file, bỏ mật khẩu rồi lưu lại";
  if ([...names].some((n) => n.startsWith("__substg1.0_"))) return found("msg", "email Outlook");
  if (names.has("VisioDocument")) return "bản vẽ Visio. Hãy xuất sang PDF";
  if (names.has("Quill")) return "file Publisher. Hãy xuất sang PDF";
  return "file Office đời cũ (Works, Publisher…) app chưa đọc được. Hãy lưu sang .docx hoặc PDF";
}

// ——— Chữ ký đầu file ———

const at = (bytes: Uint8Array, sig: number[] | string, offset = 0) =>
  [...(typeof sig === "string" ? [...sig].map((c) => c.charCodeAt(0)) : sig)].every((b, i) => bytes[offset + i] === b);
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

const MEDIA = found("media", "âm thanh/video");

/**
 * Nhận dạng các định dạng nhị phân theo chữ ký; trả chuỗi khi biết đó là loại app không đọc (lý do). `text`: nội dung
 * trông như chữ thuần. Chữ ký toàn chữ cái (ID3, FLV, BZh…) chỉ tính khi nội dung không phải chữ, để một văn bản tình
 * cờ mở đầu bằng mấy chữ đó không bị nhận nhầm.
 */
async function binaryFormat(bytes: Uint8Array, text: boolean): Promise<Detected | string | null> {
  const bin = !text;
  if (at(bytes, "%PDF-")) return found("pdf", "PDF");
  if (at(bytes, [0x89, 0x50, 0x4e, 0x47])) return found("png", "ảnh PNG");
  if (at(bytes, [0xff, 0xd8, 0xff])) return found("jpeg", "ảnh JPEG");
  if (bin && (at(bytes, "GIF87a") || at(bytes, "GIF89a"))) return found("gif", "ảnh GIF");
  if (at(bytes, "RIFF") && at(bytes, "WEBP", 8)) return found("webp", "ảnh WebP");
  // "BM" kèm kích thước phần đầu hợp lệ (có byte 0, nên chữ thường như "BMW…" không khớp).
  if (at(bytes, "BM") && [12, 40, 52, 56, 64, 108, 124].includes(bytes[14] | (bytes[15] << 8))) return found("bmp", "ảnh BMP");
  if (at(bytes, [0x49, 0x49, 0x2a, 0x00]) || at(bytes, [0x4d, 0x4d, 0x00, 0x2a])) return found("tiff", "ảnh TIFF");
  if (at(bytes, "ftyp", 4)) {
    const size = (bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3];
    const brands = [ascii(bytes, 8, 12), ...Array.from({ length: Math.max(0, Math.min(size, 64) - 16) / 4 }, (_, i) => ascii(bytes, 16 + i * 4, 20 + i * 4))];
    if (brands.some((b) => b === "avif" || b === "avis")) return found("avif", "ảnh AVIF");
    if (brands.some((b) => /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(b))) return found("heic", "ảnh HEIC");
    return MEDIA;
  }
  if (at(bytes, "PK\x03\x04") || at(bytes, "PK\x05\x06")) return zipFormat(bytes);
  if (at(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return oleFormat(bytes);
  if (at(bytes, "Rar!\x1a\x07") || at(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) || at(bytes, [0x1f, 0x8b]) || at(bytes, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]) ||
    (bin && ((at(bytes, "BZh") && bytes[3] >= 0x31 && bytes[3] <= 0x39) || at(bytes, "MSCF") || at(bytes, "ustar", 257)))) return found("archive", "file nén");
  if (at(bytes, [0xff, 0x57, 0x50, 0x43])) return "file WordPerfect. Hãy lưu sang .docx hoặc PDF";
  if (!bin) return null;
  if (at(bytes, "AT&TFORM")) return "sách DjVu. Hãy chuyển sang PDF (ví dụ bằng Calibre)";
  if (at(bytes, "BOOKMOBI", 60) || at(bytes, "TEXtREAd", 60)) return "sách Kindle (MOBI/AZW). Hãy chuyển sang EPUB hoặc PDF (ví dụ bằng Calibre)";
  if (at(bytes, "8BPS")) return "file Photoshop. Hãy xuất sang PNG hoặc JPG";
  if (at(bytes, "ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) || at(bytes, "fLaC") || at(bytes, "OggS") ||
    (at(bytes, "RIFF") && (at(bytes, "WAVE", 8) || at(bytes, "AVI ", 8))) || at(bytes, [0x1a, 0x45, 0xdf, 0xa3]) ||
    at(bytes, [0x30, 0x26, 0xb2, 0x75]) || at(bytes, "FLV") || at(bytes, [0x00, 0x00, 0x01, 0xba]) || at(bytes, "#!AMR") ||
    (at(bytes, "FORM") && (at(bytes, "AIFF", 8) || at(bytes, "AIFC", 8))) || at(bytes, "caff") ||
    (bytes[0] === 0x47 && bytes[188] === 0x47 && bytes[376] === 0x47)) return MEDIA;
  if (at(bytes, "\x7fELF") || at(bytes, "MZ")) return "chương trình, không phải tài liệu";
  if (at(bytes, "SQLite format 3\0")) return "cơ sở dữ liệu, không phải tài liệu";
  // Chuẩn PDF cho phép vài byte rác trước "%PDF-" (trong 1 KB đầu). Xét sau mọi chữ ký khác: zip không nén hay tar có PDF là
  // file đầu tiên cũng chứa "%PDF-" trong 1 KB đầu. File chữ nhắc tới "%PDF-" thì không tính (đã trả null ở trên).
  if (ascii(bytes, 0, 1024).includes("%PDF-")) return found("pdf", "PDF");
  return null;
}

/**
 * Xác định định dạng của một file theo nội dung. Ném MaterialError khi đó là loại app không đọc (nói rõ cách xử lý)
 * hoặc không nhận ra.
 */
export async function detectFormat(name: string, bytes: Uint8Array): Promise<Detected> {
  const ext = extname(name).toLowerCase();
  if (!isAccepted(name)) throw new MaterialError(`${name} không phải tài liệu (loại ${ext || "không đuôi"}).`);
  if (!bytes.length) throw new MaterialError(`${name} là file rỗng.`);
  const text = looksLikeText(bytes);
  const bin = await binaryFormat(bytes, text);
  if (typeof bin === "string") throw new MaterialError(`${name} là ${bin}.`);
  if (bin) return bin;
  if (text) return textFormat(name, bytes);
  // Đuôi âm thanh/video mà chữ ký lạ (định dạng hiếm): để ffmpeg thử, nó nhận được rất nhiều loại.
  const byExt = fileKind(name);
  if (byExt === "audio" || byExt === "video") return { ...MEDIA, kind: byExt };
  const reason = unsupportedReason(name);
  throw new MaterialError(reason ? `${name}: ${reason}` : `Không nhận ra định dạng của ${name}. Hãy lưu lại sang PDF, Word hoặc văn bản thường rồi gửi lại.`);
}
