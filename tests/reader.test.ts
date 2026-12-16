import JSZip from "jszip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, test, vi } from "vitest";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { MAX_SCAN_PAGES, readMaterial } from "../server/reader";
import { DEFAULT_SETTINGS } from "../server/store/settings";

async function blankPdf(pages: number): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage([200, 200]);
  return d.save();
}

/** Bytes bắt đầu bằng chữ ký PNG: app nhận dạng ảnh theo nội dung, không theo đuôi. */
const png = (...rest: number[]) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...rest]);

const deps = (seen: EngineRequest[]) => ({
  loadSettings: async () => DEFAULT_SETTINGS,
  engineFor: () => new FakeEngine((r) => { seen.push(r); return { text: "$x^2$ chép từ ảnh" }; }),
});

test("readMaterial sends an image to the reader role and stores the transcription as an image material with usage", async () => {
  const seen: EngineRequest[] = [];
  const m = await readMaterial("bai.PNG", png(1, 2, 3), deps(seen));
  expect(m).toMatchObject({ name: "bai.PNG", kind: "image", text: "$x^2$ chép từ ảnh", truncated: false });
  expect(m.usage?.role).toBe("reader");
  expect(seen[0].role).toBe("reader");
  expect(seen[0].model).toBe("sonnet");
  expect(seen[0].attachments).toEqual([{ mediaType: "image/png", data: Buffer.from(png(1, 2, 3)).toString("base64") }]);
});

test("readMaterial reads text files locally without calling Claude", async () => {
  const seen: EngineRequest[] = [];
  const m = await readMaterial("a.md", new TextEncoder().encode("# Xin chào"), deps(seen));
  expect(m).toMatchObject({ kind: "text", text: "# Xin chào", usage: null });
  expect(seen).toHaveLength(0);
});

test("a PDF without text is treated as a scan: first pages only, sent as a document, marked truncated when longer", async () => {
  const seen: EngineRequest[] = [];
  const m = await readMaterial("scan.pdf", await blankPdf(MAX_SCAN_PAGES + 3), deps(seen));
  expect(m.kind).toBe("scan");
  expect(m.truncated).toBe(true);
  const att = seen[0].attachments![0];
  expect(att.mediaType).toBe("application/pdf");
  expect((await PDFDocument.load(Buffer.from(att.data, "base64"))).getPageCount()).toBe(MAX_SCAN_PAGES);
});

/** PDF mỗi trang chỉ có vài chữ in sẵn (dấu chìm của app scan, số trang): phần chữ thật nằm trong ảnh. */
async function stampedPdf(pages: number, stamp: (i: number) => string): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([200, 200]).drawText(stamp(i), { x: 10, y: 10, size: 8, font });
  return d.save();
}

test("a scanned PDF whose only text is a watermark line or a page number on each page is still read as a scan", async () => {
  for (const stamp of [() => "Scanned by CamScanner", (i: number) => `Scanned with CamScanner ${i + 1}`, (i: number) => `${i + 1}`]) {
    const seen: EngineRequest[] = [];
    const m = await readMaterial("scan.pdf", await stampedPdf(10, stamp), deps(seen));
    expect(m.kind).toBe("scan");
    expect(seen).toHaveLength(1);
  }
});

test("a 1–2 page phone scan with a watermark, or a scan with a typed cover page, is read as a scan", async () => {
  for (const [n, stamp] of [[1, () => "Scanned with CamScanner"], [2, () => "Scanned by CamScanner"], [5, (i: number) => (i ? "Scanned with CamScanner" : "Bai tap chuong 3 - Dao ham va ung dung")]] as const) {
    const seen: EngineRequest[] = [];
    const m = await readMaterial("scan.pdf", await stampedPdf(n, stamp), deps(seen));
    expect(m.kind, `${n} trang`).toBe("scan");
  }
});

test("a long scan whose last pages have real text keeps that text after the transcription of its first pages", async () => {
  const seen: EngineRequest[] = [];
  const m = await readMaterial("scan.pdf", await stampedPdf(50, (i) => (i < 45 ? "Scanned by CamScanner" : `Loi giai bai ${i + 1} viet bang may`)), deps(seen));
  expect(m.kind).toBe("scan");
  expect(m.text).toContain("$x^2$ chép từ ảnh");
  for (const p of [46, 50]) expect(m.text).toContain(`Loi giai bai ${p} viet bang may`);
  // Trang 21–45 chỉ có ảnh và không được đọc: tài liệu vẫn là bị cắt.
  expect(m.truncated).toBe(true);
});

test("a mostly-picture PDF inside a zip keeps the text of its text pages (marked truncated), since no AI reads the pictures there", async () => {
  const pdf = await stampedPdf(8, (i) => (i === 2 || i === 5 ? `De thi trang ${i + 1} co chu` : ""));
  const zip = new JSZip();
  zip.file("de-thi.pdf", pdf);
  zip.file("ghi-chu.txt", "Ghi chú.");
  const seen: EngineRequest[] = [];
  const m = await readMaterial("de.zip", new Uint8Array(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })), deps(seen));
  expect(m.text).toContain("De thi trang 3 co chu");
  expect(m.text).toContain("De thi trang 6 co chu");
  expect(m.text).not.toContain("Không đọc");
  expect(m.truncated).toBe(true);
  expect(seen).toHaveLength(0);
  // Thả thẳng PDF đó: vẫn là bản scan, AI đọc ảnh.
  expect((await readMaterial("de-thi.pdf", pdf, deps(seen))).kind).toBe("scan");
});

