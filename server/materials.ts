// Tài liệu người học tải lên: nhận dạng định dạng theo nội dung (formats.ts), lấy chữ ngay trong app (parsers.ts,
// archive.ts), rồi chọn đoạn liên quan để đưa vào prompt. Ảnh thì reader.ts nhờ AI chép.
import { MAX_MATERIALS_PER_SESSION, codeLang } from "../shared/filetypes";
import type { MaterialMeta } from "../shared/schemas";
import { tokenizeVi } from "../shared/graph";
import { type ArchiveContents, checkZipSize, MAX_SHARED_STRINGS_BYTES, MAX_SHEET_BYTES, sevenZipEntries, zipEntries } from "./archive";
import { type Detected, MaterialError, decodeText, detectFormat } from "./formats";
import {
  docText, docxText, epubText, htmlToText, iworkText, mimeText, msgText, notebookText, odfText, pdfText, pptText, pptxText, rtfText,
  sheetText, wordXmlText, xpsText,
} from "./parsers";
import { fitOutline, splitOutline } from "./outline";

export { MaterialError, decodeText, detectFormat, htmlToText };
// Sách dày cả nghìn trang (khoảng 1,7 triệu ký tự) vẫn vào trọn: prompt chỉ nhận các đoạn được chọn, không nhận cả cuốn.
export const MAX_MATERIAL_CHARS = 2_000_000;
export const MAX_MATERIAL_BYTES = 20 * 1024 * 1024;
export { MAX_MATERIALS_PER_SESSION };

/** File nén lồng trong file nén (như .tar trong .gz) chỉ mở thêm một tầng. */
const MAX_ARCHIVE_DEPTH = 1;

/** ocr: nơi gọi cho AI đọc ảnh trang được (reader.ts): PDF gần như chỉ có ảnh thì trả "không lấy được chữ" để nó đọc như bản scan. */
export type ExtractOptions = { signal?: AbortSignal; detected?: Detected; ocr?: boolean };
type Extracted = { kind: MaterialMeta["kind"]; text: string; truncated: boolean };
type Part = { name: string; text: string };

/** Chữ của từng tài liệu trong file nén (trừ ảnh); file nén lồng thì lấy luôn các file bên trong, tên ghép đường dẫn. */
async function archiveParts(name: string, bytes: Uint8Array, det: Detected, depth: number, signal?: AbortSignal): Promise<{ parts: Part[]; skipped: string[]; cut: boolean }> {
  const { entries, skipped }: ArchiveContents = det.format === "zip" ? await zipEntries(bytes) : await sevenZipEntries(bytes, name);
  const parts: Part[] = [];
  let size = 0;
  // Một tài liệu bên trong bị cắt (bảng tính quá số hàng đọc): cả file nén là bị cắt.
  let cut = false;
  for (const e of entries) {
    signal?.throwIfAborted();
    if (size > MAX_MATERIAL_CHARS) {
      skipped.push(e.name);
      continue;
    }
    try {
      const inner = await detectFormat(e.name, e.data);
      // Ảnh và âm thanh/video trong file nén không được đọc: mỗi cái tốn một lượt AI hoặc vài phút chép lời.
      if (inner.kind === "image" || inner.format === "media") throw new Error("ảnh hoặc âm thanh/video");
      if (inner.kind === "archive") {
        if (depth >= MAX_ARCHIVE_DEPTH) throw new Error("nén lồng nhiều tầng");
        const sub = await archiveParts(e.name, e.data, inner, depth + 1, signal);
        parts.push(...sub.parts.map((p) => ({ name: `${e.name}/${p.name}`, text: p.text })));
        skipped.push(...sub.skipped.map((n) => `${e.name}/${n}`));
        size += sub.parts.reduce((n, p) => n + p.text.length, 0);
        cut ||= sub.cut;
      } else {
        const r = await extractText(e.name, e.data, { signal, detected: inner });
        parts.push({ name: e.name, text: r.text });
        size += r.text.length;
        cut ||= r.truncated;
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      skipped.push(e.name);
    }
  }
  return { parts, skipped, cut };
}

/** File nén: mỗi tài liệu bên trong một mục cấp 1 có đường dẫn làm tiêu đề, cuối cùng là danh sách file không đọc. */
async function archiveText(name: string, bytes: Uint8Array, det: Detected, signal?: AbortSignal): Promise<{ text: string; cut: boolean }> {
  const { parts, skipped, cut } = await archiveParts(name, bytes, det, 0, signal);
  if (!parts.length) {
    const list = skipped.slice(0, 10).join(", ");
    throw new Error(skipped.length ? `không có tài liệu nào đọc được bên trong (${list}${skipped.length > 10 ? ", …" : ""})` : "file nén trống");
  }
  const out = parts.map((p) => `# ${p.name}\n${p.text}`);
  if (skipped.length) out.push(`(Không đọc: ${skipped.slice(0, 20).join(", ")}${skipped.length > 20 ? ", …" : ""})`);
  return { text: out.join("\n\n"), cut };
}

/** Chữ lấy được; cut: trình đọc đã tự bỏ bớt phần sau (bảng tính quá số hàng đọc). */
async function parse(name: string, bytes: Uint8Array, det: Detected, signal?: AbortSignal, ocr = false): Promise<string | { text: string; cut: boolean }> {
  switch (det.format) {
    case "pdf": return pdfText(bytes, ocr);
    // mammoth và SheetJS tự giải nén trọn mọi phần vào bộ nhớ: kiểm cỡ giải nén thật trước (chống bom nén).
    case "docx": await checkZipSize(bytes); return docxText(bytes);
    case "doc": return docText(bytes);
    case "rtf": return rtfText(bytes);
    case "odt": return odfText(bytes, false);
    case "odp": return odfText(bytes, true);
    case "word-xml": return wordXmlText(decodeText(bytes));
    case "xps": return xpsText(bytes);
    case "sheet":
      if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
        await checkZipSize(bytes, MAX_SHEET_BYTES, { except: /^xl\/(worksheets|chartsheets|media|embeddings|pivotCache|pivotTables|model|drawings|charts|printerSettings)\/|^content\.xml$/i, types: /sharedStrings/i, max: MAX_SHARED_STRINGS_BYTES, why: "bảng tính có quá nhiều chữ, hãy tách nhỏ file" });
      }
      return sheetText(bytes);
    case "pptx": return pptxText(bytes);
    case "ppt": return pptText(bytes);
    case "iwork": return iworkText(bytes);
    case "msg": return msgText(bytes);
    case "epub": return epubText(bytes);
    case "html": return htmlToText(decodeText(bytes));
    case "mime":
    case "eml": return mimeText(decodeText(bytes));
    case "notebook": return notebookText(decodeText(bytes));
    case "code": return `\`\`\`${codeLang(name)}\n${decodeText(bytes).trimEnd()}\n\`\`\``;
    case "zip":
    case "archive": return archiveText(name, bytes, det, signal);
    default: return decodeText(bytes);
  }
}

