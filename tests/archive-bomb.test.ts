// Bom nén: file nhỏ bung ra rất lớn. App phải đếm byte thật trong lúc giải nén và dừng ở trần, không tin cỡ khai trong file.
import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { expect, test } from "vitest";
import { checkZipSize, openZip, sevenZipEntries, zipEntries } from "../server/archive";

const big = (n: number) => new TextEncoder().encode("a".repeat(n));

/** Zip có mục lục khai gian: cỡ giải nén ghi 100 byte cho một file thật ra `n` byte. */
async function lyingZip(n: number): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("to.txt", big(n));
  zip.file("nho.txt", "Nội dung nhỏ");
  const b = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i + 4 <= b.length; i++) {
    const sig = v.getUint32(i, true);
    // Đầu mục cục bộ (cỡ ở byte 22) và mục trong danh mục trung tâm (cỡ ở byte 24) của to.txt.
    if (sig === 0x04034b50 && v.getUint32(i + 22, true) === n) v.setUint32(i + 22, 100, true);
    if (sig === 0x02014b50 && v.getUint32(i + 24, true) === n) v.setUint32(i + 24, 100, true);
  }
  return b;
}

test("a zip whose index understates a file's size stops unpacking it at the limit", async () => {
  const r = await zipEntries(await lyingZip(3_000_000), { entry: 1_000_000, total: 2_000_000 });
  expect(r.entries.map((e) => e.name)).toEqual(["nho.txt"]);
  expect(r.skipped).toEqual(["to.txt (giải nén ra quá lớn)"]);
});

test("a document zip (docx, xlsx…) is measured before a library unpacks it whole; reads through openZip share one total limit", async () => {
  const zip = new JSZip();
  zip.file("word/document.xml", big(1_500_000));
  zip.file("word/styles.xml", big(1_500_000));
  const b = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  await expect(checkZipSize(b, 2_000_000)).rejects.toThrow("giải nén ra hơn");
  await expect(checkZipSize(b, 4_000_000)).resolves.toBeUndefined();
  const z = await openZip(b, 2_000_000);
  expect((await z.text("word/document.xml"))!.length).toBe(1_500_000);
  await expect(z.text("word/styles.xml")).rejects.toThrow("giải nén ra hơn");
});

test("a 785-byte .bz2 that unpacks to 1 GB is stopped at the limit instead of filling memory", async () => {
  const bytes = new Uint8Array(await readFile(new URL("./fixtures/zeros-1g.bz2", import.meta.url)));
  const r = await sevenZipEntries(bytes, "zeros-1g.txt.bz2");
  expect(r.entries).toEqual([]);
  expect(r.skipped).toEqual(["zeros-1g.txt (giải nén ra quá lớn)"]);
});

test("7-Zip that runs past its time limit is stopped", async () => {
  const bytes = new Uint8Array(await readFile(new URL("./fixtures/zeros-1g.bz2", import.meta.url)));
  await expect(sevenZipEntries(bytes, "zeros-1g.txt.bz2", { entry: 2 ** 31, total: 2 ** 31 }, 50)).rejects.toThrow("quá lâu");
});

test("a 7-Zip child process that cannot be started fails that archive instead of crashing the server with a second, unhandled error", async () => {
  const real = process.execPath;
  process.execPath = "/khong/co/node";
  try {
    await expect(sevenZipEntries(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), "a.7z")).rejects.toThrow();
    // Lỗi thứ hai (ghi vào kênh IPC đã đóng) đến sau một nhịp: chờ để vitest kịp bắt nếu nó không có ai nhận.
    await new Promise((r) => setTimeout(r, 200));
  } finally {
    process.execPath = real;
  }
});

test("a .gz with zero padding after its end is still read, and a valid .bz2 of an unknown unpacked size is read rather than skipped on a guessed size", async () => {
  const { gzipSync } = await import("node:zlib");
  const text = "Bài học về đạo hàm.\n".repeat(400);
  const gz = new Uint8Array(Buffer.concat([gzipSync(text), Buffer.alloc(512)]));
  const r = await sevenZipEntries(gz, "bai.txt.gz");
  expect(r.skipped).toEqual([]);
  expect(new TextDecoder().decode(r.entries[0].data)).toBe(text);
  // Bị hỏng thật (cắt giữa chừng) thì vẫn báo không giải nén được.
  const cut = await sevenZipEntries(gzipSync(text).subarray(0, 60), "bai.txt.gz");
  expect(cut.entries).toEqual([]);
  // .bz2 không ghi cỡ: 2 KB nén, 200 KB chữ, trần 100 KB một file. Đoán "gấp 10 lần" cỡ nén thì không vượt; đếm thật thì vượt.
  const { execFileSync } = await import("node:child_process");
  const words = Array.from({ length: 30_000 }, (_, i) => `tu${(i * 7919) % 1000}`).join(" ");
  const bz = new Uint8Array(execFileSync("bzip2", ["-c"], { input: words }));
  const small = { entry: 10 * bz.length, total: 10 * bz.length };
  const ok = await sevenZipEntries(bz, "bai.txt.bz2", { entry: words.length + 10, total: words.length + 10 });
  expect(new TextDecoder().decode(ok.entries[0].data)).toBe(words);
  expect((await sevenZipEntries(bz, "bai.txt.bz2", small)).skipped).toEqual(["bai.txt (giải nén ra quá lớn)"]);
}, 60_000);