test("a short PDF with real text on each page is read locally, not as a scan", async () => {
  const seen: EngineRequest[] = [];
  const m = await readMaterial("slides.pdf", await stampedPdf(4, (i) => ["Đạo hàm", "Giới hạn của tỉ số", "Quy tắc chuỗi", "Bài tập"][i].normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")), deps(seen));
  expect(m.kind).toBe("pdf");
  expect(seen).toHaveLength(0);
});

test("an image over 5 MB that cannot be decoded for shrinking is refused before calling Claude", async () => {
  const seen: EngineRequest[] = [];
  const big = new Uint8Array(5 * 1024 * 1024 + 1);
  big.set([0xff, 0xd8, 0xff, 0xe0]);
  await expect(readMaterial("big.jpg", big, deps(seen))).rejects.toThrow(/Không đọc được ảnh JPEG big\.jpg/);
  expect(seen).toHaveLength(0);
});

test("the same image dropped again is read from the cache: no second model call, no usage", async () => {
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const cacheDir = join(await mkdtemp(join(tmpdir(), "lh-ocr-")), "ocr-cache");
  const seen: EngineRequest[] = [];
  const first = await readMaterial("a.png", png(9, 9, 9), { ...deps(seen), cacheDir });
  const again = await readMaterial("b.png", png(9, 9, 9), { ...deps(seen), cacheDir });
  expect(seen).toHaveLength(1);
  expect(again.text).toBe(first.text);
  expect(again.usage).toBeNull();
  await readMaterial("c.png", png(1, 1, 1), { ...deps(seen), cacheDir });
  expect(seen).toHaveLength(2);
});

test("a long scanned PDF dropped again later is read from the cache, although each cut of its first pages differs", async () => {
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const cacheDir = join(await mkdtemp(join(tmpdir(), "lh-ocr-")), "ocr-cache");
  const seen: EngineRequest[] = [];
  const pdf = await blankPdf(MAX_SCAN_PAGES + 3);
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-11T08:00:00Z"));
    const first = await readMaterial("scan.pdf", pdf, { ...deps(seen), cacheDir });
    vi.setSystemTime(new Date("2026-12-11T09:30:00Z"));
    const again = await readMaterial("scan.pdf", pdf, { ...deps(seen), cacheDir });
    expect(seen).toHaveLength(1);
    expect(again).toMatchObject({ kind: "scan", text: first.text, truncated: true, usage: null });
  } finally {
    vi.useRealTimers();
  }
});

test("the reading cache is kept per engine and model: switching the reader's model or engine reads the image again", async () => {
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const cacheDir = join(await mkdtemp(join(tmpdir(), "lh-ocr-")), "ocr-cache");
  const seen: EngineRequest[] = [];
  const withModel = (model: string) => ({ ...deps(seen), cacheDir, loadSettings: async () => ({ ...DEFAULT_SETTINGS, roles: { ...DEFAULT_SETTINGS.roles, reader: { ...DEFAULT_SETTINGS.roles.reader, model } } }) });
  await readMaterial("a.png", png(7, 7, 7), withModel("sonnet"));
  await readMaterial("a.png", png(7, 7, 7), withModel("sonnet"));
  expect(seen).toHaveLength(1);
  await readMaterial("a.png", png(7, 7, 7), withModel("opus"));
  expect(seen).toHaveLength(2);
  // Cùng model nhưng engine khác (ví dụ chữ do engine demo chép): không dùng lại.
  const other = new FakeEngine((r) => { seen.push(r); return { text: "chữ thật" }; });
  Object.defineProperty(other, "id", { value: "claude" });
  const real = await readMaterial("a.png", png(7, 7, 7), { ...withModel("sonnet"), engineFor: () => other });
  expect(seen).toHaveLength(3);
  expect(real.text).toBe("chữ thật");
});

test("video frames read from the cache only for the same engine and model", async () => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { readFrames } = await import("../server/media/frames");
  const dir = await mkdtemp(join(tmpdir(), "lh-frames-"));
  const path = join(dir, "f1.jpg");
  await writeFile(path, Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]));
  const seen: EngineRequest[] = [];
  const d = (model: string) => ({
    cacheDir: join(dir, "cache"),
    loadSettings: async () => ({ ...DEFAULT_SETTINGS, roles: { ...DEFAULT_SETTINGS.roles, reader: { ...DEFAULT_SETTINGS.roles.reader, model } } }),
    engineFor: () => new FakeEngine((r) => { seen.push(r); return { frames: [{ index: 1, text: "slide 1" }] }; }),
  });
  await readFrames("v.mp4", [{ tMs: 0, path }], d("sonnet"));
  await readFrames("v.mp4", [{ tMs: 0, path }], d("sonnet"));
  expect(seen).toHaveLength(1);
  await readFrames("v.mp4", [{ tMs: 0, path }], d("opus"));
  expect(seen).toHaveLength(2);
});

test("R40-17: frame texts must give each image exactly one entry; duplicates or gaps are sent back to the model", async () => {
  const { frameIndexErrors } = await import("../server/media/frames");
  expect(frameIndexErrors([{ index: 1 }, { index: 2 }], 2)).toEqual([]);
  expect(frameIndexErrors([{ index: 1 }, { index: 1 }], 2).join(" ")).toMatch(/hơn một lần[\s\S]*Thiếu mục cho ảnh 2/);
  expect(frameIndexErrors([{ index: 3 }], 2).length).toBeGreaterThan(0);
});