/**
 * Lấy chữ từ một tài liệu, mọi định dạng app đọc được (ảnh thì không: ảnh cần AI chép, xem reader.ts). Định dạng xác
 * định theo nội dung file, không theo đuôi.
 */
export async function extractText(name: string, bytes: Uint8Array, opts: ExtractOptions = {}): Promise<Extracted> {
  const det = opts.detected ?? await detectFormat(name, bytes);
  if (det.kind === "image") throw new MaterialError(`${name} là ảnh, cần AI chép lại thành chữ.`);
  if (det.format === "media") throw new MaterialError(`${name} là âm thanh/video, cần chép lời.`);
  let raw: string;
  let cut = false;
  try {
    const out = await parse(name, bytes, det, opts.signal, opts.ocr);
    if (typeof out === "string") raw = out;
    else ({ text: raw, cut } = out);
  } catch (e) {
    if (e instanceof MaterialError || (e as Error).name === "AbortError") throw e;
    throw new MaterialError(`Không đọc được ${det.label} ${name}: ${(e as Error).message ?? e}`.replace(/\s+/g, " "));
  }
  // NFC: chữ Việt dựng sẵn. Bảng mã cũ (Windows-1258) và file từ macOS dùng dấu tổ hợp, làm lệch việc tìm đoạn liên quan.
  const text = raw.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new MaterialError(`Không lấy được chữ từ ${name}.`);
  const long = text.length > MAX_MATERIAL_CHARS;
  return { kind: det.kind, text: long ? text.slice(0, MAX_MATERIAL_CHARS) : text, truncated: long || cut };
}

const CHUNK = 1200;
/** Dòng mục lục có chấm dẫn tới số trang: "34 Hash functions . . . . . 470". */
const LEADER = /(?:\. ?){6,}\s*\d+/g;
const tokens = tokenizeVi;

type Chunk = { mat: number; idx: number; text: string; score: number };

function chunksOf(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const para of text.split(/\n\s*\n/)) {
    const pieces = para.length > CHUNK ? para.match(new RegExp(`[\\s\\S]{1,${CHUNK}}`, "g")) ?? [] : [para];
    for (const p of pieces) {
      if (cur && cur.length + 2 + p.length > CHUNK) {
        out.push(cur);
        cur = p;
      } else cur = cur ? `${cur}\n\n${p}` : p;
    }
  }
  if (cur) out.push(cur);
  return out;
}

