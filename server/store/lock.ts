// Khóa thư mục dữ liệu: mỗi thư mục chỉ một server LearnHarness được dùng tại một thời điểm.
import { readFileSync, unlinkSync } from "node:fs";
import { mkdir, open, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";

const LOCK = ".server.lock";

export class DataDirLocked extends Error {
  constructor(readonly pid: number, dir: string) {
    super(`Dữ liệu ở ${dir} đang được một LearnHarness khác dùng (pid ${pid}). Tắt server đó trước, hoặc chạy với LH_DATA_DIR khác.`);
  }
}

/** Tiến trình còn sống không. kill(pid, 0) không gửi tín hiệu; EPERM nghĩa là còn sống nhưng thuộc người dùng khác. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Lấy khóa thư mục dữ liệu, trước khi dọn file tạm, sao lưu hay khôi phục lượt dở. Không có khóa thì server thứ hai mở cùng
 * thư mục (ví dụ `npm run dev` trong lúc app desktop đang chạy) xóa file tạm của video đang chép lời và đánh dấu lượt AI của
 * server đầu là bị gián đoạn, rồi mới báo trùng cổng.
 *
 * Khóa của tiến trình đã chết (hay file khóa hỏng) thì chiếm lại. Tiến trình giữ khóa còn sống thì chờ tới `waitMs` (để
 * `tsx watch` kịp tắt bản cũ khi khởi động lại), quá hạn thì ném DataDirLocked. Trả hàm nhả khóa, chạy đồng bộ để gọi được
 * trong process.on("exit"); hàm đó chỉ xóa file khi khóa vẫn là của tiến trình này.
 */
export async function lockDataDir(dir: string, opts: { waitMs?: number; isAlive?: (pid: number) => boolean } = {}): Promise<() => void> {
  const { waitMs = 3000, isAlive = pidAlive } = opts;
  const path = join(dir, LOCK);
  await mkdir(dir, { recursive: true });
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const fh = await open(path, "wx");
      try {
        await fh.writeFile(`${process.pid}\n`);
      } finally {
        await fh.close();
      }
      return () => {
        try {
          if (readFileSync(path, "utf8").trim() === String(process.pid)) unlinkSync(path);
        } catch {
          // Không còn file khóa: không có gì để nhả.
        }
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const pid = Number((await readFile(path, "utf8").catch(() => "")).trim());
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || !isAlive(pid)) {
      await unlink(path).catch(() => {});
      continue;
    }
    if (Date.now() >= deadline) throw new DataDirLocked(pid, dir);
    await new Promise((r) => setTimeout(r, 100));
  }
}
