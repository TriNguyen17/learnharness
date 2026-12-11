import { expect, test } from "vitest";
import { collectFiles } from "../web/src/drop";

type Entry = { isFile: boolean; isDirectory: boolean; name: string; file?(ok: (f: File) => void): void; createReader?(): { readEntries(ok: (es: Entry[]) => void): void } };
const file = (name: string): Entry => ({ isFile: true, isDirectory: false, name, file: (ok) => ok(new File(["x"], name)) });
/** Thư mục trả con theo từng lô 20 mục, như readEntries của Chrome trả theo lô. */
const folder = (name: string, children: Entry[]): Entry => ({
  isFile: false, isDirectory: true, name,
  createReader: () => {
    let at = 0;
    return { readEntries: (ok) => { ok(children.slice(at, at + 20)); at += 20; } };
  },
});
const drop = (...entries: Entry[]) => ({ items: entries.map((e) => ({ kind: "file", webkitGetAsEntry: () => e })), files: [] }) as unknown as DataTransfer;

test("a dropped folder over the limit takes the first files and counts the rest as skipped, not dropped silently", async () => {
  const dir = folder("Bài giảng", [...Array.from({ length: 45 }, (_, i) => file(`bai-${i}.pdf`)), file("setup.exe"), file("cai-dat.msi")]);
  const session = await collectFiles(drop(dir));
  expect(session.files).toHaveLength(30);
  expect(session.skipped).toBe(17);
  // Kho tài liệu của môn nhận tới 200 file.
  const library = await collectFiles(drop(dir), 200);
  expect(library.files).toHaveLength(45);
  expect(library.skipped).toBe(2);
});
