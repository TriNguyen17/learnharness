// Chọn những khung hình đáng đọc trong video (lúc slide hay bảng đổi), rồi nhờ vai "Đọc ảnh" chép chữ trên đó theo lô.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import type { UsageEntry } from "../../shared/schemas";
import { framesPrompt } from "../agents/prompts";
import { runStructured } from "../engines/structured";
import { readJson, writeJsonAtomic } from "../store/files";
import type { ReaderDeps } from "../reader";
import { hms } from "./transcript";

/** Số khung hình tối đa đọc trong một video, và số khung mỗi lần gọi AI. */
export const MAX_FRAMES = 30;
export const FRAMES_PER_CALL = 6;
/** Hai khung được giữ cách nhau ít nhất chừng này. */
export const MIN_GAP_MS = 5000;
/** Một điểm ảnh "đổi rõ" khi lệch quá mức này (thang 0–255)… */
const PIXEL_DIFF = 40;
/** …và khung là cảnh mới khi tỉ lệ điểm đổi rõ so với khung giữ trước đó đạt mức này (đổi vài chữ trên slide là đủ). */
export const CHANGE_RATIO = 0.0003;

export type Sample = { tMs: number; pixels: Uint8Array };

/**
 * Bộ chọn khung theo thứ tự thời gian: khung đầu, rồi mỗi lần hình đổi rõ so với khung giữ gần nhất (cách ít nhất
 * MIN_GAP_MS). Chỉ giữ điểm ảnh của khung giữ gần nhất. near(t): khung lúc t còn quá sát khung đã giữ, khỏi đọc ảnh.
 */
function chooser() {
  let last: Uint8Array | null = null;
  let lastT = -Infinity;
  const near = (tMs: number) => !!last && tMs - lastT < MIN_GAP_MS;
  const take = (s: Sample): boolean => {
    if (near(s.tMs)) return false;
    if (last) {
      const n = Math.min(s.pixels.length, last.length);
      let changed = 0;
      for (let i = 0; i < n; i++) if (Math.abs(s.pixels[i] - last[i]) > PIXEL_DIFF) changed++;
      if (!n || changed / n < CHANGE_RATIO) return false;
    }
    last = s.pixels;
    lastT = s.tMs;
    return true;
  };
  return { near, take };
}

/** Quá `max` khung (video quay người nói, hình đổi liên tục) thì lấy rải đều theo thời gian. */
const spread = (kept: number[], max: number) => (kept.length <= max ? kept : Array.from({ length: max }, (_, i) => kept[Math.round((i * (kept.length - 1)) / (max - 1))]));

/** Mốc thời gian đáng đọc trong các khung mẫu đã có điểm ảnh. */
export function pickFrames(samples: Sample[], max = MAX_FRAMES): number[] {
  const { take } = chooser();
  return spread(samples.filter(take).map((s) => s.tMs), max);
}

/**
 * Như pickFrames, đọc từng khung mẫu nhỏ (file JPEG xám) lúc cần: video dài có hàng chục nghìn khung mẫu, đọc hết vào bộ nhớ
 * trước thì tốn hàng trăm MB.
 */
export async function pickFrameFiles(frames: { tMs: number; path: string }[], max = MAX_FRAMES): Promise<number[]> {
  const { near, take } = chooser();
  const kept: number[] = [];
  for (const f of frames) {
    if (near(f.tMs)) continue;
    const pixels = await sharp(f.path).greyscale().raw().toBuffer().catch(() => null);
    if (pixels && take({ tMs: f.tMs, pixels: new Uint8Array(pixels) })) kept.push(f.tMs);
  }
  return spread(kept, max);
}

const FrameTexts = z.strictObject({ frames: z.array(z.strictObject({ index: z.number().int(), text: z.string() })) });
export type FrameText = { tMs: number; text: string };

/** Cộng dồn lượt dùng của nhiều lần gọi thành một mục. */
function addUsage(a: UsageEntry | null, b: UsageEntry): UsageEntry {
  if (!a) return b;
  return { ...a, input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, durationMs: a.durationMs + b.durationMs };
}

