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

test("the graph page takes only notes, up to one import's worth: attachments in a vault folder do not use up the places", async () => {
  const { MAX_IMPORT_NOTES, isNoteFile } = await import("../shared/filetypes");
  const vault = folder("Vault", [...Array.from({ length: 5 }, (_, i) => file(`anh-${i}.png`)), ...Array.from({ length: 25 }, (_, i) => file(`ghi-chu-${i}.md`))]);
  const got = await collectFiles(drop(vault), MAX_IMPORT_NOTES, isNoteFile);
  expect(got.files).toHaveLength(20);
  expect(got.files.every((f) => f.name.endsWith(".md"))).toBe(true);
  expect(got.skipped).toBe(10);
});

test("R40-08: files dropped on one place are not handed to another place the learner moved to while they were read", async () => {
  const { sameTarget } = await import("../web/src/drop");
  const a = { label: "Thả để thêm vào kho tài liệu của môn A", owner: "subject:a", onFiles: () => {} };
  const aAgain = { ...a, onFiles: () => {} };
  const b = { label: "Thả để thêm vào kho tài liệu của môn B", owner: "subject:b", onFiles: () => {} };
  expect(sameTarget(a, aAgain)).toBe(true);
  expect(sameTarget(a, b)).toBe(false);
  expect(sameTarget(a, null)).toBe(false);
  expect(sameTarget(null, b)).toBe(false);
  expect(sameTarget(null, null)).toBe(true);
});
