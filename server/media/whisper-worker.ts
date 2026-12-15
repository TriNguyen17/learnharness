// Tiến trình con chạy whisper.cpp (gói whisper.node), tách khỏi server vì:
// - thư viện CUDA chỉ nạp được khi LD_LIBRARY_PATH có sẵn lúc tiến trình khởi động;
// - lỗi trong mã máy (driver GPU…) không kéo sập server;
// - whisper.node giữ luồng chạy nền nên tiến trình không tự thoát: tắt hẳn tiến trình là trả lại bộ nhớ GPU.
import { open } from "node:fs/promises";
import { addNativeLogListener, initWhisper, initWhisperVad, toggleNativeLog, type WhisperContext, type WhisperVadContext } from "@fugood/whisper.node";
import { CHUNK_MS, speechChunks } from "./transcript";

export type WorkerIn =
  | { type: "init"; model: string; vad: string; gpu: boolean; threads: number }
  | { type: "transcribe"; id: string; wav: string }
  | { type: "stop"; id: string };
export type WorkerOut =
  | { type: "ready"; gpu: boolean }
  | { type: "progress"; id: string; p: number }
  | { type: "result"; id: string; language: string | null; segments: { t0: number; t1: number; text: string }[]; aborted: boolean }
  | { type: "error"; id: string | null; message: string };

/** Câu "ảo giác" quen thuộc của Whisper khi nghe tiếng Việt ở đoạn lặng hay nhạc nền (từ dữ liệu phụ đề YouTube). */
const HALLUCINATION = /(subscribe cho kênh|ghiền mì gõ|đăng ký kênh để|không bỏ lỡ những video hấp dẫn)/i;

let ctx: WhisperContext | null = null;
let vad: WhisperVadContext | null = null;
let threads = 4;
const stops = new Map<string, () => Promise<void>>();
/** Job được bảo dừng: dừng khúc đang chép và không chép tiếp các khúc sau. */
const stopped = new Set<string>();
const send = (m: WorkerOut) => process.send?.(m);

async function init(m: Extract<WorkerIn, { type: "init" }>) {
  threads = m.threads;
  let usingGpu = false;
  let noGpu = false;
  await toggleNativeLog(true);
  const listener = addNativeLogListener((_level, text) => {
    if (/using CUDA\d* backend/i.test(text)) usingGpu = true;
    if (/no GPU found/i.test(text)) noGpu = true;
  });
  // Gói CUDA không nạp được (thiếu thư viện) thì whisper.node lặng lẽ dùng bản CPU: tự thử nạp để biết.
  const cudaPkg = `@fugood/node-whisper-${process.platform}-${process.arch}-cuda`;
  const cudaLoads = m.gpu && (await import(cudaPkg).then(() => true, () => false));
  try {
    const variant = cudaLoads ? "cuda" : "default";
    ctx = await initWhisper({ filePath: m.model, useGpu: cudaLoads, useFlashAttn: cudaLoads }, variant);
    vad = await initWhisperVad({ filePath: m.vad }, variant);
    // Log của whisper.cpp tới sau khi init trả về: chờ một chút cho nó về hết rồi mới kết luận.
    await new Promise((r) => setTimeout(r, 300));
  } finally {
    listener.remove();
    await toggleNativeLog(false);
  }
  send({ type: "ready", gpu: cudaLoads && usingGpu && !noGpu });
}

/** Đọc từng đoạn PCM 16 kHz mono 16 bit trong file WAV (do ffmpeg ghi), không nạp cả file vào bộ nhớ. */
async function openWav(path: string) {
  const fh = await open(path, "r");
  const head = Buffer.alloc(4096);
  await fh.read(head, 0, head.length, 0);
  let at = 12;
  let data = -1;
  let size = 0;
  while (at + 8 <= head.length) {
    const id = head.toString("ascii", at, at + 4);
    const len = head.readUInt32LE(at + 4);
    if (id === "data") {
      data = at + 8;
      size = len;
      break;
    }
    at += 8 + len + (len % 2);
  }
  if (data < 0) {
    await fh.close();
    throw new Error("file WAV thiếu phần dữ liệu");
  }
  return {
    async read(fromMs: number, toMs: number): Promise<Buffer> {
      const start = Math.max(0, Math.round(fromMs * 16)) * 2;
      const end = Math.min(size, Math.round(toMs * 16) * 2);
      const buf = Buffer.alloc(Math.max(0, end - start));
      if (buf.length) await fh.read(buf, 0, buf.length, data + start);
      return buf;
    },
    close: () => fh.close(),
  };
}

async function transcribe(m: Extract<WorkerIn, { type: "transcribe" }>) {
  if (!ctx || !vad) throw new Error("bộ chép lời chưa khởi động");
  // Đoạn có tiếng người. Không có thì khỏi chạy Whisper: im lặng hay chỉ có nhạc.
  const speech = await vad.detectSpeechFile(m.wav, { minSilenceDurationMs: 300, speechPadMs: 200, maxSpeechDurationS: CHUNK_MS / 1000 });
  const chunks = speechChunks(speech);
  // Lệnh dừng đến trong lúc dò giọng nói (cờ stopped chỉ được xóa khi job xong, không xóa ở đầu job).
  if (stopped.has(m.id) || !chunks.length) {
    const aborted = stopped.delete(m.id);
    return send({ type: "result", id: m.id, language: null, segments: [], aborted });
  }
  const wav = await openWav(m.wav);
  const segments: { t0: number; t1: number; text: string }[] = [];
  // Ngôn ngữ nhận ở khúc đầu dùng cho cả bài: khúc ngắn tự nhận dễ nhầm (ví dụ câu có thuật ngữ tiếng Anh).
  let language: string | null = null;
  let aborted = false;
  try {
    for (const [i, [a, b]] of chunks.entries()) {
      if (stopped.has(m.id)) {
        aborted = true;
        break;
      }
      const data = await wav.read(a, b);
      // Dừng đến lúc đang đọc đoạn âm thanh: chưa có job để dừng, nên xét cờ trước khi chép đoạn này.
      if (stopped.has(m.id)) {
        aborted = true;
        break;
      }
      const job = ctx.transcribeData(data, {
        language: language ?? "auto", maxThreads: threads, suppressNst: true,
        onProgress: (p) => send({ type: "progress", id: m.id, p: Math.min(1, (i + p / 100) / chunks.length) }),
      });
      stops.set(m.id, job.stop);
      const r = await job.promise;
      language ??= r.language ?? null;
      for (const s of r.segments) {
        const text = s.text.trim();
        if (text && !HALLUCINATION.test(text)) segments.push({ t0: a + s.t0, t1: a + s.t1, text });
      }
      if (r.isAborted) {
        aborted = true;
        break;
      }
    }
  } finally {
    stops.delete(m.id);
    stopped.delete(m.id);
    await wav.close();
  }
  send({ type: "result", id: m.id, language, segments, aborted });
}

process.on("message", (m: WorkerIn) => {
  const stop = (id: string) => {
    stopped.add(id);
    return stops.get(id)?.() ?? Promise.resolve();
  };
  const run = m.type === "init" ? init(m) : m.type === "transcribe" ? transcribe(m) : stop(m.id);
  run.catch((e: unknown) => send({ type: "error", id: m.type === "init" ? null : m.id, message: (e as Error).message ?? String(e) }));
});
// Server tắt hay đóng kênh liên lạc: thoát ngay (luồng của whisper.node không tự dừng).
process.on("disconnect", () => process.exit(0));
