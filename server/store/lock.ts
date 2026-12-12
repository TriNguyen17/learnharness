// Khóa thư mục dữ liệu: mỗi thư mục chỉ một server LearnHarness được dùng tại một thời điểm.
import { randomBytes } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Khóa là một thư mục: mkdir là một bước nguyên tử, nên hai server khởi động cùng lúc chỉ một bên tạo được. */
const LOCK = ".server.lock";
/** Trong thư mục khóa: "<pid> <dấu khởi động của tiến trình>" của server giữ khóa. */
const OWNER = "owner";
/** Server giữ khóa chạm mtime thư mục khóa mỗi chừng này (chỉ dùng khi không nhận diện được tiến trình qua /proc). */
export const HEARTBEAT_MS = 3_000;
/** Khi không nhận diện được tiến trình: khóa không được chạm quá chừng này là của server đã chết. */
export const STALE_MS = 15_000;
/** Mutex thu hồi khóa bị bỏ lại (tiến trình chết giữa lúc thu hồi) quá chừng này thì gỡ. */
const RECLAIM_STALE_MS = 10_000;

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

/**
 * Dấu khởi động của một tiến trình: trường starttime trong /proc/<pid>/stat (số nhịp từ lúc máy khởi động). Cùng PID mà khác
 * dấu là tiến trình khác đã dùng lại PID đó. null: không có tiến trình này; undefined: không đọc được /proc (không phải
 * Linux/WSL), khi đó không nhận diện được.
 */
export function processStart(pid: number): string | null | undefined {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, "utf8");
    // Tên tiến trình (trường 2, trong ngoặc) có thể chứa dấu cách: tách sau dấu ")" cuối; starttime là trường 22.
    const fields = raw.slice(raw.lastIndexOf(")") + 2).split(" ");
    return fields[19] ?? undefined;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return undefined;
    try {
      readFileSync("/proc/self/stat");
      return null;
    } catch {
      return undefined;
    }
  }
}

/** Tiến trình có phải một server LearnHarness không (đọc dòng lệnh trong /proc); undefined nếu không biết. */
function isServer(pid: number): boolean | undefined {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("server/main.ts");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? false : undefined;
  }
}

const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Opts = {
  waitMs?: number; pid?: number; staleMs?: number; heartbeatMs?: number;
  isAlive?: (pid: number) => boolean;
  identify?: (pid: number) => string | null | undefined;
  isServerProcess?: (pid: number) => boolean | undefined;
};

/** Ai đang giữ khóa, và khóa đó đã chết chưa. null: khóa vừa biến mất. */
async function inspect(path: string, o: Required<Pick<Opts, "staleMs" | "isAlive" | "identify" | "isServerProcess">>): Promise<{ stale: boolean; pid: number | null } | null> {
  let st;
  try {
    st = await stat(path);
  } catch (e) {
    if (code(e) === "ENOENT") return null;
    throw e;
  }
  // Đọc lỗi (khác "không có file") thì không suy ra được gì: coi là khóa còn sống, thà báo lỗi còn hơn cướp khóa.
  let text: string | null;
  try {
    text = await readFile(st.isDirectory() ? join(path, OWNER) : path, "utf8");
  } catch (e) {
    if (code(e) !== "ENOENT") return { stale: false, pid: null };
    text = null;
  }
  const [pidText, start] = (text ?? "").trim().split(/\s+/);
  const n = Number(pidText);
  const pid = Number.isInteger(n) && n > 0 ? n : null;
  if (!st.isDirectory()) {
    // Khóa kiểu file của bản trước (chỉ có PID): còn sống mà đúng là server LearnHarness thì tôn trọng.
    if (pid === null) return { stale: true, pid };
    const server = o.isServerProcess(pid);
    return { stale: server === undefined ? !o.isAlive(pid) : !server || !o.isAlive(pid), pid };
  }
  const beating = Date.now() - st.mtimeMs < o.staleMs;
  // Chưa có owner: đang được tạo, hoặc server chết giữa chừng; chỉ coi là chết khi đã lâu không được chạm.
  if (pid === null) return { stale: !beating, pid };
  const now = o.identify(pid);
  // Nhận diện được tiến trình: chết khi không còn, hay PID đã thuộc tiến trình khác. Còn đúng tiến trình đó thì không bao giờ
  // cướp khóa, kể cả khi nhịp tim dừng (tiến trình bị treo, máy ngủ).
  if (start && start !== "-" && now !== undefined) return { stale: now !== start, pid };
  return { stale: !o.isAlive(pid) || !beating, pid };
}