/**
 * Chép chữ trên các khung hình (JPEG đầy đủ), mỗi lần gọi FRAMES_PER_CALL ảnh. Dùng engine/model của vai "reader". Lô đã
 * đọc (cùng ảnh, cùng lời dặn) lấy lại từ bộ nhớ đệm, không tốn token lần nữa.
 */
export async function readFrames(
  name: string,
  frames: { tMs: number; path: string }[],
  d: ReaderDeps & { onProgress?: (done: number, total: number) => void },
): Promise<{ texts: FrameText[]; usage: UsageEntry | null }> {
  const settings = await d.loadSettings();
  const ref = settings.roles.reader;
  const system = await framesPrompt();
  const texts: FrameText[] = [];
  let usage: UsageEntry | null = null;
  for (let start = 0; start < frames.length; start += FRAMES_PER_CALL) {
    d.signal?.throwIfAborted();
    d.onProgress?.(start, frames.length);
    const batch = frames.slice(start, start + FRAMES_PER_CALL);
    const images = await Promise.all(batch.map((f) => readFile(f.path)));
    // Khóa gồm engine và model: khung hình do engine demo hay model khác chép không bị dùng lại.
    const key = createHash("sha1").update(d.engineFor(ref).id).update("\0").update(ref.model ?? "").update("\0").update(system);
    for (const img of images) key.update(img);
    const cachePath = d.cacheDir ? join(d.cacheDir, `khung-${key.digest("hex")}.json`) : null;
    let out = cachePath ? await readJson(cachePath, FrameTexts).catch(() => null) : null;
    // Bản lưu từ trước khi có kiểm tra chặt (trùng hay thiếu ảnh) thì bỏ, đọc lại.
    if (out && frameIndexErrors(out.frames, batch.length).length) out = null;
    if (!out) {
      const engine = d.engineFor(ref);
      const where = batch.map((f, i) => `ảnh ${i + 1} lúc ${hms(f.tMs)}`).join(", ");
      const res = await runStructured(engine, {
        role: "reader", expect: "read", system,
        prompt: `Đây là ${batch.length} khung hình trong video "${name}", theo thứ tự: ${where}. Chép chữ trên từng khung.`,
        attachments: images.map((img) => ({ mediaType: "image/jpeg", data: img.toString("base64") })),
        model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal,
        meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
      }, FrameTexts, (o) => frameIndexErrors(o.frames, batch.length));
      out = res.output;
      usage = addUsage(usage, { at: new Date().toISOString(), role: "reader", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage });
      if (cachePath) await writeJsonAtomic(cachePath, out).catch(() => {});
    }
    for (const f of out.frames) {
      const text = f.text.trim();
      if (text) texts.push({ tMs: batch[f.index - 1].tMs, text });
    }
  }
  d.onProgress?.(frames.length, frames.length);
  return { texts: texts.sort((a, b) => a.tMs - b.tMs), usage };
}

/** Mỗi ảnh 1..n đúng một mục: index trùng thì chữ của một ảnh bị gắn sang giờ của ảnh khác. */
export function frameIndexErrors(frames: { index: number }[], n: number): string[] {
  const errs = frames.filter((f) => f.index < 1 || f.index > n).map((f) => `index ${f.index} nằm ngoài 1–${n}.`);
  const seen = new Set<number>();
  for (const f of frames) {
    if (seen.has(f.index)) errs.push(`index ${f.index} xuất hiện hơn một lần: mỗi ảnh đúng một mục.`);
    seen.add(f.index);
  }
  const missing = Array.from({ length: n }, (_, i) => i + 1).filter((i) => !seen.has(i));
  if (missing.length) errs.push(`Thiếu mục cho ảnh ${missing.join(", ")}: cần đúng một mục cho mỗi ảnh (chữ rỗng nếu ảnh không có chữ).`);
  return errs;
}
