// Hàng đợi chép lời âm thanh/video: mỗi lúc một job (Whisper chiếm GPU/CPU), có tiến độ để giao diện hỏi, hủy được, kết
// quả giữ một giờ chờ lấy. File tải lên nằm trong thư mục tạm của app và bị xóa khi job xong.
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { MaterialError } from "../materials";
import type { MaterialInput } from "../orchestrator";
import type { MediaReport, MediaStage } from "./pipeline";

export type MediaJobStatus = { id: string; name: string; stage: MediaStage; progress: number | null; label: string; error: string | null; kind: "audio" | "video" | null };
export type MediaProcessor = (path: string, name: string, report: MediaReport, signal: AbortSignal) => Promise<MaterialInput>;

type Job = MediaJobStatus & { path: string; ac: AbortController; result: MaterialInput | null; endedAt: number | null };

/** Kết quả chưa ai lấy bị bỏ sau chừng này. */
const KEEP_MS = 60 * 60_000;

export class MediaJobs {
  private readonly jobs = new Map<string, Job>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: { tmpDir: string; process: MediaProcessor }) {}

  /** Dọn file tạm còn sót (server tắt giữa chừng). */
  async init(): Promise<void> {
    await mkdir(this.d.tmpDir, { recursive: true });
    for (const f of await readdir(this.d.tmpDir)) await rm(join(this.d.tmpDir, f), { recursive: true, force: true });
  }

  /** Ghi luồng tải lên xuống file tạm; vượt `maxBytes` thì dừng và xóa. */
  async receive(body: ReadableStream<Uint8Array> | globalThis.ReadableStream<Uint8Array>, maxBytes: number, signal?: AbortSignal): Promise<string> {
    await mkdir(this.d.tmpDir, { recursive: true });
    const path = join(this.d.tmpDir, `tai-len-${randomUUID()}`);
    let got = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        got += chunk.length;
        cb(got > maxBytes ? new MaterialError(`File lớn hơn ${Math.round(maxBytes / 1024 / 1024)} MB.`) : null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(body as ReadableStream<Uint8Array>), limit, createWriteStream(path), { signal });
    } catch (e) {
      await rm(path, { force: true });
      throw e;
    }
    if (!got) {
      await rm(path, { force: true });
      throw new MaterialError("File rỗng.");
    }
    return path;
  }

  /** Ghi file nhỏ đã nằm trong bộ nhớ (đường tải thường) xuống thư mục tạm. */
  async store(bytes: Uint8Array): Promise<string> {
    await mkdir(this.d.tmpDir, { recursive: true });
    const path = join(this.d.tmpDir, `tai-len-${randomUUID()}`);
    await writeFile(path, bytes);
    return path;
  }

  /** Thêm job cho file đã nhận (`path` thuộc về job từ đây). */
  create(name: string, path: string): MediaJobStatus {
    this.sweep();
    const job: Job = { id: randomUUID(), name, stage: "queued", progress: null, label: "Đang chờ tới lượt", error: null, kind: null, path, ac: new AbortController(), result: null, endedAt: null };
    this.jobs.set(job.id, job);
    // Một job hỏng ngoài dự kiến không được làm hỏng cả hàng: chuỗi luôn đi tiếp sang job sau.
    this.chain = this.chain.then(() => this.run(job)).catch((e) => console.error(`Job âm thanh/video ${job.name} lỗi ngoài dự kiến:`, e));
    return this.public(job);
  }

  status(id: string): MediaJobStatus | null {
    const j = this.jobs.get(id);
    return j ? this.public(j) : null;
  }

  cancel(id: string): void {
    const j = this.jobs.get(id);
    if (j && !j.endedAt) j.ac.abort(new Error("Đã hủy."));
  }

  /** Kết quả của job đã xong (để thêm thành tài liệu); job chưa xong hay lỗi thì ném lỗi dễ hiểu. */
  result(id: string): MaterialInput {
    const j = this.jobs.get(id);
    if (!j) throw new MaterialError("Không tìm thấy bản chép lời (có thể đã quá một giờ). Hãy gửi lại file.");
    if (j.stage === "error" || j.stage === "canceled") throw new MaterialError(j.error ?? "Đã hủy.");
    if (!j.result) throw new MaterialError(`${j.name} chưa chép lời xong.`);
    return j.result;
  }

  /** Bỏ job sau khi kết quả đã được lưu thành tài liệu. */
  forget(id: string): void {
    this.jobs.delete(id);
  }

  /** Chờ job xong (dùng khi file âm thanh/video đi đường tải thường, ví dụ nằm trong thư mục thả vào). */
  async wait(id: string, signal?: AbortSignal): Promise<MaterialInput> {
    const j = this.jobs.get(id);
    if (!j) throw new MaterialError("Không tìm thấy job.");
    const onAbort = () => this.cancel(id);
    // Signal đã hủy từ trước (client bỏ đi khi các file trước còn đang đọc) thì sự kiện "abort" không tới nữa.
    if (signal?.aborted) onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      while (!j.endedAt) await new Promise((r) => setTimeout(r, 200));
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
    const r = this.result(id);
    this.forget(id);
    return r;
  }

  private public(j: Job): MediaJobStatus {
    return { id: j.id, name: j.name, stage: j.stage, progress: j.progress, label: j.label, error: j.error, kind: j.kind };
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, j] of this.jobs) if (j.endedAt && now - j.endedAt > KEEP_MS) this.jobs.delete(id);
  }

  private async run(job: Job): Promise<void> {
    const report: MediaReport = (stage, progress, label) => {
      if (job.endedAt) return;
      job.stage = stage;
      job.progress = progress;
      job.label = label;
    };
    try {
      job.ac.signal.throwIfAborted();
      const r = await this.d.process(job.path, job.name, report, job.ac.signal);
      job.result = r;
      job.kind = r.kind === "audio" || r.kind === "video" ? r.kind : null;
      Object.assign(job, { stage: "done", progress: 1, label: "Đã chép lời xong" });
    } catch (e) {
      const canceled = job.ac.signal.aborted;
      const message = canceled ? "Đã hủy." : e instanceof MaterialError ? e.message : `Không chép lời được ${job.name}: ${(e as Error).message ?? e}`;
      if (!canceled && !(e instanceof MaterialError)) console.error(`Job âm thanh/video ${job.name} lỗi:`, e);
      Object.assign(job, { stage: canceled ? "canceled" : "error", progress: null, label: message, error: message });
    } finally {
      job.endedAt = Date.now();
      // File tạm khóa (ổ Windows, antivirus): để lại, init() dọn ở lần khởi động sau.
      await rm(job.path, { force: true }).catch((e) => console.warn(`Chưa xóa được file tạm ${job.path}:`, (e as Error).message));
    }
  }
}
