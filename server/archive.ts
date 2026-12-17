// Mở file nén ngay trong app: .zip bằng JSZip; .rar, .7z, .tar, .gz, .bz2, .xz, .cab bằng 7-Zip bản WebAssembly (7z-wasm),
// chạy trong tiến trình con (archive-worker.ts) có giới hạn thời gian.
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { fileKind } from "../shared/filetypes";

export type ArchiveEntry = { name: string; data: Uint8Array };
export type ArchiveContents = { entries: ArchiveEntry[]; skipped: string[] };

/** Số file tối đa lấy từ một file nén, cỡ tối đa của một file bên trong, và tổng dung lượng giải nén (chống "bom nén"). */
export const MAX_ARCHIVE_ENTRIES = 200;
export const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
/**
 * Bảng tính (xlsx, ods…) nén rất tốt, nên file thật cũng hay bung ra quá 100 MB; SheetJS chỉ đọc 20.000 hàng đầu. Đo: bảng
 * số tốn khoảng 4–5 MB RAM mỗi MB giải nén (160 MB: 0,7 GB, 2,2 giây). Bảng nhiều chữ tốn hơn nhiều, vì SheetJS đọc trọn bảng
 * chuỗi dùng chung (sharedStrings.xml) dù chỉ lấy 20.000 hàng: khoảng 14 MB RAM mỗi MB (95 MB: 1,4 GB, 6 giây), nên phần đó có
 * trần riêng MAX_SHARED_STRINGS_BYTES (khoảng 0,7 GB, 2,6 giây). Trần đó áp cho mọi phần trừ trang tính (cả content.xml của
 * ODS, chứa trọn bảng), hình và những phần SheetJS không đọc (pivot, Power Pivot, đối tượng nhúng, biểu đồ): .xlsb để bảng
 * chuỗi ở sharedStrings.bin, và file có thể đặt tên phần khác (SheetJS tìm theo kiểu nội dung, không theo tên). Phần khai là
 * bảng chuỗi trong [Content_Types].xml luôn chịu trần đó, dù tên được miễn.
 */
export const MAX_SHEET_BYTES = 200 * 1024 * 1024;
export const MAX_SHARED_STRINGS_BYTES = 50 * 1024 * 1024;
/** Trần cho từng file bên trong và cho tổng; test truyền trần nhỏ để không phải tạo file hàng GB. */
export type Limits = { entry: number; total: number };
const LIMITS: Limits = { entry: MAX_ENTRY_BYTES, total: MAX_ARCHIVE_BYTES };
/** 7-Zip chạy quá lâu (file nén độc hại, máy quá chậm) thì dừng tiến trình con. */
const SEVEN_ZIP_MS = 60_000;

/** File ẩn và rác của macOS trong file nén. */
const hidden = (path: string) => /(^|\/)(__MACOSX|\.)/.test(path);
/** Cỡ tối đa của một file bên trong: file nén lồng (như .tar trong .xz) được tới mức tổng, tài liệu thì 20 MB. */
const limitFor = (name: string, l: Limits) => (fileKind(name) === "archive" ? l.total : l.entry);
const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/** Một phần trong file nén giải nén ra quá trần. */
export class TooBig extends Error {
  constructor(name: string, max: number) {
    super(`${name} giải nén ra hơn ${mb(max)}`);
  }
}

type Listed = { name: string; size: number | null; encrypted?: boolean };

/**
 * Chọn file theo thứ tự tên, trong các giới hạn. Cỡ chưa biết (một số kiểu nén không ghi cỡ) tính phỏng gấp 10 lần
 * cỡ file nén; lúc giải nén vẫn đếm byte thật và dừng ở trần. File nén một luồng (.bz2) thì không đoán: chỉ có một file,
 * giải nén ra stdout có đếm byte, nên trần được giữ mà không bỏ nhầm file hợp lệ nén tốt hơn 10 lần.
 */
