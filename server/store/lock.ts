// Khóa thư mục dữ liệu: mỗi thư mục chỉ một server LearnHarness được dùng tại một thời điểm.
import { randomBytes } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Khóa là một thư mục: mkdir là một bước nguyên tử, nên hai server khởi động cùng lúc chỉ một bên tạo được. */
const LOCK = ".server.lock";
/** Trong thư mục khóa: pid của server giữ khóa (để báo lỗi và nhận ra server đã chết). */
const OWNER = "owner";
/** Server giữ khóa chạm mtime thư mục khóa mỗi chừng này. */
export const HEARTBEAT_MS = 3_000;
/**
 * Khóa không được chạm quá chừng này là của server đã chết, kể cả khi PID cũ đã bị một tiến trình khác dùng lại (sau khi
 * khởi động lại WSL): khi đó chỉ nhìn PID thì tưởng server còn sống, app không mở được nữa.
 */
export const STALE_MS = 15_000;

export class DataDirLocked extends Error {
  constructor(readonly pid: number | null, dir: string) {
    super(`Dữ liệu ở ${dir} đang được một LearnHarness khác dùng${pid ? ` (pid ${pid})` : ""}. Tắt server đó trước, hoặc chạy với LH_DATA_DIR khác.`);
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

const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Holder = { stale: boolean; pid: number | null; ino: number };

/** Ai đang giữ khóa, và khóa đó đã chết chưa. null: khóa vừa biến mất. */
async function inspect(path: string, isAlive: (pid: number) => boolean, staleMs: number): Promise<Holder | null> {
  let st;
  try {
    st = await stat(path);
  } catch (e) {
    if (code(e) === "ENOENT") return null;
    throw e;
  }
  const pidIn = async (file: string) => {
    const n = Number((await readFile(file, "utf8").catch(() => "")).trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  if (!st.isDirectory()) {
    // Khóa kiểu cũ (file chứa PID) của bản trước: còn sống thì tôn trọng, không thì thu hồi.
    const pid = await pidIn(path);
    const alive = pid !== null && isAlive(pid);
    return { stale: !alive, pid, ino: st.ino };
  }
  const pid = await pidIn(join(path, OWNER));
  const beating = Date.now() - st.mtimeMs < staleMs;
  // Chưa có pid (vừa được tạo, hoặc đọc lỗi): chỉ coi là chết khi đã lâu không được chạm.
  if (pid === null) return { stale: !beating, pid, ino: st.ino };
  return { stale: !isAlive(pid) || !beating, pid, ino: st.ino };
}

/**
 * Lấy khóa thư mục dữ liệu, trước khi dọn file tạm, sao lưu hay khôi phục lượt dở. Không có khóa thì server thứ hai mở cùng
 * thư mục (ví dụ `npm run dev` trong lúc app desktop đang chạy) xóa file tạm của video đang chép lời và đánh dấu lượt AI của
 * server đầu là bị gián đoạn, rồi mới báo trùng cổng.
 *
 * Khóa của server đã chết (PID không còn, hoặc quá STALE_MS không được chạm) thì thu hồi: đổi tên sang tên rác (chỉ một bên
 * làm được), kiểm lại đúng là khóa đã xét rồi mới xóa. Server giữ khóa còn sống thì chờ tới `waitMs` (để `tsx watch` kịp tắt
 * bản cũ), quá hạn thì ném DataDirLocked. Mọi vòng thử đều có hạn. Trả hàm nhả khóa, chạy đồng bộ để gọi được trong
 * process.on("exit"); hàm đó chỉ xóa khóa nếu khóa vẫn là của server này.
 */
export async function lockDataDir(dir: string, opts: {
  waitMs?: number; isAlive?: (pid: number) => boolean; pid?: number; staleMs?: number; heartbeatMs?: number;
} = {}): Promise<() => void> {
  const { waitMs = 3_000, isAlive = pidAlive, pid = process.pid, staleMs = STALE_MS, heartbeatMs = HEARTBEAT_MS } = opts;
  const path = join(dir, LOCK);
  await mkdir(dir, { recursive: true });
  const deadline = Date.now() + waitMs;
  let holder: number | null = null;
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0 && Date.now() >= deadline) throw new DataDirLocked(holder, dir);
    try {
      await mkdir(path);
      await writeFile(join(path, OWNER), `${pid}\n`);
      const beat = setInterval(() => {
        const t = new Date();
        utimes(path, t, t).catch((e) => {
          if (code(e) === "ENOENT") console.error(`Khóa thư mục dữ liệu ${path} bị xóa mất; một server khác có thể đang dùng chung dữ liệu.`);
        });
      }, heartbeatMs);
      beat.unref();
      return () => {
        clearInterval(beat);
        try {
          if (readFileSync(join(path, OWNER), "utf8").trim() === String(pid)) rmSync(path, { recursive: true, force: true });
        } catch {
          // Khóa không còn hoặc không đọc được: không có gì để nhả.
        }
      };
    } catch (e) {
      if (code(e) !== "EEXIST") throw e;
    }
    const h = await inspect(path, isAlive, staleMs);
    if (!h) continue;
    holder = h.pid;
    if (!h.stale) {
      await sleep(100);
      continue;
    }
    // Thu hồi khóa chết: đổi tên trước (chỉ một bên làm được), rồi kiểm lại đó đúng là khóa đã xét.
    const trash = `${path}.cu-${randomBytes(4).toString("hex")}`;
    try {
      await rename(path, trash);
    } catch (e) {
      if (code(e) === "ENOENT") continue;
      throw new Error(`Không thu hồi được khóa cũ ${path}: ${(e as Error).message}`);
    }
    const moved = await stat(trash).catch(() => null);
    if (moved && moved.ino !== h.ino) {
      // Lỡ dời khóa mới của một server vừa thu hồi trước mình: trả lại chỗ cũ, thử lại từ đầu.
      await rename(trash, path).catch(() => {});
      continue;
    }
    await rm(trash, { recursive: true, force: true });
  }
}
