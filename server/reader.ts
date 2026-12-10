// Đọc tài liệu: file chữ lấy chữ ngay trên máy; ảnh và PDF scan nhờ Claude chép lại một lần.
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { extOf, fileKind } from "../shared/filetypes";
import type { ModelRef, Settings, UsageEntry } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";
import { MAX_MATERIAL_CHARS, MaterialError, extractText } from "./materials";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_SCAN_PAGES = 20;
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

export type ReadMaterial = { name: string; kind: ReturnType<typeof fileKind> & string; text: string; truncated: boolean; usage: UsageEntry | null };
export type ReaderDeps = { loadSettings: () => Promise<Settings>; engineFor: (ref: ModelRef) => Engine; signal?: AbortSignal };

const Transcript = z.strictObject({ text: z.string() });

async function transcribe(name: string, file: { mediaType: string; data: string }, note: string, d: ReaderDeps): Promise<{ text: string; usage: UsageEntry }> {
  const settings = await d.loadSettings();
  const ref = settings.roles.reader;
  const engine = d.engineFor(ref);
  const res = await runStructured(engine, {
    role: "reader", expect: "read", system: await buildSystemPrompt("reader", []),
    prompt: `Chép lại nội dung của file "${name}".${note}`, attachments: [file],
    model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal,
    meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, Transcript, (o) => (o.text.trim() ? [] : ["`text` đang trống."]));
  const usage: UsageEntry = { at: new Date().toISOString(), role: "reader", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage };
  return { text: res.output.text.trim(), usage };
}

/** Một file người học thả vào: trả chữ để lưu làm tài liệu, kèm lượt dùng Claude nếu có. */
export async function readMaterial(name: string, bytes: Uint8Array, d: ReaderDeps): Promise<ReadMaterial> {
  const kind = fileKind(name);
  if (kind === "image") {
    if (bytes.length > MAX_IMAGE_BYTES) throw new MaterialError(`Ảnh ${name} lớn hơn 5 MB.`);
    const r = await transcribe(name, { mediaType: MIME[extOf(name)], data: Buffer.from(bytes).toString("base64") }, "", d);
    return { name, kind: "image", text: r.text.slice(0, MAX_MATERIAL_CHARS), truncated: false, usage: r.usage };
  }
  try {
    const r = await extractText(name, bytes);
    return { name, ...r, usage: null };
  } catch (e) {
    if (kind !== "pdf" || !(e instanceof MaterialError) || !/Không lấy được chữ/.test(e.message)) throw e;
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
  const r = await transcribe(name, { mediaType: "application/pdf", data: Buffer.from(send).toString("base64") }, note, d);
  return { name, kind: "scan", text: r.text.slice(0, MAX_MATERIAL_CHARS), truncated: total > MAX_SCAN_PAGES, usage: r.usage };
}