function choose(list: Listed[], packed: number, l: Limits): { take: Listed[]; skipped: string[] } {
  const take: Listed[] = [];
  const skipped: string[] = [];
  let total = 0;
  for (const f of list.filter((x) => !hidden(x.name)).sort((a, b) => a.name.localeCompare(b.name, "vi", { numeric: true }))) {
    const size = f.size ?? (list.length === 1 ? 0 : packed * 10);
    if (f.encrypted) skipped.push(`${f.name} (có mật khẩu)`);
    else if (take.length >= MAX_ARCHIVE_ENTRIES || size > limitFor(f.name, l) || total + size > l.total) skipped.push(f.name);
    else {
      take.push(f);
      total += size;
    }
  }
  return { take, skipped };
}

/**
 * Giải nén một mục của zip, đếm byte trong lúc giải nén và dừng ngay khi vượt `max`. Không tin cỡ ghi trong mục lục của
 * zip: mục lục khai gian được, còn JSZip giải nén trọn vào bộ nhớ trước khi so. keep false: chỉ đếm, không giữ dữ liệu.
 */
function inflate(f: JSZip.JSZipObject, max: number, keep = true): Promise<{ data: Uint8Array; size: number }> {
  return new Promise((resolve, reject) => {
    const parts: Uint8Array[] = [];
    let n = 0;
    let done = false;
    // internalStream có trong JSZip nhưng thiếu trong khai báo kiểu: luồng từng khúc, tạm dừng được.
    type Stream = { on(ev: string, cb: (x: never) => void): Stream; pause(): void; resume(): void };
    const s = (f as unknown as { internalStream(t: "uint8array"): Stream }).internalStream("uint8array");
    s.on("data", (chunk: Uint8Array) => {
      if (done) return;
      n += chunk.length;
      if (n > max) {
        done = true;
        s.pause();
        reject(new TooBig(f.name, max));
      } else if (keep) parts.push(chunk);
    });
    s.on("error", (e: Error) => { if (!done) { done = true; reject(e); } });
    s.on("end", () => { if (!done) { done = true; resolve({ data: new Uint8Array(Buffer.concat(parts)), size: n }); } });
    s.resume();
  });
}

export type OpenZip = {
  zip: JSZip;
  /** Bytes của một mục (null nếu không có), có trần riêng `max` và trần tổng của cả zip. */
  bytes(f: JSZip.JSZipObject | string, max?: number): Promise<Uint8Array | null>;
  text(f: JSZip.JSZipObject | string, max?: number): Promise<string | null>;
};

/** Mở zip để đọc từng mục: mọi lần đọc cộng vào một trần tổng (mặc định 100 MB), chống bom nén. */
export async function openZip(bytes: Uint8Array, total = MAX_ARCHIVE_BYTES): Promise<OpenZip> {
  const zip = await JSZip.loadAsync(bytes);
  let used = 0;
  const read = async (f: JSZip.JSZipObject | string, max = Infinity) => {
    const file = typeof f === "string" ? zip.file(f) : f;
    if (!file) return null;
    const { data, size } = await inflate(file, Math.min(max, total - used));
    used += size;
    return data;
  };
  return { zip, bytes: read, text: async (f, max) => { const d = await read(f, max); return d && new TextDecoder().decode(d); } };
}

/**
 * Kiểm cỡ giải nén thật của cả zip (đếm, không giữ dữ liệu) trước khi đưa cho thư viện tự mở zip (mammoth, SheetJS): các
 * thư viện đó giải nén trọn mọi phần vào bộ nhớ.
 */
