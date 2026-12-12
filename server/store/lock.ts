// Khóa thư mục dữ liệu: mỗi thư mục chỉ một server LearnHarness được dùng tại một thời điểm.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { join } from "node:path";
import { writeTextAtomic } from "./files";

export class DataDirLocked extends Error {
  constructor(readonly pid: number | null, dir: string) {
    super(`Dữ liệu ở ${dir} đang được một LearnHarness khác dùng${pid ? ` (pid ${pid})` : ""}. Tắt server đó trước, hoặc chạy với LH_DATA_DIR khác. Nếu thư mục này là bản chép nguyên của một thư mục dữ liệu khác, xóa file .lh-store-id trong bản chép rồi chạy lại.`);
  }
}

/** File định danh kho dữ liệu: một mã ngẫu nhiên tạo một lần, nằm trong chính thư mục. */
const STORE_ID = ".lh-store-id";

/**
 * Định danh của kho: đọc từ file trong thư mục, chưa có thì tạo (tạo độc quyền: hai server cùng tạo thì một bên thắng, bên
 * kia đọc lại). Gắn theo chính kho chứ không theo đường dẫn: cùng một thư mục Windows gắn ở hai đường dẫn (/mnt/c/LH, /c/LH)
 * là một kho; hai thư mục khác nhau trùng tên đường dẫn ở hai distro WSL là hai kho.
 */
async function storeId(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, STORE_ID);
  try {
    // Tạo độc quyền mà nguyên tử (ghi file tạm rồi link): bên thua không bao giờ đọc thấy file còn rỗng.
    await writeTextAtomic(path, randomBytes(16).toString("hex"), undefined, true);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const id = (await readFile(path, "utf8")).trim();
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error(`File ${path} hỏng; xóa nó rồi chạy lại.`);
  return id;
}

/**
 * Hỏi tiến trình đang nghe ở tên socket này PID của nó. Không ai nghe: false. Có người nghe mà không trả PID (hết giờ): null.
 */
function holderPid(name: string): Promise<number | null | false> {
  return new Promise((ok) => {
    let data = "";
    let connected = false;
    const c = createConnection({ path: name }, () => { connected = true; });
    const done = () => { c.destroy(); ok(!connected ? false : /^\d+$/.test(data.trim()) ? Number(data.trim()) : null); };
    c.setEncoding("utf8");
    c.on("data", (x) => { data += x; });
    c.on("end", done);
    c.on("error", done);
    c.setTimeout(1_000, done);
  });
}

/** Dấu khởi động của một tiến trình (trường starttime trong /proc/<pid>/stat); null nếu không đọc được. */
function processStart(pid: number): string | null {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, "utf8");
    return raw.slice(raw.lastIndexOf(")") + 2).split(" ")[19] ?? null;
  } catch {
    return null;
  }
}

/** Tiến trình có phải một server LearnHarness đang chạy không (đọc dòng lệnh trong /proc). */
function isServerProcess(pid: number): boolean {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("server/main.ts");
  } catch {
    return false;
  }
}

/**
 * Server của bản trước giữ khóa bằng thư mục (hay file) .server.lock chứa PID. Bản đó không biết khóa mới, nên khi nó còn
 * chạy thì bản mới phải nhường; còn lại (chủ đã chết, PID đã thuộc tiến trình khác) thì bỏ qua.
 */
async function oldServerPid(dir: string, isServer: (pid: number) => boolean): Promise<number | null> {
  const raw = await readFile(join(dir, ".server.lock", "owner"), "utf8").catch(() => readFile(join(dir, ".server.lock"), "utf8")).catch(() => null);
  const [p, mark] = raw?.trim().split(/\s+/) ?? [];
  const pid = Number(p);
  // PID của chính tiến trình này, hay PID nay thuộc tiến trình khác (dấu khởi động không khớp: máy vừa khởi động lại, PID được
  // dùng lại), không phải server cũ.
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return null;
  if (mark && processStart(pid) !== mark) return null;
  return isServer(pid) ? pid : null;
}

/**
 * Lấy khóa của thư mục dữ liệu (tạo thư mục nếu chưa có), trả hàm nhả khóa. Đã có server khác giữ thì ném DataDirLocked.
 *
 * Khóa là một unix socket trong vùng tên trừu tượng của Linux (bắt đầu bằng byte 0, không phải file), tên suy từ định danh
 * của kho. Chỉ một tiến trình nghe được một tên, và nhân tự nhả tên khi tiến trình chết theo bất kỳ cách nào (kill -9, crash,
 * tắt WSL), nên không có khóa bỏ lại nào phải đoán là đã chết rồi thu hồi. Khóa giữ tới khi gọi hàm nhả hoặc tiến trình kết
 * thúc; không làm tiến trình chạy tiếp chỉ vì nó.
 */
export async function lockDataDir(dir: string, opts: { isServer?: (pid: number) => boolean } = {}): Promise<() => void> {
  const name = `\0learnharness-data-${await storeId(dir)}`;
  const server = createServer((c) => c.end(`${process.pid}\n`));
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen({ path: name }, () => { server.off("error", fail); ok(); });
  }).catch(async (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") throw new DataDirLocked((await holderPid(name)) || null, dir);
    throw e;
  });
  // Server đời trước đặt tên khóa theo đường dẫn thư mục (chưa có .lh-store-id): còn chạy thì nhường.
  const pathName = `\0learnharness-data-${createHash("sha256").update(await realpath(dir)).digest("hex").slice(0, 32)}`;
  const byPath = await holderPid(pathName);
  const old = byPath !== false ? byPath ?? 0 : await oldServerPid(dir, opts.isServer ?? isServerProcess);
  if (old !== null) {
    server.close();
    throw new DataDirLocked(old || null, dir);
  }
  server.unref();
  return () => { server.close(); };
}
