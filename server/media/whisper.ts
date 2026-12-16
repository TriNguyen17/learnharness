// Chép lời bằng Whisper ngay trên máy, trong tiến trình con (whisper-worker.ts). Có GPU NVIDIA thì chạy GPU (thư viện CUDA
// tải ở lần đầu, xem assets.ts); không có GPU, hay GPU lỗi, thì chạy CPU (chậm hơn nhiều). Tiến trình con tự tắt sau một
// lúc không dùng để trả lại bộ nhớ.
import { type ChildProcess, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { VAD_MODEL, WHISPER_MODEL, cudaLibDir, ensureAsset, ensureCuda, hasNvidiaGpu, modelsDir } from "./assets";
import type { Transcriber } from "./pipeline";
import type { Segment } from "./transcript";
import type { WorkerIn, WorkerOut } from "./whisper-worker";

/** Tắt tiến trình chép lời sau chừng này không dùng. */
const IDLE_MS = 5 * 60_000;
/** Không nhận được tiến độ nào trong chừng này thì coi là treo. Lần đầu chạy GPU, driver dịch mã cho card mới mất vài phút. */
const STALL_MS = 15 * 60_000;
/** Số luồng CPU cho Whisper: đo trên WSL, 4 luồng nhanh hơn 8 hay 16. */
const THREADS = 4;

type Worker = { proc: ChildProcess; gpu: boolean; exited: boolean };

export class WhisperTranscriber implements Transcriber {
  private worker: Worker | null = null;
  /** GPU đã lỗi một lần: các lần sau chạy CPU luôn, khỏi thử lại. */
  private gpuBroken = false;
  private idle: NodeJS.Timeout | null = null;

  constructor(private readonly dataDir: string) {}

  private wantGpu() {
    return !this.gpuBroken && hasNvidiaGpu();
  }

  async prepare(report: (progress: number | null, label: string) => void, signal?: AbortSignal): Promise<void> {
    const pct = (p: number) => `${Math.round(p * 100)}%`;
    const dir = modelsDir(this.dataDir);
    await ensureAsset(WHISPER_MODEL, dir, (p) => report(p, `Đang tải mô hình nhận giọng ${pct(p)} (chỉ lần đầu, khoảng 575 MB)`), signal);
    await ensureAsset(VAD_MODEL, dir, () => {}, signal);
    if (this.wantGpu()) {
      await ensureCuda(this.dataDir, (p, phase) => report(p, phase === "tải"
        ? `Đang tải thư viện GPU ${pct(p)} (chỉ lần đầu, khoảng 920 MB)`
        : `Đang giải nén thư viện GPU ${pct(p)}`), signal);
    }
  }

  async transcribe(wav: string, o: { onProgress: (p: number) => void; signal?: AbortSignal }): Promise<{ language: string | null; segments: Segment[] }> {
    const w = await this.start(o.signal);
    try {
      return await this.run(w, wav, o);
    } catch (e) {
      // GPU hỏng giữa chừng (driver, hết bộ nhớ GPU…): chạy lại bằng CPU một lần.
      if (o.signal?.aborted || !w.gpu) throw e;
      console.error("Chép lời bằng GPU lỗi, chuyển sang CPU:", (e as Error).message);
      this.gpuBroken = true;
      this.stop();
      return this.run(await this.start(o.signal), wav, o);
    } finally {
      this.scheduleIdle();
    }
  }

  /** Tắt tiến trình chép lời (khi rảnh lâu hay khi chuyển GPU sang CPU). */
  stop(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const w = this.worker;
    this.worker = null;
    if (w && !w.exited) {
      if (w.proc.connected) w.proc.disconnect();
      // Tiến trình không thoát (luồng của whisper.node còn chạy) thì buộc dừng.
      setTimeout(() => { if (!w.exited) w.proc.kill("SIGKILL"); }, 5000).unref();
    }
  }

  private scheduleIdle() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref();
  }

  private async start(signal?: AbortSignal): Promise<Worker> {
    if (this.idle) clearTimeout(this.idle);
    if (this.worker && !this.worker.exited) return this.worker;
    const gpu = this.wantGpu();
    const env: NodeJS.ProcessEnv = { ...process.env, CUDA_CACHE_MAXSIZE: "4294967296" };
    if (gpu) env.LD_LIBRARY_PATH = [cudaLibDir(this.dataDir), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":");
    const proc = fork(fileURLToPath(new URL("./whisper-worker.ts", import.meta.url)), [], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
    const w: Worker = { proc, gpu, exited: false };
    const gone = () => {
      w.exited = true;
      if (this.worker === w) this.worker = null;
    };
    proc.on("exit", gone);
    // Không chạy được tiến trình con, hay gửi vào kênh IPC đã đóng: Node phát "error"; không ai nghe thì cả server dừng.
    // Job đang chờ bị báo lỗi (ask), lần sau tạo tiến trình mới.
    proc.on("error", (e) => {
      console.error("Tiến trình chép lời lỗi:", e.message);
      gone();
      proc.kill("SIGKILL");
    });
    this.worker = w;
    const dir = modelsDir(this.dataDir);
    const init: WorkerIn = { type: "init", model: `${dir}/${WHISPER_MODEL.file}`, vad: `${dir}/${VAD_MODEL.file}`, gpu, threads: THREADS };
    // Nạp mô hình cũng có thể treo (driver GPU, ổ đĩa): quá STALL_MS thì dừng tiến trình con, như khi chép lời.
    const stall = setTimeout(() => proc.kill("SIGKILL"), STALL_MS);
    try {
      const ready = await this.ask(w, init, null, (m) => (m.type === "ready" ? m : undefined), signal);
      w.gpu = ready.gpu;
      if (gpu && !ready.gpu) {
        console.error("Không dùng được GPU để chép lời (thư viện CUDA không nạp được), chạy bằng CPU.");
        this.gpuBroken = true;
      }
      return w;
    } catch (e) {
      this.stop();
      if (!gpu || signal?.aborted) throw e;
      console.error("Khởi động chép lời bằng GPU lỗi, chuyển sang CPU:", (e as Error).message);
      this.gpuBroken = true;
      return this.start(signal);
    } finally {
      clearTimeout(stall);
    }
  }

  private async run(w: Worker, wav: string, o: { onProgress: (p: number) => void; signal?: AbortSignal }) {
    const id = randomUUID();
    let last = Date.now();
    const watch = setInterval(() => {
      if (Date.now() - last > STALL_MS) w.proc.kill("SIGKILL");
    }, 10_000);
    try {
      const r = await this.ask(w, { type: "transcribe", id, wav }, id, (m) => (m.type === "result" && m.id === id ? m : undefined), o.signal, (m) => {
        if (m.type === "progress" && m.id === id) {
          last = Date.now();
          o.onProgress(m.p);
        }
      });
      o.signal?.throwIfAborted();
      return { language: r.language, segments: r.segments };
    } finally {
      clearInterval(watch);
    }
  }

  /** Gửi một lệnh cho tiến trình con rồi chờ câu trả lời khớp `pick`; lỗi, tiến trình chết hay bị hủy thì ném lỗi. */
  private ask<T>(w: Worker, msg: WorkerIn, id: string | null, pick: (m: WorkerOut) => T | undefined, signal?: AbortSignal, onMessage?: (m: WorkerOut) => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const done = () => {
        w.proc.off("message", onMsg);
        w.proc.off("exit", onExit);
        w.proc.off("error", onError);
        signal?.removeEventListener("abort", onAbort);
      };
      const onMsg = (m: WorkerOut) => {
        onMessage?.(m);
        if (m.type === "error" && m.id === id) {
          done();
          return reject(new Error(m.message));
        }
        const v = pick(m);
        if (v !== undefined) {
          done();
          resolve(v);
        }
      };
      const onExit = (code: number | null, sig: string | null) => {
        done();
        reject(new Error(`bộ chép lời dừng đột ngột (${sig ?? `mã ${code}`})`));
      };
      const onError = (e: Error) => {
        done();
        reject(new Error(`bộ chép lời lỗi: ${e.message}`));
      };
      // Hủy: bảo tiến trình con dừng; nó vẫn trả kết quả dở (aborted), lúc đó nơi gọi thấy signal đã hủy và ném lỗi.
      const onAbort = () => {
        if (msg.type === "transcribe") w.proc.send({ type: "stop", id: msg.id } satisfies WorkerIn);
        else {
          done();
          reject(signal?.reason ?? new Error("Đã hủy."));
        }
      };
      w.proc.on("message", onMsg);
      w.proc.on("exit", onExit);
      w.proc.on("error", onError);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (w.exited) return onExit(null, null);
      w.proc.send(msg);
    });
  }
}
