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
