// Tài liệu người học tải lên: lấy chữ từ file và chọn đoạn liên quan để đưa vào prompt.
import mammoth from "mammoth";
import JSZip from "jszip";
import { extname } from "node:path";
import { extractText as pdfText, getDocumentProxy } from "unpdf";
import { ACCEPTED_EXTENSIONS, MAX_MATERIALS_PER_SESSION, codeLang, fileKind } from "../shared/filetypes";
import type { MaterialMeta } from "../shared/schemas";
import { tokenizeVi } from "../shared/graph";

export class MaterialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MaterialError";
  }
}

export const MAX_MATERIAL_CHARS = 400_000;
export const MAX_MATERIAL_BYTES = 20 * 1024 * 1024;
export { ACCEPTED_EXTENSIONS, MAX_MATERIALS_PER_SESSION };

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Chữ trong HTML/XHTML: bỏ script/style, xuống dòng ở thẻ khối, giải mã entity. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote|pre)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
      const cp = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      // Số ngoài dải Unicode (trang viết hỏng) thì để nguyên: String.fromCodePoint sẽ ném lỗi và làm hỏng cả file.
      return cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\u00a0/g, " ");
}

/** Chữ trong slide: mọi thẻ <a:t>, kể cả khi có thuộc tính (như xml:space="preserve"). */
const xmlText = (xml: string) => [...xml.matchAll(/<a:t\b[^>]*>([^<]*)<\/a:t>/g)].map((m) => htmlToText(m[1])).join(" ");

async function pptxText(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const slides = Object.keys(zip.files)
    .map((f) => ({ f, n: Number(f.match(/^ppt\/slides\/slide(\d+)\.xml$/)?.[1]) }))
    .filter((x) => x.n)
    .sort((a, b) => a.n - b.n);
  const out: string[] = [];
  for (const s of slides) out.push(`## Slide ${s.n}\n${xmlText(await zip.file(s.f)!.async("string"))}`);
  return out.join("\n\n");
}

async function epubText(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  const opf = opfPath ? await zip.file(opfPath)?.async("string") : undefined;
  if (!opfPath || !opf) throw new Error("thiếu mục lục (OPF)");
  const baseDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const href = new Map([...opf.matchAll(/<item\b[^>]*>/g)].map((m) => [m[0].match(/id="([^"]+)"/)?.[1], m[0].match(/href="([^"]+)"/)?.[1]]));
  const out: string[] = [];
  for (const m of opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)) {
    const h = href.get(m[1]);
    // href hỏng (%zz…) thì bỏ qua chương đó, không làm hỏng cả file.
    let path: string | null = null;
    try { path = h ? baseDir + decodeURIComponent(h) : null; } catch { path = null; }
    const file = path ? zip.file(path) : null;
    if (file) out.push(htmlToText(await file.async("string")).trim());
  }
  return out.filter(Boolean).join("\n\n");
}

function notebookText(raw: string): string {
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

const decode = (bytes: Uint8Array) => new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");

export async function extractText(name: string, bytes: Uint8Array): Promise<{ kind: MaterialMeta["kind"]; text: string; truncated: boolean }> {
  const ext = extname(name).toLowerCase();
  const kind = fileKind(name);
  if (!kind || kind === "image" || kind === "scan") {
    throw new MaterialError(`Chưa hỗ trợ loại file ${ext || "(không có đuôi)"}.`);
  }
  const label = { pdf: "PDF", docx: "Word", slides: "PowerPoint", ebook: "EPUB", notebook: "notebook" } as Record<string, string>;
  let raw: string;
  try {
    if (kind === "pdf") raw = (await pdfText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text as string;
    else if (kind === "docx") raw = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    else if (kind === "slides") raw = await pptxText(bytes);
    else if (kind === "ebook") raw = await epubText(bytes);
    else if (kind === "notebook") raw = notebookText(decode(bytes));
    else if (kind === "web") raw = htmlToText(decode(bytes));
    else if (kind === "code") raw = `\`\`\`${codeLang(name)}\n${decode(bytes).trimEnd()}\n\`\`\``;
    else raw = decode(bytes);
  } catch (e) {
    throw new MaterialError(`Không đọc được file ${label[kind] ?? ""} ${name}: ${(e as Error).message ?? e}`.replace(/\s+/g, " "));
  }
  const text = raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new MaterialError(`Không lấy được chữ từ ${name}.`);
  const truncated = text.length > MAX_MATERIAL_CHARS;
  return { kind, text: truncated ? text.slice(0, MAX_MATERIAL_CHARS) : text, truncated };
}

const CHUNK = 1200;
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
  usable.forEach((m, mat) => chunksOf(m.text).forEach((text, idx) => {
    let score = 0;
    for (const t of tokens(text)) if (terms.has(t)) score++;
    all.push({ mat, idx, text, score });
  }));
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
