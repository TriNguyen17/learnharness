// ffmpeg đóng gói trong app (gói ffmpeg-static, không cần cài vào hệ thống): đo file âm thanh/video, tách tiếng cho
// Whisper, bắt khung hình lúc cảnh đổi để đọc chữ trên slide.
import { spawn } from "node:child_process";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import ffmpegPath from "ffmpeg-static";

export type Probe = { durationMs: number | null; hasVideo: boolean; hasAudio: boolean };
export type Frame = { path: string; tMs: number };

/** Giờ dạng hh:mm:ss(.xx) trong log của ffmpeg → mili giây. */
const msOf = (h: string, m: string, s: string) => Math.round((Number(h) * 3600 + Number(m) * 60 + Number(s)) * 1000);

/**
 * Chạy ffmpeg; `onLine` nhận từng dòng log (để đọc tiến độ). Giữ 20 KB log cuối để báo lỗi. Hủy bằng `signal` thì
 * ffmpeg bị dừng ngay và hàm ném lỗi hủy.
 */
function run(args: string[], opts: { signal?: AbortSignal; onLine?: (line: string) => void; timeoutMs?: number } = {}): Promise<{ log: string; code: number | null }> {
  const bin = ffmpegPath;
  if (!bin) return Promise.reject(new Error("thiếu ffmpeg của app (gói ffmpeg-static chưa cài đủ). Chạy lại npm install"));
  opts.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["-hide_banner", "-nostdin", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let log = "";
    let partial = "";
    let timedOut = false;
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, opts.timeoutMs) : null;
    const onAbort = () => child.kill("SIGKILL");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (d: string) => {
      log = (log + d).slice(-20_000);
      partial += d;
      const lines = partial.split(/[\r\n]/);
      partial = lines.pop() ?? "";
      for (const l of lines) if (l) opts.onLine?.(l);
    });
    child.on("error", (e) => reject(e));
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      if (partial) opts.onLine?.(partial);
      if (opts.signal?.aborted) return reject(opts.signal.reason ?? new Error("Đã hủy."));
      if (timedOut) return reject(new Error(`ffmpeg chạy quá ${Math.round((opts.timeoutMs ?? 0) / 1000)} giây`));
      resolve({ log, code });
    });
  });
}

/** Dòng lỗi cuối có nghĩa trong log của ffmpeg, để báo cho người học. */
const lastError = (log: string) =>
  log.split("\n").map((l) => l.trim()).filter((l) => l && !/^(frame|size|video|audio|\[out)/i.test(l)).at(-1) ?? "ffmpeg báo lỗi";

/** Thời lượng và các luồng (hình, tiếng) của file. Ảnh bìa nhúng trong file nhạc không tính là hình. */
export async function probe(path: string, signal?: AbortSignal): Promise<Probe> {
  const { log } = await run(["-i", path], { signal, timeoutMs: 60_000 });
  const streams = [...log.matchAll(/Stream #\d+:\d+[^:]*: (Video|Audio): ([^\n]*)/g)];
  if (!streams.length) throw new Error("không đọc được âm thanh hay hình trong file");
  const d = log.match(/Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/);
  return {
    durationMs: d ? msOf(d[1], d[2], d[3]) : null,
    hasVideo: streams.some((m) => m[1] === "Video" && !/attached pic/.test(m[2])),
    hasAudio: streams.some((m) => m[1] === "Audio"),
  };
}

/** Tách tiếng thành WAV 16 kHz mono 16 bit, đúng dạng Whisper cần. `onProgress` nhận 0–1 theo thời lượng. */
export async function extractAudio(input: string, outWav: string, o: { durationMs: number | null; onProgress?: (p: number) => void; signal?: AbortSignal }): Promise<void> {
  const { log, code } = await run(["-y", "-i", input, "-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav", outWav], {
    signal: o.signal,
    onLine: (l) => {
      const t = l.match(/time=(\d+):(\d\d):(\d\d(?:\.\d+)?)/);
      if (t && o.durationMs) o.onProgress?.(Math.min(1, msOf(t[1], t[2], t[3]) / o.durationMs));
    },
  });
  if (code !== 0) throw new Error(`không tách được tiếng: ${lastError(log)}`);
}

/** Cỡ khung mẫu dùng để so (xám). Đủ để thấy đổi vài chữ trên slide, nhỏ để giữ hàng nghìn khung cho video dài. */
export const SAMPLE_W = 320;
export const SAMPLE_H = 180;

/**
 * Khung mẫu nhỏ (xám, SAMPLE_W×SAMPLE_H) để tìm lúc slide đổi. Lượt đầu chỉ giải mã khung khóa (rất nhanh); video có quá ít
 * khung khóa (ít hơn một khung mỗi 20 giây) thì lượt hai lấy mẫu mỗi 2 giây, phải giải mã cả video.
 */
export async function sampleFrames(input: string, outDir: string, o: { durationMs: number | null; onProgress?: (p: number) => void; signal?: AbortSignal }): Promise<Frame[]> {
  const durationS = (o.durationMs ?? 0) / 1000;
  const pass = async (dir: string, keysOnly: boolean) => {
    await mkdir(dir, { recursive: true });
    const times: number[] = [];
    const vf = `${keysOnly ? "" : "fps=1/2,"}showinfo,scale=${SAMPLE_W}:${SAMPLE_H},format=gray`;
    const args = [...(keysOnly ? ["-skip_frame", "nokey"] : []), "-i", input, "-an", "-sn", "-dn", "-vf", vf, "-fps_mode", "vfr", "-q:v", "3", join(dir, "s%06d.jpg")];
    const { log, code } = await run(args, {
      signal: o.signal,
      onLine: (l) => {
        const m = l.match(/Parsed_showinfo_\d+.*?pts_time:\s*(-?[\d.]+)/);
        if (!m) return;
        const t = Math.max(0, Number(m[1]) * 1000);
        times.push(t);
        if (o.durationMs) o.onProgress?.(Math.min(1, t / o.durationMs));
      },
    });
    if (code !== 0) throw new Error(`không lấy được khung hình: ${lastError(log)}`);
    const files = (await readdir(dir)).filter((f) => /^s\d+\.jpg$/.test(f)).sort();
    return files.slice(0, times.length).map((f, i) => ({ path: join(dir, f), tMs: Math.round(times[i]) }));
  };
  const keys = await pass(join(outDir, "khoa"), true);
  if (durationS <= 60 || keys.length >= Math.max(4, durationS / 20)) return keys;
  return pass(join(outDir, "mau"), false);
}

/** Một khung hình đầy đủ tại mốc `tMs` (cạnh dài tối đa 1600 px), để AI đọc chữ. */
export async function frameAt(input: string, tMs: number, outPath: string, signal?: AbortSignal): Promise<void> {
  const { log, code } = await run([
    "-y", "-ss", (tMs / 1000).toFixed(3), "-i", input, "-frames:v", "1", "-an", "-sn", "-dn",
    "-vf", "scale='min(1600,iw)':'min(1600,ih)':force_original_aspect_ratio=decrease", "-q:v", "3", outPath,
  ], { signal, timeoutMs: 120_000 });
  if (code !== 0) throw new Error(`không lấy được khung hình: ${lastError(log)}`);
}