export async function checkZipSize(bytes: Uint8Array, total = MAX_ARCHIVE_BYTES, part?: { except: RegExp; types: RegExp; max: number; why: string }): Promise<void> {
  const zip = await JSZip.loadAsync(bytes);
  const key = (name: string) => name.toLowerCase().replace(/\\/g, "/").replace(/^\//, "");
  // Thư viện tìm phần theo kiểu khai trong [Content_Types].xml, không theo tên: phần khai kiểu `types` luôn chịu trần riêng,
  // dù tên nằm trong `except` (chống giấu bảng chuỗi ở xl/model/ hay content.xml).
  const ct = part && zip.file(/^\[content_types\]\.xml$/i)[0];
  const declared = new Set<string>();
  if (part && ct) {
    for (const [tag] of new TextDecoder().decode((await inflate(ct, 1024 * 1024)).data).matchAll(/<(?:\w+:)?Override\b[^>]*>/g)) {
      const name = /PartName\s*=\s*["']([^"']*)/.exec(tag)?.[1];
      if (name && part.types.test(tag)) declared.add(key(name));
    }
  }
  let used = 0;
  for (const f of Object.values(zip.files)) {
    if (f.dir) continue;
    // Trần riêng (part) cho mọi phần trừ `except`; vượt thì báo lý do dễ hiểu (why) kèm tên phần.
    const own = part && (!part.except.test(f.name) || declared.has(key(f.name))) ? part.max : Infinity;
    const max = Math.min(total - used, own);
    used += (await inflate(f, max, false).catch((e) => {
      if (!(e instanceof TooBig)) throw e;
      throw max === own ? new Error(`${part!.why} (phần ${f.name.replace(/^.*\//, "")} giải nén ra hơn ${mb(own)})`) : new TooBig("file", total);
    })).size;
  }
}

export async function zipEntries(bytes: Uint8Array, l: Limits = LIMITS): Promise<ArchiveContents> {
  const z = await openZip(bytes, l.total);
  // Cỡ giải nén JSZip đọc từ mục lục của zip (thuộc tính nội bộ, có ở mọi file đã nạp); không có thì coi như chưa biết.
  const size = (f: JSZip.JSZipObject) => (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? null;
  const files = Object.values(z.zip.files).filter((f) => !f.dir);
  const { take, skipped } = choose(files.map((f) => ({ name: f.name, size: size(f) })), bytes.length, l);
  const entries: ArchiveEntry[] = [];
  for (const t of take) {
    try {
      entries.push({ name: t.name, data: (await z.bytes(t.name, limitFor(t.name, l)))! });
    } catch (e) {
      skipped.push(e instanceof TooBig ? `${t.name} (giải nén ra quá lớn)` : `${t.name} (không giải nén được)`);
    }
  }
  return { entries, skipped };
}

/**
 * Phần "-slt" của 7-Zip: các khối "Khóa = giá trị" cách nhau bằng dòng trống, mỗi khối một mục. Kiểu nén một file
 * (.bz2, .xz) không ghi tên file bên trong: 7-Zip đặt tên theo file nén bỏ đuôi, `unnamed` là tên đó.
 */
function parseListing(lines: string[], unnamed: string): Listed[] {
  const out: Listed[] = [];
  let cur: Record<string, string> = {};
  const push = () => {
    const name = cur.Path ?? (cur.Size !== undefined || cur["Packed Size"] !== undefined ? unnamed : undefined);
    if (name !== undefined && cur.Folder !== "+" && !(cur.Attributes ?? "").startsWith("D")) {
      out.push({ name, size: cur.Size ? Number(cur.Size) : null, encrypted: cur.Encrypted === "+" });
    }
    cur = {};
  };
  for (const raw of lines) {
    // Bỏ phần chữ tiến độ (xóa lùi bằng \b) còn dính ở đầu dòng.
    const line = raw.replace(/^[\s\S]*\x08/, "");
    const m = line.match(/^([\w ]+?) = (.*)$/);
    if (m) cur[m[1]] = m[2];
    else if (!line.trim()) push();
  }
  push();
  return out;
}

type WorkerReply = { ok: true; result: ArchiveContents } | { ok: false; error: string };

/**
 * Các file nén khác zip, giải nén bằng 7-Zip trong một tiến trình con: file nén độc hại (giải nén rất lâu, hay làm 7-Zip
 * hết bộ nhớ) chỉ làm hỏng tiến trình con, không làm đứng hay sập server. Quá SEVEN_ZIP_MS thì dừng tiến trình con.
 */
export function sevenZipEntries(bytes: Uint8Array, name: string, l: Limits = LIMITS, ms = SEVEN_ZIP_MS): Promise<ArchiveContents> {
  // Server chạy bằng tsx thì tiến trình con nhận lại loader đó; chạy từ nơi khác (vitest) thì nạp tsx để đọc được file .ts.
  const execArgv = process.execArgv.some((a) => a.includes("tsx")) ? process.execArgv : ["--import", "tsx"];
  const proc = fork(fileURLToPath(new URL("./archive-worker.ts", import.meta.url)), [], { execArgv, serialization: "advanced", stdio: ["ignore", "inherit", "inherit", "ipc"] });
  let timer: NodeJS.Timeout | undefined;
  return new Promise<ArchiveContents>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("giải nén quá lâu, đã dừng")), ms);
    proc.once("message", (m: WorkerReply) => (m.ok ? resolve(m.result) : reject(new Error(m.error))));
    // "on", không phải "once": không tạo được tiến trình con thì Node phát hai lỗi (spawn ENOENT, rồi write EPIPE của lệnh send);
    // lỗi thứ hai không ai nhận thì làm sập server.
    proc.on("error", reject);
    proc.once("exit", (code, sig) => reject(new Error(`7-Zip dừng bất thường (${sig ?? `mã ${code}`})`)));
    proc.send({ bytes, name, limits: l });
  }).finally(() => {
    clearTimeout(timer);
    proc.kill("SIGKILL");
  });
}

