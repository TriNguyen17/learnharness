// Tiến trình chép lời (Whisper) giả: kiểm cách WhisperTranscriber xử lý tiến trình con lỗi hay treo, không cần module native.
import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vitest";

type Fake = EventEmitter & { send: (m: unknown) => boolean; kill: (s?: string) => boolean; disconnect: () => void; connected: boolean };
const made: Fake[] = [];
let onSend: (p: Fake, m: { type: string; id?: string }) => void = () => {};

vi.mock("node:child_process", () => ({
  fork: () => {
    const p = new EventEmitter() as Fake;
    p.connected = true;
    p.send = (m) => { onSend(p, m as { type: string; id?: string }); return true; };
    p.kill = () => { setImmediate(() => p.emit("exit", null, "SIGKILL")); return true; };
    p.disconnect = () => { p.connected = false; };
    made.push(p);
    return p;
  },
}));
vi.mock("../server/media/assets", () => ({
  VAD_MODEL: { file: "vad.bin" }, WHISPER_MODEL: { file: "model.bin" },
  cudaLibDir: () => "/cuda", ensureAsset: async () => {}, ensureCuda: async () => {}, hasNvidiaGpu: () => false, modelsDir: () => "/models",
}));

afterEach(() => {
  vi.useRealTimers();
  made.length = 0;
  onSend = () => {};
});

test("a worker that fails with an 'error' event fails the job instead of crashing the server, and the next job starts a new worker", async () => {
  const { WhisperTranscriber } = await import("../server/media/whisper");
  const t = new WhisperTranscriber("/data");
  // Lần đầu: tiến trình con không chạy được (như spawn ENOENT, hay kênh IPC đã đóng khi gửi).
  onSend = (p) => setImmediate(() => p.emit("error", new Error("spawn ENOENT")));
  await expect(t.transcribe("/a.wav", { onProgress: () => {} })).rejects.toThrow("spawn ENOENT");
  onSend = (p, m) => setImmediate(() => p.emit("message", m.type === "init" ? { type: "ready", gpu: false } : { type: "result", id: m.id, language: "vi", segments: [] }));
  await expect(t.transcribe("/a.wav", { onProgress: () => {} })).resolves.toEqual({ language: "vi", segments: [] });
  expect(made.length).toBe(2);
  t.stop();
});

test("a worker stuck while loading the model is stopped after the stall limit", async () => {
  vi.useFakeTimers();
  const { WhisperTranscriber } = await import("../server/media/whisper");
  const t = new WhisperTranscriber("/data");
  const job = t.transcribe("/a.wav", { onProgress: () => {} });
  const settled = job.then(() => "ok", (e: Error) => e.message);
  await vi.advanceTimersByTimeAsync(16 * 60_000);
  vi.useRealTimers();
  expect(await settled).toMatch(/dừng đột ngột/);
  t.stop();
});
