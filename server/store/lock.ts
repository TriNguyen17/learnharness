// Khóa thư mục dữ liệu: mỗi thư mục chỉ một server LearnHarness được dùng tại một thời điểm.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readlinkSync } from "node:fs";
import { mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { join, resolve } from "node:path";
import { dataDir, writeTextAtomic } from "./files";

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

/**
 * Tùy chọn của node bắt buộc có giá trị, nên giá trị có thể nằm ở đối số kế tiếp (`--env-file .env`). Lấy từ `node --help`
 * (các tùy chọn ghi `=...`), cộng -p/--print và tên cũ của --loader.
 */
const NODE_VALUE_OPTS = new Set([
  "-C", "--conditions", "-e", "--eval", "-p", "--print", "-r", "--require", "--import", "--loader", "--experimental-loader",
  "--env-file", "--env-file-if-exists", "--allow-fs-read", "--allow-fs-write", "--build-snapshot-config", "--cpu-prof-dir",
  "--cpu-prof-interval", "--cpu-prof-name", "--diagnostic-dir", "--disable-proto", "--disable-warning", "--dns-result-order",
  "--experimental-package-map", "--experimental-sea-config", "--heap-prof-dir", "--heap-prof-interval", "--heap-prof-name",
  "--heapsnapshot-near-heap-limit", "--heapsnapshot-signal", "--icu-data-dir", "--input-type", "--inspect-publish-uid",
  "--localstorage-file", "--max-http-header-size", "--max-old-space-size-percentage",
  "--network-family-autoselection-attempt-timeout", "--openssl-config", "--redirect-warnings", "--report-dir",
  "--report-directory", "--report-filename", "--report-signal", "--run", "--secure-heap", "--secure-heap-min",
  "--snapshot-blob", "--title", "--tls-cipher-list", "--tls-keylog", "--trace-event-categories", "--trace-event-file-pattern",
  "--trace-require-module", "--unhandled-rejections", "--use-largepages", "--v8-pool-size", "--watch-kill-signal", "--watch-path",
  "--inspect-port", "--debug-port", "--experimental-config-file",
]);

/**
 * Tiến trình có phải một server LearnHarness đang chạy không: một tiến trình node mà script nó chạy (đối số đầu tiên không
 * phải tùy chọn của node) là server/main.ts. Vỏ tsx và tsx watch (script là tsx), trình soạn thảo đang mở file (không phải
 * node) thì không.
 */
function isServerProcess(pid: number): boolean {
  let argv: string[];
  try {
    argv = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
  } catch {
    return false;
  }
  if (!/^node(js)?(\d+)?$/.test(argv[0]?.split("/").pop() ?? "")) return false;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (NODE_VALUE_OPTS.has(a)) i++;
    else if (!a.startsWith("-")) return a === "server/main.ts" || a.endsWith("/server/main.ts");
  }
  return false;
}

/** Tên socket mỗi server đời mới nghe suốt đời nó, để server khác biết nó không phải server cũ chưa có khóa. */
const markerName = (pid: number) => `\0learnharness-server-${pid}`;
let marker: Promise<void> | null = null;
/** Đánh dấu tiến trình này là server đời mới (một lần mỗi tiến trình; nhân tự nhả khi tiến trình chết). */
function markSelf(): Promise<void> {
  marker ??= new Promise<void>((ok) => {
    const m = createServer((c) => c.end(`${process.pid}\n`));
    m.once("error", () => ok());
    m.listen({ path: markerName(process.pid) }, () => { m.unref(); ok(); });
  });
  return marker;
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
  // "-": bản trước không đọc được dấu khởi động lúc ghi; khi đó chỉ còn kiểm dòng lệnh.
  if (mark && mark !== "-" && processStart(pid) !== mark) return null;
  return isServer(pid) ? pid : null;
}

/** PID cha của một tiến trình (trường ppid trong /proc/<pid>/stat); 0 nếu không đọc được. */
function parentPid(pid: number): number {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, "utf8");
    return Number(raw.slice(raw.lastIndexOf(")") + 2).split(" ")[1]) || 0;
  } catch {
    return 0;
  }
}

/** Biến môi trường lúc khởi động của một tiến trình cùng người dùng; null nếu không đọc được. */
function processEnv(pid: number): Record<string, string> | null {
  try {
    const env: Record<string, string> = {};
    for (const kv of readFileSync(`/proc/${pid}/environ`, "utf8").split("\0")) {
      const i = kv.indexOf("=");
      if (i > 0) env[kv.slice(0, i)] = kv.slice(i + 1);
    }
    return env;
  } catch {
    return null;
  }
}

/**
 * Server master (chưa có khóa nào) có thể đang chạy ở cổng khác trên cùng thư mục dữ liệu: tìm trong /proc một server
 * LearnHarness khởi động trước tiến trình này mà thư mục dữ liệu (suy từ biến môi trường và thư mục làm việc của nó, theo
 * cùng quy tắc dataDir) là chính thư mục này (cùng thiết bị và inode, nên mọi đường dẫn tới nó đều khớp). Bỏ qua tổ tiên
 * của tiến trình này (vỏ tsx, tsx watch đang chạy lại nó). Chỉ xét tiến trình cũ hơn: hai server mới khởi động cùng lúc
 * do khóa socket ở trên phân xử, không chặn nhau ở đây; server đời mới tự đánh dấu (markSelf) nên không bị coi là server cũ.
 */
async function olderServerOn(dir: string): Promise<number | null> {
  const mine = Number(processStart(process.pid));
  const names = await readdir("/proc").catch(() => null);
  if (!names || !Number.isFinite(mine)) return null;
  const target = await stat(dir);
  const ancestors = new Set<number>();
  for (let p = process.pid; p > 0 && !ancestors.has(p); p = parentPid(p)) ancestors.add(p);
  for (const name of names) {
    const pid = Number(name);
    if (!Number.isInteger(pid) || pid <= 0 || ancestors.has(pid) || !isServerProcess(pid)) continue;
    if (!(Number(processStart(pid)) < mine)) continue;
    // Server đời mới (đang tranh khóa, hay vừa thua và đang thoát): khóa socket ở trên đã phân xử, không phải server cũ.
    if ((await holderPid(markerName(pid))) !== false) continue;
    const env = processEnv(pid);
    if (!env) continue;
    try {
      const theirs = await stat(resolve(readlinkSync(`/proc/${pid}/cwd`), dataDir(env, env.HOME || undefined)));
      if (theirs.dev === target.dev && theirs.ino === target.ino) return pid;
    } catch {
      // Tiến trình đã thoát, hay thư mục dữ liệu của nó không còn: không phải chủ của thư mục này.
    }
  }
  return null;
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
  // Đánh dấu trước khi tranh khóa: server mới khác thắng khóa thì nhận ra tiến trình này là đời mới, không nhường nó.
  await markSelf();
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
  const old = byPath !== false ? byPath ?? 0 : (await oldServerPid(dir, opts.isServer ?? isServerProcess)) ?? (await olderServerOn(dir));
  if (old !== null) {
    server.close();
    throw new DataDirLocked(old || null, dir);
  }
  server.unref();
  return () => { server.close(); };
}
