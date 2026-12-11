// Mở file nén ngay trong app: .zip bằng JSZip; .rar, .7z, .tar, .gz, .bz2, .xz, .cab bằng 7-Zip bản WebAssembly (7z-wasm).
import JSZip from "jszip";
import { fileKind } from "../shared/filetypes";

export type ArchiveEntry = { name: string; data: Uint8Array };
export type ArchiveContents = { entries: ArchiveEntry[]; skipped: string[] };

/** Số file tối đa lấy từ một file nén, cỡ tối đa của một file bên trong, và tổng dung lượng giải nén (chống "bom nén"). */
export const MAX_ARCHIVE_ENTRIES = 200;
export const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;

/** File ẩn và rác của macOS trong file nén. */
const hidden = (path: string) => /(^|\/)(__MACOSX|\.)/.test(path);
/** Cỡ tối đa của một file bên trong: file nén lồng (như .tar trong .xz) được tới mức tổng, tài liệu thì 20 MB. */
const limitFor = (name: string) => (fileKind(name) === "archive" ? MAX_ARCHIVE_BYTES : MAX_ENTRY_BYTES);

type Listed = { name: string; size: number | null; encrypted?: boolean };

/**
 * Chọn file theo thứ tự tên, trong các giới hạn. Cỡ chưa biết (một số kiểu nén không ghi cỡ) tính phỏng gấp 10 lần
 * cỡ file nén, để vẫn chặn được bom nén.
 */
function choose(list: Listed[], packed: number): { take: Listed[]; skipped: string[] } {
  const take: Listed[] = [];
  const skipped: string[] = [];
  let total = 0;
  for (const f of list.filter((x) => !hidden(x.name)).sort((a, b) => a.name.localeCompare(b.name, "vi", { numeric: true }))) {
    const size = f.size ?? packed * 10;
    if (f.encrypted) skipped.push(`${f.name} (có mật khẩu)`);
    else if (take.length >= MAX_ARCHIVE_ENTRIES || size > limitFor(f.name) || total + size > MAX_ARCHIVE_BYTES) skipped.push(f.name);
    else {
      take.push(f);
      total += size;
    }
  }
  return { take, skipped };
}

export async function zipEntries(bytes: Uint8Array): Promise<ArchiveContents> {
  const zip = await JSZip.loadAsync(bytes);
  // Cỡ giải nén JSZip đọc từ mục lục của zip (thuộc tính nội bộ, có ở mọi file đã nạp); không có thì coi như chưa biết.
  const size = (f: JSZip.JSZipObject) => (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? null;
  const files = Object.values(zip.files).filter((f) => !f.dir);
  const { take, skipped } = choose(files.map((f) => ({ name: f.name, size: size(f) })), bytes.length);
  const entries: ArchiveEntry[] = [];
  for (const t of take) {
    try {
      const data = await zip.file(t.name)!.async("uint8array");
      if (data.length > limitFor(t.name)) skipped.push(t.name);
      else entries.push({ name: t.name, data });
    } catch {
      skipped.push(`${t.name} (không giải nén được)`);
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

/** Các file nén khác zip, giải nén trong bộ nhớ bằng 7-Zip WebAssembly; không đụng tới ổ đĩa. */
export async function sevenZipEntries(bytes: Uint8Array, name: string): Promise<ArchiveContents> {
  const out: string[] = [];
  const err: string[] = [];
  // 7-Zip WebAssembly chỉ nạp khi gặp file nén khác zip.
  const { default: SevenZip } = await import("7z-wasm");
  const z = await SevenZip({ print: (l) => out.push(l), printErr: (l) => err.push(l), stdin: () => null as unknown as number });
  // Giữ đuôi gốc: với .gz/.bz2/.xz, 7-Zip lấy tên file bên trong từ tên file nén (bai.txt.gz chứa bai.txt).
  const base = name.replace(/^.*[\\/]/, "").replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(-120) || "file-nen";
  const arc = `/${base}`;
  z.FS.writeFile(arc, bytes);
  // -bd: không in tiến độ; -pnone: file có mật khẩu thì báo lỗi ngay thay vì chờ nhập mật khẩu.
  const run = (args: string[]) => (z.callMain(args) as unknown as number) ?? 0;
  if (run(["l", "-slt", "-ba", "-bd", "-pnone", arc]) >= 2) {
    throw new Error(err.find((l) => /error|cannot|not archive/i.test(l))?.trim() || "không mở được file nén");
  }
  const listed = parseListing(out, base.replace(/\.[^.]*$/, "") || base);
  const { take, skipped } = choose(listed, bytes.length);
  if (!take.length) return { entries: [], skipped };
  // Lấy hết thì giải nén cả file; chỉ lấy một phần thì đưa danh sách (-spd: tên là tên thật, không phải mẫu * ?).
  const some = take.length < listed.length;
  if (some) z.FS.writeFile("/danh-sach.txt", take.map((t) => t.name).join("\n"));
  run(["x", "-o/out", "-y", "-bd", "-pnone", "-spd", "-scsUTF-8", arc, ...(some ? ["@/danh-sach.txt"] : [])]);
  const entries: ArchiveEntry[] = [];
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
  const got = new Set(entries.map((e) => e.name));
  for (const t of take) if (!got.has(t.name)) skipped.push(`${t.name} (không giải nén được)`);
  entries.sort((a, b) => a.name.localeCompare(b.name, "vi", { numeric: true }));
  for (const e of entries) if (e.data.length > limitFor(e.name)) skipped.push(e.name);
  return { entries: entries.filter((e) => e.data.length <= limitFor(e.name) && !hidden(e.name)), skipped };
}