/** Phần chạy trong tiến trình con (archive-worker.ts): giải nén trong bộ nhớ bằng 7-Zip WebAssembly, không đụng tới ổ đĩa. */
export async function sevenZipInProcess(bytes: Uint8Array, name: string, l: Limits): Promise<ArchiveContents> {
  const out: string[] = [];
  const err: string[] = [];
  // 7-Zip WebAssembly chỉ nạp khi gặp file nén khác zip.
  const { default: SevenZip } = await import("7z-wasm");
  const z = await SevenZip({ print: (line) => out.push(line), printErr: (line) => err.push(line), stdin: () => null as unknown as number });
  // Giữ đuôi gốc: với .gz/.bz2/.xz, 7-Zip lấy tên file bên trong từ tên file nén (bai.txt.gz chứa bai.txt).
  const base = name.replace(/^.*[\\/]/, "").replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(-120) || "file-nen";
  const arc = `/${base}`;
  z.FS.writeFile(arc, bytes);
  // -bd: không in tiến độ; -pnone: file có mật khẩu thì báo lỗi ngay thay vì chờ nhập mật khẩu.
  const run = (args: string[]) => (z.callMain(args) as unknown as number) ?? 0;
  if (run(["l", "-slt", "-ba", "-bd", "-pnone", arc]) >= 2) {
    throw new Error(err.find((line) => /error|cannot|not archive/i.test(line))?.trim() || "không mở được file nén");
  }
  const listed = parseListing(out, base.replace(/\.[^.]*$/, "") || base);
  const { take, skipped } = choose(listed, bytes.length, l);
  if (!take.length) return { entries: [], skipped };
  // File nén một luồng (.gz, .bz2, .xz: cỡ ghi trong file có thể sai hoặc không có) và file chưa biết cỡ: giải nén ra stdout,
  // đếm byte, dừng ở trần. Còn lại theo cỡ trong danh sách của 7-Zip (tar, 7z, rar ghi cỡ thật của từng file).
  const streamed = take.filter((t) => t.size === null || listed.length === 1);
  const bulk = take.filter((t) => !streamed.includes(t));
  const entries: ArchiveEntry[] = [];
  let used = 0;
  if (bulk.length) {
    // Lấy hết thì giải nén cả file; chỉ lấy một phần thì đưa danh sách (-spd: tên là tên thật, không phải mẫu * ?).
    const some = bulk.length < listed.length;
    if (some) z.FS.writeFile("/danh-sach.txt", bulk.map((t) => t.name).join("\n"));
    run(["x", "-o/out", "-y", "-bd", "-pnone", "-spd", "-scsUTF-8", arc, ...(some ? ["@/danh-sach.txt"] : [])]);
    const walk = (dir: string, prefix: string) => {
      for (const n of z.FS.readdir(dir) as string[]) {
        if (n === "." || n === "..") continue;
        const path = `${dir}/${n}`;
        if (z.FS.isDir(z.FS.stat(path).mode)) walk(path, `${prefix}${n}/`);
        else entries.push({ name: `${prefix}${n}`, data: new Uint8Array(z.FS.readFile(path) as Uint8Array) });
      }
    };
    try {
      walk("/out", "");
    } catch {
      // Không có thư mục kết quả: không giải nén được file nào.
    }
    used = entries.reduce((n, e) => n + e.data.length, 0);
  }
  for (const t of streamed) {
    const max = Math.min(limitFor(t.name, l), l.total - used);
    const data = await streamOut(SevenZip, bytes, arc, listed.length === 1 ? null : t.name, max);
    if (data === "too-big") skipped.push(`${t.name} (giải nén ra quá lớn)`);
    else if (data) {
      entries.push({ name: t.name, data });
      used += data.length;
    }
  }
  const got = new Set(entries.map((e) => e.name));
  for (const t of take) if (!got.has(t.name) && !skipped.some((x) => x.startsWith(`${t.name} (`))) skipped.push(`${t.name} (không giải nén được)`);
  entries.sort((a, b) => a.name.localeCompare(b.name, "vi", { numeric: true }));
  for (const e of entries) if (e.data.length > limitFor(e.name, l)) skipped.push(e.name);
  return { entries: entries.filter((e) => e.data.length <= limitFor(e.name, l) && !hidden(e.name)), skipped };
}