function render(materials: { meta: MaterialMeta }[], picked: Chunk[]): string {
  const parts: string[] = [];
  materials.forEach((m, mi) => {
    const mine = picked.filter((c) => c.mat === mi).sort((a, b) => a.idx - b.idx);
    if (!mine.length) return;
    let body = "";
    mine.forEach((c, i) => {
      if (i === 0) body = c.idx > 0 ? `[…]\n\n${c.text}` : c.text;
      else body += c.idx === mine[i - 1].idx + 1 ? `\n\n${c.text}` : `\n\n[…]\n\n${c.text}`;
    });
    parts.push(`### ${m.meta.name}\n${body}`);
  });
  return parts.join("\n\n");
}

/** Chọn các đoạn liên quan tới truy vấn, trong ngân sách ký tự, giữ thứ tự tài liệu. */
export function selectExcerpts(materials: { meta: MaterialMeta; text: string }[], query: string, budget: number): string {
  const usable = materials.filter((m) => m.text.trim());
  if (!usable.length) return "";
  const whole = usable.map((m) => `### ${m.meta.name}\n${m.text}`).join("\n\n");
  if (whole.length <= budget) return whole;

  const terms = new Set(tokens(query));
  const all: Chunk[] = [];
  const counts: Map<string, number>[] = [];
  const df = new Map<string, number>();
  usable.forEach((m, mat) => chunksOf(splitOutline(m.text).body).forEach((text, idx) => {
    const tf = new Map<string, number>();
    // Trang mục lục in trong sách khớp tên mọi chương nhưng không dạy gì: không chấm điểm.
    if ((text.match(LEADER) ?? []).length < 3) for (const t of tokens(text)) if (terms.has(t)) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    counts.push(tf);
    all.push({ mat, idx, text, score: 0 });
  }));
  // Kiểu BM25: từ có ở hầu hết các đoạn (như "register" trong sách hợp ngữ) gần như không được điểm, từ hiếm quyết định;
  // một từ lặp nhiều lần trong đoạn được thêm điểm nhưng có trần, để không lấn các từ khác của truy vấn.
  const idf = (t: string) => Math.log(1 + all.length / df.get(t)!);
  all.forEach((c, i) => {
    for (const [t, n] of counts[i]) c.score += idf(t) * (n * 2.2) / (n + 1.2);
  });
  const anyScore = all.some((c) => c.score > 0);
  const order = (anyScore ? all.filter((c) => c.score > 0) : all)
    .slice()
    .sort((a, b) => b.score - a.score || a.mat - b.mat || a.idx - b.idx);
  // Cộng dồn độ dài theo cận trên (mỗi đoạn tính cả dấu "[…]" ngăn cách, mỗi tài liệu tính tiêu đề một lần)
  // thay vì dựng lại cả chuỗi cho mỗi đoạn: O(n) chứ không O(n²) khi kho môn có hàng nghìn đoạn.
  const picked: Chunk[] = [];
  const headed = new Set<number>();
  const GAP = "\n\n[…]\n\n".length;
  let size = 0;
  for (const c of order) {
    const head = headed.has(c.mat) ? 0 : `### ${usable[c.mat].meta.name}\n`.length + 2;
    const cost = head + GAP + c.text.length;
    if (size + cost > budget) continue;
    size += cost;
    headed.add(c.mat);
    picked.push(c);
  }
  return render(usable, picked);
}

/**
 * Như selectExcerpts, thêm mục lục của từng tài liệu (tối đa một phần ba ngân sách) để việc lập lộ trình thấy cả cuốn,
 * không chỉ các đoạn khớp mục tiêu.
 */
export function excerptsWithOutline(materials: { meta: MaterialMeta; text: string }[], query: string, budget: number): string {
  const usable = materials.filter((m) => m.text.trim());
  if (usable.reduce((n, m) => n + m.meta.name.length + m.text.length + 6, 0) <= budget) return selectExcerpts(usable, query, budget);
  const outlines: string[] = [];
  let left = Math.floor(budget / 3);
  for (const m of usable) {
    const { outline } = splitOutline(m.text);
    if (!outline) continue;
    const head = `### Mục lục: ${m.meta.name}\n`;
    const body = fitOutline(outline, left - head.length);
    if (!body) break;
    outlines.push(head + body);
    left -= head.length + body.length + 2;
  }
  const toc = outlines.join("\n\n");
  const rest = selectExcerpts(usable, query, budget - toc.length - (toc ? 2 : 0));
  return [toc, rest].filter(Boolean).join("\n\n");
}
