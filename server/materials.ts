// Tài liệu người học tải lên: lấy chữ từ file và chọn đoạn liên quan để đưa vào prompt.
import mammoth from "mammoth";
import { extname } from "node:path";
import { extractText as pdfText, getDocumentProxy } from "unpdf";
import type { MaterialMeta } from "../shared/schemas";

export class MaterialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MaterialError";
  }
}

export const MAX_MATERIAL_CHARS = 400_000;
export const MAX_MATERIAL_BYTES = 20 * 1024 * 1024;
export const MAX_MATERIALS_PER_SESSION = 10;
export const ACCEPTED_EXTENSIONS = [".txt", ".md", ".markdown", ".pdf", ".docx"];

export async function extractText(name: string, bytes: Uint8Array): Promise<{ kind: MaterialMeta["kind"]; text: string; truncated: boolean }> {
  const ext = extname(name).toLowerCase();
  let kind: MaterialMeta["kind"];
  let raw: string;
  if (ext === ".txt" || ext === ".md" || ext === ".markdown") {
    kind = "text";
    raw = new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
  } else if (ext === ".pdf") {
    kind = "pdf";
    try {
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      raw = (await pdfText(pdf, { mergePages: true })).text as string;
    } catch (e) {
      throw new MaterialError(`Không đọc được file PDF ${name}: ${(e as Error).message ?? e}`);
    }
  } else if (ext === ".docx") {
    kind = "docx";
    try {
      raw = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    } catch (e) {
      throw new MaterialError(`Không đọc được file Word ${name}: ${(e as Error).message ?? e}`);
    }
  } else {
    throw new MaterialError(`Chưa hỗ trợ loại file ${ext || "(không có đuôi)"}. Dùng .txt, .md, .pdf hoặc .docx.`);
  }
  const text = raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new MaterialError(`Không lấy được chữ từ ${name}. PDF dạng ảnh scan chưa được hỗ trợ.`);
  const truncated = text.length > MAX_MATERIAL_CHARS;
  return { kind, text: truncated ? text.slice(0, MAX_MATERIAL_CHARS) : text, truncated };
}

const CHUNK = 1200;
const tokens = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length >= 2);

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
  const picked: Chunk[] = [];
  for (const c of order) {
    if (render(usable, [...picked, c]).length <= budget) picked.push(c);
  }
  return render(usable, picked);
}
