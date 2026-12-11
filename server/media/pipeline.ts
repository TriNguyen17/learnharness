// Một file âm thanh/video thành tài liệu chữ: đo file, tách tiếng, chép lời bằng Whisper trên máy, tìm slide và nhờ AI đọc
// chữ trên đó, rồi ghép theo dòng thời gian.
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { MAX_MEDIA_MINUTES } from "../../shared/filetypes";
import type { UsageEntry } from "../../shared/schemas";
import { MAX_MATERIAL_CHARS, MaterialError } from "../materials";
import type { MaterialInput } from "../orchestrator";
import type { ReaderDeps } from "../reader";
import { extractAudio, frameAt, probe, sampleFrames } from "./ffmpeg";
import { loadSamples, pickFrames, readFrames } from "./frames";
import { buildTranscript, type ScreenText, type Segment } from "./transcript";

/** Các bước của một job, theo thứ tự chạy. */
export type MediaStage = "queued" | "model" | "audio" | "transcribing" | "frames" | "reading" | "done" | "error" | "canceled";
/** Báo tiến độ: bước, phần đã xong (0–1, null khi không đo được) và nhãn tiếng Việt để hiện. */
export type MediaReport = (stage: MediaStage, progress: number | null, label: string) => void;

/** Bộ chép lời: chuẩn bị mô hình (tải ở lần đầu) rồi chép một file WAV 16 kHz mono. */
export interface Transcriber {
  prepare(report: (progress: number | null, label: string) => void, signal?: AbortSignal): Promise<void>;
  transcribe(wav: string, o: { onProgress: (p: number) => void; signal?: AbortSignal }): Promise<{ language: string | null; segments: Segment[] }>;
}

export type MediaDeps = ReaderDeps & { transcriber: Transcriber; tmpDir: string };

const pct = (p: number) => `${Math.round(p * 100)}%`;

export async function readMedia(path: string, name: string, d: MediaDeps, report: MediaReport): Promise<MaterialInput> {
  const signal = d.signal;
  let info;
  try {
    info = await probe(path, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new MaterialError(`Không đọc được âm thanh/video ${name}: ${(e as Error).message}.`);
  }
  if (info.durationMs && info.durationMs > MAX_MEDIA_MINUTES * 60_000) {
    throw new MaterialError(`${name} dài hơn ${MAX_MEDIA_MINUTES / 60} giờ. Hãy cắt thành các phần ngắn hơn rồi gửi từng phần.`);
  }
  const work = await mkdtemp(join(d.tmpDir, "viec-"));
  try {
    let segments: Segment[] = [];
    let language: string | null = null;
    if (info.hasAudio) {
      await d.transcriber.prepare((p, label) => report("model", p, label), signal);
      report("audio", 0, "Đang tách tiếng");
      const wav = join(work, "tieng.wav");
      await extractAudio(path, wav, { durationMs: info.durationMs, signal, onProgress: (p) => report("audio", p, `Đang tách tiếng ${pct(p)}`) });
      report("transcribing", 0, "Đang chép lời");
      ({ segments, language } = await d.transcriber.transcribe(wav, { signal, onProgress: (p) => report("transcribing", p, `Đang chép lời ${pct(p)}`) }));
    }
    let screen: ScreenText[] = [];
    let usage: UsageEntry | null = null;
    let screenNote = "";
    if (info.hasVideo) {
      report("frames", 0, "Đang tìm slide trong video");
      const samples = await sampleFrames(path, join(work, "mau"), { durationMs: info.durationMs, signal, onProgress: (p) => report("frames", p, `Đang tìm slide ${pct(p)}`) });
      const times = pickFrames(await loadSamples(samples));
      const frames = [];
      for (const [i, tMs] of times.entries()) {
        const out = join(work, `khung-${i}.jpg`);
        await frameAt(path, tMs, out, signal);
        frames.push({ tMs, path: out });
      }
      // Đọc chữ trên màn hình hỏng (hết hạn mức, mất mạng…) thì vẫn giữ bản chép lời, chỉ ghi chú lại.
      try {
        const r = await readFrames(name, frames, { ...d, onProgress: (done, total) => report("reading", total ? done / total : 1, `Đang đọc slide ${done}/${total}`) });
        screen = r.texts;
        usage = r.usage;
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!segments.length) throw new MaterialError(`Không đọc được chữ trên các khung hình của ${name}: ${(e as Error).message}`);
        screenNote = `\n\n_(Chưa đọc được chữ trên màn hình: ${(e as Error).message})_`;
      }
    }
    if (!segments.length && !screen.length) throw new MaterialError(`Không nghe thấy lời nói hay thấy chữ nào trong ${name}.`);
    const text = buildTranscript({ name, durationMs: info.durationMs, language, segments, screen }) + screenNote;
    const truncated = text.length > MAX_MATERIAL_CHARS;
    return { name, kind: info.hasVideo ? "video" : "audio", text: truncated ? text.slice(0, MAX_MATERIAL_CHARS) : text, truncated, usage };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