/**
 * Lấy khóa thư mục dữ liệu, trước khi dọn file tạm, sao lưu hay khôi phục lượt dở. Không có khóa thì server thứ hai mở cùng
 * thư mục (ví dụ `npm run dev` trong lúc app desktop đang chạy) xóa file tạm của video đang chép lời và đánh dấu lượt AI của
 * server đầu là bị gián đoạn, rồi mới báo trùng cổng.
 *
 * Server giữ khóa còn sống thì chờ tới `waitMs` (để `tsx watch` kịp tắt bản cũ), quá hạn thì ném DataDirLocked. Khóa của
 * server đã chết được thu hồi qua một mutex riêng (`.server.lock.reclaim`, cũng tạo bằng mkdir): chỉ một bên được thu hồi,
 * và bên đó xét lại khóa ngay trong mutex trước khi gỡ. Mọi vòng thử đều có hạn. Trả hàm nhả khóa, chạy đồng bộ để gọi được
 * trong process.on("exit"); hàm đó chỉ xóa khóa nếu khóa vẫn là của server này.
 */
export async function lockDataDir(dir: string, opts: Opts = {}): Promise<() => void> {
  const o = {
    waitMs: opts.waitMs ?? 3_000, pid: opts.pid ?? process.pid, staleMs: opts.staleMs ?? STALE_MS,
    heartbeatMs: opts.heartbeatMs ?? HEARTBEAT_MS, isAlive: opts.isAlive ?? pidAlive,
    identify: opts.identify ?? processStart, isServerProcess: opts.isServerProcess ?? isServer,
  };
  const path = join(dir, LOCK);
  const mutex = `${path}.reclaim`;
  await mkdir(dir, { recursive: true });
  const deadline = Date.now() + o.waitMs;
  let holder: number | null = null;
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0 && Date.now() >= deadline) throw new DataDirLocked(holder, dir);
    try {
      await mkdir(path);
      await writeFile(join(path, OWNER), `${o.pid} ${o.identify(o.pid) ?? "-"}\n`);
      const beat = setInterval(() => {
        const t = new Date();
        utimes(path, t, t).catch((e) => {
          if (code(e) === "ENOENT") console.error(`Khóa thư mục dữ liệu ${path} bị xóa mất; một server khác có thể đang dùng chung dữ liệu.`);
        });
      }, o.heartbeatMs);
      beat.unref();
      return () => {
        clearInterval(beat);
        try {
          if (readFileSync(join(path, OWNER), "utf8").trim().split(/\s+/)[0] === String(o.pid)) rmSync(path, { recursive: true, force: true });
        } catch {
          // Khóa không còn hoặc không đọc được: không có gì để nhả.
        }
      };
    } catch (e) {
      if (code(e) !== "EEXIST") throw e;
    }
    const h = await inspect(path, o);
    if (!h) continue;
    holder = h.pid;
    if (!h.stale) {
      await sleep(100);
      continue;
    }
    // Thu hồi khóa chết, mỗi lần chỉ một bên: lấy mutex, xét lại khóa ngay trong mutex, rồi mới gỡ.
    try {
      await mkdir(mutex);
    } catch (e) {
      if (code(e) !== "EEXIST") throw new Error(`Không thu hồi được khóa cũ ${path}: ${(e as Error).message}`);
      const m = await stat(mutex).catch(() => null);
      if (m && Date.now() - m.mtimeMs > RECLAIM_STALE_MS) await rm(mutex, { recursive: true, force: true }).catch(() => {});
      await sleep(50);
      continue;
    }
    try {
      const again = await inspect(path, o);
      if (again?.stale) {
        const trash = `${path}.cu-${randomBytes(4).toString("hex")}`;
        try {
          await rename(path, trash);
        } catch (e) {
          if (code(e) !== "ENOENT") throw new Error(`Không thu hồi được khóa cũ ${path}: ${(e as Error).message}`);
        }
        await rm(trash, { recursive: true, force: true });
      }
    } finally {
      await rm(mutex, { recursive: true, force: true }).catch(() => {});
    }
  }
}
