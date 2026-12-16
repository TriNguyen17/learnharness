import { randomBytes } from "node:crypto";
import { constants, copyFile, link, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { z } from "zod";

export class StoreError extends Error {
  /** io: lỗi đọc ổ đĩa (EIO, EACCES…), có thể qua đi; false: nội dung hỏng (JSON sai, sai schema). */
  readonly io: boolean;
  constructor(readonly path: string, cause: unknown) {
    super(`Không đọc được file dữ liệu ${path}: ${(cause as Error)?.message ?? cause}`);
    this.io = typeof (cause as NodeJS.ErrnoException)?.code === "string";
  }
}

/**
 * Thư mục dữ liệu: LH_DATA_DIR nếu có. Chế độ demo (LH_ENGINE=fake) mặc định dùng thư mục riêng, để buổi học, hồ sơ, đồ thị
 * và bộ nhớ đệm do engine giả tạo ra không lẫn vào dữ liệu học thật.
 */
export function dataDir(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  return env.LH_DATA_DIR ?? join(home, ".local", "share", env.LH_ENGINE === "fake" ? "learnharness-demo" : "learnharness");
}

/** Ghi ra file tạm cùng thư mục rồi rename, để không bao giờ để lại file ghi dở. */
export async function writeJsonAtomic(path: string, value: unknown, mode?: number): Promise<void> {
  await writeTextAtomic(path, JSON.stringify(value, null, 2), mode);
}

/**
 * mode: quyền của file (ví dụ 0o600 cho file chứa key); file tạm được tạo với quyền đó ngay từ đầu.
 * exclusive: chỉ tạo file mới, không bao giờ thay một file đã có ở path (lỗi EEXIST). Dùng hard link (nguyên tử); ổ không
 * hỗ trợ link thì sao chép kèm cờ "không ghi đè".
 */
export async function writeTextAtomic(path: string, text: string, mode?: number, exclusive = false, beforeReplace?: () => Promise<void>): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, text, mode === undefined ? "utf8" : { encoding: "utf8", mode });
    // Kiểm lại ngay trước khi thay (file đích có thể vừa đổi trong lúc ghi file tạm); ném thì không thay.
    await beforeReplace?.();
    if (!exclusive) {
      await rename(tmp, path);
      return;
    }
    await link(tmp, path).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EPERM" && e.code !== "ENOTSUP" && e.code !== "EOPNOTSUPP") throw e;
      return copyFile(tmp, path, constants.COPYFILE_EXCL);
    });
    await unlink(tmp).catch(() => {});
  } catch (e) {
    // Ví dụ Obsidian/antivirus đang khóa file trên ổ Windows: không để lại file .tmp rác trong vault.
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

/** File thiếu → null; JSON hỏng hoặc sai schema → StoreError. */
export async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new StoreError(path, e);
  }
  try {
    return schema.parse(JSON.parse(raw));
  } catch (e) {
    throw new StoreError(path, e);
  }
}

const fileLocks = new Map<string, Promise<unknown>>();
/**
 * Chạy fn khi không có thao tác nào khác đang giữ khóa của file này (trong tiến trình server).
 * Dùng cho các file đọc-sửa-ghi từ nhiều nơi (settings.json, profile.json) để hai lần ghi không đè nhau.
 */
export function withFileLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const run = (fileLocks.get(path) ?? Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  fileLocks.set(path, tail);
  void tail.then(() => { if (fileLocks.get(path) === tail) fileLocks.delete(path); });
  return run;
}

/**
 * Hàng đợi riêng của một store: các thao tác đọc–sửa–ghi chạy nối đuôi nhau nên không ghi đè lẫn nhau; một thao tác lỗi không
 * chặn các thao tác sau.
 */
export function serial(): <T>(fn: () => Promise<T>) => Promise<T> {
  let queue: Promise<unknown> = Promise.resolve();
  return (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
}
