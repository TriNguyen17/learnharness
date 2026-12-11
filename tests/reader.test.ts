import { PDFDocument } from "pdf-lib";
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
