// Những thứ nặng mà việc chép lời cần, tải một lần ở lần dùng đầu vào thư mục dữ liệu của app (không cài vào hệ thống):
// mô hình Whisper, mô hình VAD, và thư viện CUDA 12 của NVIDIA (gói wheel chính thức trên PyPI) để chạy bằng GPU.
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import yauzl from "yauzl";

export type Asset = { file: string; url: string; sha256: string; bytes: number };

export const WHISPER_MODEL: Asset = {
  file: "ggml-large-v3-turbo-q5_0.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
  sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
  bytes: 574_041_195,
};

export const VAD_MODEL: Asset = {
  file: "ggml-silero-v6.2.0.bin",
  url: "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin",
  sha256: "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987",
  bytes: 885_098,
};

/** Thư viện CUDA mà bản GPU của whisper.node cần (nó không kèm sẵn), lấy từ các wheel của NVIDIA. */
export const CUDA_WHEELS: (Asset & { libs: string[] })[] = [
  {
    file: "nvidia_cuda_runtime_cu12-12.9.79-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl",
    url: "https://files.pythonhosted.org/packages/bc/46/a92db19b8309581092a3add7e6fceb4c301a3fd233969856a8cbf042cd3c/nvidia_cuda_runtime_cu12-12.9.79-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl",
    sha256: "25bba2dfb01d48a9b59ca474a1ac43c6ebf7011f1b0b8cc44f54eb6ac48a96c3",
    bytes: 3_493_179,
    libs: ["libcudart.so.12"],
  },
  {
    file: "nvidia_cublas_cu12-12.9.3.13-py3-none-manylinux_2_27_x86_64.whl",
    url: "https://files.pythonhosted.org/packages/7b/ea/9b6c36aef90766eebb4763aded157039e797ae9789c9c216e960d1d3cd47/nvidia_cublas_cu12-12.9.3.13-py3-none-manylinux_2_27_x86_64.whl",
    sha256: "d7d51055f161b317c7105ddaae90e71eda059026074ffef93cf7cde2886bfe72",
    bytes: 581_217_458,
    libs: ["libcublas.so.12", "libcublasLt.so.12"],
  },
  {
    file: "nvidia_nccl_cu12-2.32.7-py3-none-manylinux_2_27_x86_64.whl",
    url: "https://files.pythonhosted.org/packages/58/d8/717f6afe377420836199ca3cdb4c22d84ad7fa3ee57753af13a8b1afbb70/nvidia_nccl_cu12-2.32.7-py3-none-manylinux_2_27_x86_64.whl",
    sha256: "bd5afed3ab97da24cfa7986abf061f84cb651f507d6b46ab12a0518f45cf5a4b",
    bytes: 336_554_822,
    libs: ["libnccl.so.2"],
  },
];

/** Máy có GPU NVIDIA dùng được không (driver trong WSL, hoặc driver Linux thường). */
export const hasNvidiaGpu = () =>
  ["/usr/lib/wsl/lib/libcuda.so.1", "/usr/lib/x86_64-linux-gnu/libcuda.so.1", "/dev/nvidia0"].some((p) => existsSync(p));

export const modelsDir = (dataDir: string) => join(dataDir, "models");
export const cudaLibDir = (dataDir: string) => join(dataDir, "cuda", "lib");
const CUDA_MARK = ".da-xong";

/** Tải một file về `dest`, kiểm SHA-256 trong lúc tải; sai mã hay bị hủy thì xóa file dở. `onBytes` nhận số byte mới. */
export async function download(a: Asset, dest: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void> {
  const part = `${dest}.part`;
  const res = await fetch(a.url, { signal, redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`tải ${a.file} lỗi (HTTP ${res.status})`);
  const hash = createHash("sha256");
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      onBytes(chunk.length);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), tap, createWriteStream(part), { signal });
    const got = hash.digest("hex");
    if (got !== a.sha256) throw new Error(`file ${a.file} tải về bị hỏng (sai mã kiểm tra), hãy thử lại`);
    await rename(part, dest);
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}

const sizeOf = async (p: string) => (await stat(p).catch(() => null))?.size ?? -1;

/** Có sẵn (đúng cỡ) thì dùng luôn; chưa có thì tải. Trả về đường dẫn file. */
export async function ensureAsset(a: Asset, dir: string, onProgress: (p: number) => void, signal?: AbortSignal): Promise<string> {
  const dest = join(dir, a.file);
  if ((await sizeOf(dest)) === a.bytes) return dest;
  await mkdir(dir, { recursive: true });
  let got = 0;
  await download(a, dest, (n) => onProgress(Math.min(1, (got += n) / a.bytes)), signal);
  return dest;
}

/** Lấy các file thư viện cần từ một wheel (zip), đọc dần từng file nên không tốn RAM. */
function extractLibs(zipPath: string, libs: string[], outDir: string): Promise<void> {
  const wanted = new Set(libs);
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err ?? new Error("không mở được wheel"));
      const found = new Set<string>();
      zip.on("error", reject);
      zip.on("end", () => {
        const missing = libs.filter((l) => !found.has(l));
        if (missing.length) reject(new Error(`wheel thiếu ${missing.join(", ")}`));
        else resolve();
      });
      zip.on("entry", (entry) => {
        const base = entry.fileName.split("/").pop() ?? "";
        if (!wanted.has(base) || !entry.fileName.includes("/lib/")) return zip.readEntry();
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return reject(e2 ?? new Error(`không đọc được ${base}`));
          const tmp = join(outDir, `${base}.part`);
          pipeline(stream, createWriteStream(tmp))
            .then(() => rename(tmp, join(outDir, base)))
            .then(() => {
              found.add(base);
              zip.readEntry();
            }, reject);
        });
      });
      zip.readEntry();
    });
  });
}

/**
 * Thư viện CUDA trong `<dataDir>/cuda/lib`: đã có thì trả ngay; chưa có thì tải các wheel (khoảng 920 MB), lấy file thư
 * viện ra rồi xóa wheel. `onProgress` nhận phần đã xong (0–1) và việc đang làm.
 */
export async function ensureCuda(dataDir: string, onProgress: (p: number, phase: "tải" | "giải nén") => void, signal?: AbortSignal): Promise<string> {
  const lib = cudaLibDir(dataDir);
  if (existsSync(join(lib, CUDA_MARK))) return lib;
  const tmp = join(dataDir, "cuda", "tai");
  await mkdir(lib, { recursive: true });
  await mkdir(tmp, { recursive: true });
  const total = CUDA_WHEELS.reduce((n, w) => n + w.bytes, 0);
  let got = 0;
  try {
    for (const w of CUDA_WHEELS) {
      const path = join(tmp, w.file);
      if ((await sizeOf(path)) !== w.bytes) await download(w, path, (n) => onProgress(Math.min(1, (got += n) / total), "tải"), signal);
      else onProgress(Math.min(1, (got += w.bytes) / total), "tải");
    }
    for (const [i, w] of CUDA_WHEELS.entries()) {
      signal?.throwIfAborted();
      onProgress(i / CUDA_WHEELS.length, "giải nén");
      await extractLibs(join(tmp, w.file), w.libs, lib);
    }
    await writeFile(join(lib, CUDA_MARK), CUDA_WHEELS.map((w) => w.file).join("\n"));
  } finally {
    // Giải nén xong thì bỏ wheel cho đỡ tốn ổ. Hỏng hay bị hủy giữa chừng thì giữ các wheel đã tải đủ, lần sau khỏi tải lại.
    if (existsSync(join(lib, CUDA_MARK))) await rm(tmp, { recursive: true, force: true });
  }
  return lib;
}
