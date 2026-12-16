// Đọc tài liệu: định dạng xác định theo nội dung; tài liệu có chữ thì lấy chữ ngay trong app; ảnh và PDF scan nhờ Claude
// chép lại một lần (ảnh Claude không nhận thì đổi sang JPEG trước, xem image.ts).
import { createHash } from "node:crypto";
import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import type { MaterialKind } from "../shared/filetypes";
import type { ModelRef, Settings, UsageEntry } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";
import { prepareImage } from "./image";
import { MAX_MATERIAL_CHARS, MaterialError, detectFormat, extractText } from "./materials";
import { pdfOwnPages } from "./parsers";
import { readJson, writeJsonAtomic } from "./store/files";

export const MAX_SCAN_PAGES = 20;

export type ReadMaterial = { name: string; kind: MaterialKind; text: string; truncated: boolean; usage: UsageEntry | null };
export type ReaderDeps = {
  loadSettings: () => Promise<Settings>; engineFor: (ref: ModelRef) => Engine; signal?: AbortSignal;
  /** Thư mục lưu chữ đã chép theo mã băm của file: thả lại đúng file đó (ví dụ thử lại sau lỗi) thì không tốn token lần nữa. */
  cacheDir?: string;
};

const MAX_CACHE = 300;

/** Vai đọc ảnh lúc này: engine, model, mức suy nghĩ và prompt hệ thống (người học sửa được trong Cài đặt). */
type Reader = { ref: ModelRef; engine: Engine; system: string };

async function readerNow(d: ReaderDeps): Promise<Reader> {
  const ref = (await d.loadSettings()).roles.reader;
  return { ref, engine: d.engineFor(ref), system: await buildSystemPrompt("reader", []) };
}

/**
 * Chép một file (ảnh/PDF scan) có dùng bộ nhớ đệm theo sha1 của file người học thả vào (`source`). Lần trùng thì usage là null.
 * Không băm phần gửi đi: bản cắt 20 trang đầu do pdf-lib tạo mang giờ tạo file, nên mỗi lần cắt ra bytes khác nhau.
 * Khóa gồm cả engine, model và prompt hệ thống: chữ do engine demo chép, hay chép theo prompt cũ, không bị dùng lại.
 */
async function transcribeCached(name: string, file: { mediaType: string; data: string }, source: Uint8Array, note: string, d: ReaderDeps): Promise<{ text: string; usage: UsageEntry | null }> {
  const reader = await readerNow(d);
  if (!d.cacheDir) return transcribe(name, file, note, d, reader);
  const key = createHash("sha1").update(reader.engine.id).update("\0").update(reader.ref.model ?? "").update("\0").update(reader.system)
    .update(file.mediaType).update(Buffer.from(source).toString("base64")).update(note).digest("hex");
  const path = join(d.cacheDir, `${key}.json`);
  const hit = await readJson(path, Transcript).catch(() => null);
  if (hit) return { text: hit.text, usage: null };
  const r = await transcribe(name, file, note, d, reader);
  await writeJsonAtomic(path, { text: r.text }).catch(() => {});
  // Giữ bộ nhớ đệm gọn: chỉ giữ MAX_CACHE file mới nhất.
  const names = (await readdir(d.cacheDir).catch(() => [] as string[])).filter((n) => n.endsWith(".json"));
  if (names.length > MAX_CACHE) {
    const aged = await Promise.all(names.map(async (n) => ({ n, t: (await stat(join(d.cacheDir!, n)).catch(() => null))?.mtimeMs ?? 0 })));
    for (const { n } of aged.sort((a, b) => a.t - b.t).slice(0, names.length - MAX_CACHE)) await rm(join(d.cacheDir, n), { force: true });
  }
  return r;
}

const Transcript = z.strictObject({ text: z.string() });