/**
 * Giải nén một file ra stdout của một bản 7-Zip riêng, đếm từng byte; quá `max` thì báo lỗi ghi cho 7-Zip để nó dừng ngay.
 * file null: file nén chỉ có một file (.gz, .bz2…). Trả "too-big" khi vượt trần, null khi không giải nén được.
 */
async function streamOut(SevenZip: typeof import("7z-wasm").default, bytes: Uint8Array, arc: string, file: string | null, max: number): Promise<Uint8Array | "too-big" | null> {
  const parts: Uint8Array[] = [];
  let buf = new Uint8Array(64 * 1024);
  let at = 0;
  let total = 0;
  let over = false;
  const err: string[] = [];
  const z = await SevenZip({
    print: () => {}, printErr: (line) => err.push(line), stdin: () => null as unknown as number,
    stdout: (c: number) => {
      if (++total > max) {
        over = true;
        throw new Error("quá trần");
      }
      if (at === buf.length) {
        parts.push(buf);
        buf = new Uint8Array(64 * 1024);
        at = 0;
      }
      buf[at++] = c;
    },
  });
  z.FS.writeFile(arc, bytes);
  // -so: ra stdout; -bso0 -bsp0: không in thông báo hay tiến độ lẫn vào dữ liệu.
  let code = 0;
  try {
    code = (z.callMain(["e", "-so", "-bso0", "-bsp0", "-bd", "-pnone", "-spd", arc, ...(file ? [file] : [])]) as unknown as number) ?? 0;
  } catch {
    code = 2;
  }
  if (over) return "too-big";
  // Byte thừa sau phần nén (đệm số 0 khi chép qua băng hay máy chủ): 7-Zip báo lỗi nhưng dữ liệu đã giải nén đủ. Lỗi khác là hỏng.
  const trailingOnly = err.some((e) => /^ERROR:/.test(e)) && err.every((e) => !/^ERROR:/.test(e) || /data after the end of the payload/i.test(e));
  if (code >= 2 && !(trailingOnly && total > 0)) return null;
  parts.push(buf.subarray(0, at));
  return new Uint8Array(Buffer.concat(parts));
}
