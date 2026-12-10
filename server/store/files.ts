import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { z } from "zod";

export class StoreError extends Error {
  constructor(readonly path: string, cause: unknown) {
    super(`Không đọc được file dữ liệu ${path}: ${(cause as Error)?.message ?? cause}`);
  }
}

export function dataDir(): string {
  return process.env.LH_DATA_DIR ?? join(homedir(), ".local", "share", "learnharness");
}

/** Ghi ra file tạm cùng thư mục rồi rename, để không bao giờ để lại file ghi dở. */
export async function writeJsonAtomic(path: string, value: unknown, mode?: number): Promise<void> {
  await writeTextAtomic(path, JSON.stringify(value, null, 2), mode);
}

/** mode: quyền của file (ví dụ 0o600 cho file chứa key); file tạm được tạo với quyền đó ngay từ đầu. */
export async function writeTextAtomic(path: string, text: string, mode?: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, text, mode === undefined ? "utf8" : { encoding: "utf8", mode });
  await rename(tmp, path);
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