async function transcribe(name: string, file: { mediaType: string; data: string }, note: string, d: ReaderDeps, { ref, engine, system }: Reader): Promise<{ text: string; usage: UsageEntry }> {
  const res = await runStructured(engine, {
    role: "reader", expect: "read", system,
    prompt: `Chép lại nội dung của file "${name}".${note}`, attachments: [file],
    model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal,
    meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, Transcript, (o) => (o.text.trim() ? [] : ["`text` đang trống."]));
  const usage: UsageEntry = { at: new Date().toISOString(), role: "reader", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage };
  return { text: res.output.text.trim(), usage };
}

const base64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

/** Một file người học thả vào: trả chữ để lưu làm tài liệu, kèm lượt dùng Claude nếu có. */
export async function readMaterial(name: string, bytes: Uint8Array, d: ReaderDeps): Promise<ReadMaterial> {
  const det = await detectFormat(name, bytes);
  if (det.kind === "image") {
    let img: Awaited<ReturnType<typeof prepareImage>>;
    try {
      img = await prepareImage(bytes, det.format, MAX_SCAN_PAGES);
    } catch (e) {
      throw new MaterialError(`Không đọc được ${det.label} ${name}: ${(e as Error).message}`);
    }
    if (img.type === "pdf") {
      // TIFF nhiều trang (bản scan): gửi như một PDF scan gồm các trang đầu.
      const note = img.total > img.pages ? ` Đây là ${img.pages} trang đầu của bản scan ${img.total} trang.` : ` Đây là bản scan ${img.total} trang.`;
      const r = await transcribeCached(name, { mediaType: "application/pdf", data: base64(img.data) }, bytes, note, d);
      return { name, kind: "image", text: r.text.slice(0, MAX_MATERIAL_CHARS), truncated: img.total > img.pages, usage: r.usage };
    }
    const r = await transcribeCached(name, { mediaType: img.mediaType, data: base64(img.data) }, bytes, "", d);
    return { name, kind: "image", text: r.text.slice(0, MAX_MATERIAL_CHARS), truncated: false, usage: r.usage };
  }
  try {
    const r = await extractText(name, bytes, { signal: d.signal, detected: det, ocr: true });
    return { name, ...r, usage: null };
  } catch (e) {
    if (det.format !== "pdf" || !(e instanceof MaterialError) || !/Không lấy được chữ/.test(e.message)) throw e;
  }
  // PDF không có lớp chữ: coi là bản scan, chỉ gửi những trang đầu cho Claude.
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
  } catch (err) {
    throw new MaterialError(`Không đọc được file PDF ${name}: ${(err as Error).message}`);
  }
  const total = pdf.getPageCount();
  let send = bytes;
  if (total > MAX_SCAN_PAGES) {
    const part = await PDFDocument.create();
    for (const p of await part.copyPages(pdf, Array.from({ length: MAX_SCAN_PAGES }, (_, i) => i))) part.addPage(p);
    send = await part.save();
  }
  const note = total > MAX_SCAN_PAGES ? ` Đây là ${MAX_SCAN_PAGES} trang đầu của bản scan ${total} trang.` : ` Đây là bản scan ${total} trang.`;
  const r = await transcribeCached(name, { mediaType: "application/pdf", data: Buffer.from(send).toString("base64") }, bytes, note, d);
  // Trang sau phần gửi đi mà có chữ thật (bản scan kèm vài trang đánh máy ở cuối): lấy chữ đó, không bỏ.
  const own = total > MAX_SCAN_PAGES ? await pdfOwnPages(bytes).catch(() => [] as string[]) : [];
  const rest = own.slice(MAX_SCAN_PAGES).flatMap((t, i) => (t ? [`### Trang ${MAX_SCAN_PAGES + i + 1}\n${t}`] : []));
  const text = rest.length ? `${r.text}\n\n## Chữ có sẵn trong các trang sau trang ${MAX_SCAN_PAGES}\n\n${rest.join("\n\n")}` : r.text;
  // Bị cắt: còn trang sau phần gửi đi mà chỉ có ảnh (hay không đọc được chữ của các trang đó).
  const lost = total > MAX_SCAN_PAGES && (own.length < total || own.slice(MAX_SCAN_PAGES).some((t) => !t));
  return { name, kind: "scan", text: text.slice(0, MAX_MATERIAL_CHARS), truncated: lost || text.length > MAX_MATERIAL_CHARS, usage: r.usage };
}
