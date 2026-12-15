import JSZip from "jszip";
import { expect, test } from "vitest";
import { extractText, MaterialError, selectExcerpts } from "../server/materials";
import type { MaterialMeta } from "../shared/schemas";

const enc = (s: string) => new TextEncoder().encode(s);

/** PDF một trang, font Helvetica; lines rỗng → trang không có chữ. */
function makePdf(lines: string[]): Uint8Array {
  const content = lines.length
    ? `BT /F1 12 Tf 72 720 Td ${lines.map((l, i) => `${i ? "0 -16 Td " : ""}(${l}) Tj`).join(" ")} ET`
    : "";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return enc(out);
}

async function makeDocx(paragraphs: string[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`);
  return zip.generateAsync({ type: "uint8array" });
}

const meta = (id: string, chars: number): MaterialMeta => ({ id, name: `${id}.md`, kind: "text", chars, truncated: false, addedAt: "2026-12-10T00:00:00.000Z" });

test("extractText reads .md as utf-8 and keeps Vietnamese text", async () => {
  const r = await extractText("Bài 1.md", enc("# Đạo hàm\nĐộ dốc của tiếp tuyến."));
  expect(r).toEqual({ kind: "text", text: "# Đạo hàm\nĐộ dốc của tiếp tuyến.", truncated: false });
});

test("extractText reads a minimal pdf and a minimal docx built in the test", async () => {
  const pdf = await extractText("chuong1.PDF", makePdf(["Derivative is slope", "Second line"]));
  expect(pdf.kind).toBe("pdf");
  expect(pdf.text).toContain("Derivative is slope");
  expect(pdf.text).toContain("Second line");
  const docx = await extractText("de-cuong.docx", await makeDocx(["Chương 1: Giới hạn", "Chương 2: Đạo hàm"]));
  expect(docx.kind).toBe("docx");
  expect(docx.text).toContain("Chương 1: Giới hạn");
  expect(docx.text).toContain("Chương 2: Đạo hàm");
});

test("extractText leaves images to the reader and rejects an empty pdf and unrecognised bytes with MaterialError messages in Vietnamese", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await expect(extractText("anh.png", png)).rejects.toThrow(MaterialError);
  await expect(extractText("anh.png", png)).rejects.toThrow("anh.png là ảnh");
  await expect(extractText("scan.pdf", makePdf([]))).rejects.toThrow("Không lấy được chữ từ scan.pdf");
  await expect(extractText("hong.pdf", new Uint8Array([0, 1, 2, 3, 0, 9, 8]))).rejects.toThrow(MaterialError);
  // Đuôi .pdf nhưng nội dung là chữ: đọc theo nội dung.
  expect((await extractText("thuc-ra-la-chu.pdf", enc("Ghi chú về đạo hàm"))).kind).toBe("text");
});

test("extractText truncates at 400000 chars and sets truncated", async () => {
  const r = await extractText("dai.txt", enc("a".repeat(400_010)));
  expect(r.text.length).toBe(400_000);
  expect(r.truncated).toBe(true);
});

test("selectExcerpts returns everything when under budget, '' for no materials", () => {
  expect(selectExcerpts([], "đạo hàm", 1000)).toBe("");
  const out = selectExcerpts([{ meta: meta("a", 12), text: "Nội dung ngắn" }], "x", 1000);
  expect(out).toContain("### a.md");
  expect(out).toContain("Nội dung ngắn");
});

test("selectExcerpts picks the chunk that mentions the query terms, stays within budget and keeps document order", () => {
  const filler = (tag: string) => Array.from({ length: 12 }, () => `Đoạn ${tag} nói về lịch sử và các chuyện khác không liên quan.`).join(" ");
  const paras = [filler("một"), filler("hai"), "Tích phân là diện tích dưới đường cong. " + filler("ba"), filler("bốn"), "Đạo hàm là độ dốc của tiếp tuyến; đạo hàm của x² là 2x. " + filler("năm"), filler("sáu")];
  const text = paras.join("\n\n");
  const out = selectExcerpts([{ meta: meta("sach", text.length), text }], "đạo hàm tích phân", 2000);
  expect(out.length).toBeLessThanOrEqual(2000);
  expect(out).toContain("Đạo hàm là độ dốc");
  expect(out).toContain("Tích phân là diện tích");
  expect(out.indexOf("Tích phân")).toBeLessThan(out.indexOf("Đạo hàm là độ dốc"));
  expect(out).not.toContain("Đoạn sáu");
  expect(out).toContain("[…]");
});

// Không đo giờ: bản trước 5826093 (dựng lại chuỗi cho mỗi đoạn) chạy dữ liệu này 179 ms, bản hiện tại 169 ms, nên ngưỡng
// thời gian không phân biệt được hai bản; nó chỉ trượt khi cả bộ test chạy song song (1,6–1,9 giây trên máy này).
// Test ngay dưới canh lỗi đó bằng cách đếm, không phụ thuộc máy nhanh hay chậm.
test("selectExcerpts stays within budget on a big subject library (thousands of chunks)", async () => {
  const { selectExcerpts } = await import("../server/materials");
  const para = (i: number) => `Đoạn ${i}: đạo hàm là giới hạn của tỉ số gia số, ví dụ số ${i}. `.repeat(20);
  const materials = Array.from({ length: 40 }, (_, m) => ({
    meta: { id: `m${m}`, name: `tai-lieu-${m}.md`, kind: "text" as const, chars: 0, truncated: false, addedAt: "t" },
    text: Array.from({ length: 80 }, (_, i) => para(m * 100 + i)).join("\n\n"),
  }));
  const out = selectExcerpts(materials as never, "đạo hàm giới hạn tỉ số gia số", 24_000);
  expect(out.length).toBeLessThanOrEqual(24_000);
  expect(out.length).toBeGreaterThan(20_000);
});

test("selectExcerpts does not rebuild the result for each candidate chunk: its work on a document does not grow with the chunk count", () => {
  // Tên tài liệu được đọc mỗi lần dựng tiêu đề. Dựng lại cả kết quả cho mỗi đoạn ứng viên (cách cũ, O(n²)) thì số lần đọc
  // tăng theo số đoạn; cách hiện tại đọc một số lần cố định cho mỗi tài liệu.
  const reads = (paragraphs: number) => {
    let n = 0;
    const meta = { id: "m", kind: "text" as const, chars: 0, truncated: false, addedAt: "t", get name() { n++; return "sach.md"; } };
    const text = Array.from({ length: paragraphs }, (_, i) => `Đoạn ${i}: đạo hàm là giới hạn của tỉ số gia số. `.repeat(20)).join("\n\n");
    expect(selectExcerpts([{ meta, text }], "đạo hàm giới hạn", 5_000).length).toBeLessThanOrEqual(5_000);
    return n;
  };
  expect(reads(400)).toBe(reads(20));
});

test("R40-04: a material text that fails to read (not missing) is an error, not an empty material", async () => {
  const { mkdtemp, mkdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { loadMaterialTexts } = await import("../server/store/materials");
  const dir = await mkdtemp(join(tmpdir(), "lh-mat40-"));
  // Một thư mục ở chỗ file chữ: đọc lỗi EISDIR.
  await mkdir(join(dir, "materials", "s1", "m1.txt"), { recursive: true });
  const meta = { id: "m1", name: "a", kind: "text" as const, chars: 1, truncated: false, addedAt: "t" };
  await expect(loadMaterialTexts(dir, "s1", [meta])).rejects.toThrow();
  expect((await loadMaterialTexts(dir, "s2", [meta]))[0].text).toBe("");
});
