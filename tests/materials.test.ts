import JSZip from "jszip";
import { expect, test } from "vitest";
import { excerptsWithOutline, extractText, MaterialError, selectExcerpts } from "../server/materials";
import { splitOutline, withOutline } from "../server/outline";
import type { MaterialMeta } from "../shared/schemas";

const enc = (s: string) => new TextEncoder().encode(s);

/** PDF một trang, font Helvetica; lines rỗng → trang không có chữ. */
type Bookmark = { title: string; kids?: Bookmark[] };

function makePdf(lines: string[], bookmarks: Bookmark[] = []): Uint8Array {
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
  if (bookmarks.length) {
    objs[0] = "<< /Type /Catalog /Pages 2 0 R /Outlines 6 0 R >>";
    objs.push("");
    // Dấu trang: mỗi mục một đối tượng, nối anh em bằng /Prev /Next, con qua /First /Last.
    const add = (items: Bookmark[], parent: number): number[] => {
      const ids = items.map(() => objs.push("") );
      items.forEach((b, i) => {
        const kids = b.kids?.length ? add(b.kids, ids[i]) : [];
        objs[ids[i] - 1] = `<< /Title (${b.title}) /Parent ${parent} 0 R${i ? ` /Prev ${ids[i - 1]} 0 R` : ""}${i < ids.length - 1 ? ` /Next ${ids[i + 1]} 0 R` : ""}`
          + `${kids.length ? ` /First ${kids[0]} 0 R /Last ${kids[kids.length - 1]} 0 R /Count ${kids.length}` : ""} /Dest [3 0 R /Fit] >>`;
      });
      return ids;
    };
    const top = add(bookmarks, 6);
    objs[5] = `<< /Type /Outlines /First ${top[0]} 0 R /Last ${top[top.length - 1]} 0 R /Count ${top.length} >>`;
  }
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

test("extractText keeps a thousand-page book (1.7 million chars) whole and truncates past 2 million", async () => {
  const book = await extractText("sach.txt", enc("a".repeat(1_700_000)));
  expect(book.text.length).toBe(1_700_000);
  expect(book.truncated).toBe(false);
  const r = await extractText("dai.txt", enc("a".repeat(2_000_010)));
  expect(r.text.length).toBe(2_000_000);
  expect(r.truncated).toBe(true);
});

test("a PDF's bookmarks become an indented outline ahead of its text; a PDF without bookmarks has none", async () => {
  const r = await extractText("sach.pdf", makePdf(["Chapter one text"], [
    { title: "Part I Code patterns", kids: [{ title: "Stack", kids: [{ title: "Push and pop", kids: [{ title: "Too deep" }] }] }, { title: "switch()/case" }] },
    { title: "Part II Fundamentals" },
  ]));
  const { outline, body } = splitOutline(r.text);
  expect(outline).toBe("- Part I Code patterns\n  - Stack\n    - Push and pop\n  - switch()/case\n- Part II Fundamentals");
  expect(body).toContain("Chapter one text");
  expect(body).not.toContain("Part II");
  const plain = await extractText("ghi-chu.pdf", makePdf(["Chapter one text"]));
  expect(splitOutline(plain.text)).toEqual({ outline: null, body: plain.text });
});

test("splitOutline leaves text that only looks like an outline start alone", () => {
  const text = withOutline("- A", "body");
  expect(splitOutline(text)).toEqual({ outline: "- A", body: "body" });
  const broken = text.replace("[Hết mục lục]", "");
  expect(splitOutline(broken)).toEqual({ outline: null, body: broken });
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

test("selectExcerpts lets a rare query word outweigh one that is on every page", () => {
  // Sách hợp ngữ: "register" có ở mọi đoạn, có đoạn lặp nó hàng chục lần; "jumptable" chỉ có ở một đoạn.
  const common = (i: number) => `Đoạn ${i}: ${"the register holds the value, mov to register. ".repeat(20)}`;
  const paras = Array.from({ length: 30 }, (_, i) => common(i));
  paras[17] = `Đoạn 17: the compiler builds a jumptable for switch; one register indexes it. ${"Other words here. ".repeat(40)}`;
  const text = paras.join("\n\n");
  const out = selectExcerpts([{ meta: meta("re4b", text.length), text }], "switch jumptable register", 1300);
  expect(out).toContain("builds a jumptable");
});

test("selectExcerpts never returns the outline as an excerpt; excerptsWithOutline puts it first within budget", () => {
  const outline = Array.from({ length: 60 }, (_, i) => `- Chapter ${i}: derivative rules ${i}`).join("\n");
  const paras = Array.from({ length: 40 }, (_, i) => i === 25 ? "Derivative rules: the chain rule says (f∘g)' = f'(g)·g'. ".repeat(10) : `Paragraph ${i} about history. `.repeat(30));
  const text = withOutline(outline, paras.join("\n\n"));
  const lib = [{ meta: meta("sach", text.length), text }];
  const plain = selectExcerpts(lib, "derivative rules chain", 3000);
  expect(plain).toContain("chain rule");
  expect(plain).not.toContain("Chapter 0");
  const planned = excerptsWithOutline(lib, "derivative rules chain", 3000);
  expect(planned.length).toBeLessThanOrEqual(3000);
  expect(planned.startsWith("### Mục lục: sach.md\n- Chapter 0")).toBe(true);
  expect(planned).toContain("\n…");
  expect(planned).not.toContain("Chapter 59");
  expect(planned).toContain("chain rule");
  // Vừa ngân sách thì trả nguyên tài liệu như selectExcerpts.
  expect(excerptsWithOutline(lib, "x", 1_000_000)).toBe(selectExcerpts(lib, "x", 1_000_000));
});

test("excerptsWithOutline drops the deepest outline level first, so the plan still sees the whole book", () => {
  const outline = Array.from({ length: 30 }, (_, i) => `- Part ${i}\n${Array.from({ length: 8 }, (_, j) => `  - Section ${i}.${j} with a fairly long title`).join("\n")}`).join("\n");
  const text = withOutline(outline, Array.from({ length: 40 }, (_, i) => `Paragraph ${i}. `.repeat(80)).join("\n\n"));
  const out = excerptsWithOutline([{ meta: meta("sach", text.length), text }], "paragraph", 9000);
  expect(out.length).toBeLessThanOrEqual(9000);
  expect(out).toContain("- Part 0\n- Part 1\n");
  expect(out).toContain("- Part 29");
  expect(out).not.toContain("Section");
});

test("selectExcerpts skips a printed table of contents (dot leaders to page numbers)", () => {
  const toc = Array.from({ length: 12 }, (_, i) => `${30 + i} Hash functions part ${i} . . . . . . . . . . . . ${470 + i}`).join("\n");
  const paras = [toc, ...Array.from({ length: 20 }, (_, i) => `Paragraph ${i} about other things. `.repeat(30))];
  paras[15] = "A hash function maps data to a fixed size value; one-way hash functions are hard to invert. ".repeat(8);
  const text = paras.join("\n\n");
  const out = selectExcerpts([{ meta: meta("sach", text.length), text }], "hash functions", 1300);
  expect(out).toContain("one-way hash");
  expect(out).not.toContain(". . . .");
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

test("htmlToText stays linear on long space runs, unclosed style/script, table cells and '<' without '>', and keeps short indentation", async () => {
  const { htmlToText } = await import("../server/materials");
  // Trước đây mỗi đầu vào mất 2–9 giây (regex chạy theo bình phương độ dài); giờ cả loạt dưới vài trăm ms.
  const inputs = [
    "a" + " ".repeat(100_000) + "b",
    "a" + "&#32;".repeat(50_000) + "b",
    "<style>".repeat(50_000),
    "<td>x".repeat(50_000),
    "<td ".repeat(50_000),
    "a < b ".repeat(50_000),
    "<tr>" + "<td></td>".repeat(30_000) + "<td>x</td></tr>",
  ];
  const t = Date.now();
  for (const x of inputs) htmlToText(x);
  expect(Date.now() - t).toBeLessThan(2000);
  expect(htmlToText("a" + " ".repeat(100_000) + "b")).toBe("a b");
  expect(htmlToText("<pre>def f():\n    return 1</pre>")).toBe("def f():\n    return 1\n\n");
  expect(htmlToText("<head><title>t</title></head><style>p{}</style><p>Chữ</p><script>x()</script>")).toBe("Chữ\n\n");
  expect(htmlToText("<table><tr><td>a</td><td></td></tr></table>")).toBe("a\n\n");
  expect(htmlToText("<p>Mở <style>không đóng</p>")).toBe("Mở không đóng\n\n");
});

test("an old HTML page with named entities for Vietnamese letters and punctuation reads as real text, and entity names stay case-sensitive", async () => {
  const { htmlToText } = await import("../server/materials");
  expect(htmlToText("<p>H&agrave;m s&#7889; &ndash; &#273;&#7841;o h&agrave;m&hellip; &ocirc;n</p>")).toBe("Hàm số – đạo hàm… ôn\n\n");
  expect(htmlToText("<p>&Agrave; &agrave; &yuml; &copy; &frac12; &ldquo;x&rdquo; &abreve;n &dstrok;i &AMP; &LT;</p>")).toBe("À à ÿ © ½ “x” ăn đi & <\n\n");
  // Tên không có (hay sai hoa thường) thì để nguyên.
  expect(htmlToText("<p>&AGRAVE; &foo;</p>")).toBe("&AGRAVE; &foo;\n\n");
});

test("a spreadsheet longer than the 20,000 rows read is marked truncated; one that fits is not", async () => {
  const XLSX = await import("xlsx");
  const book = (rows: number) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(Array.from({ length: rows }, (_, i) => [i + 1])), "Dữ liệu");
    return new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  };
  const long = await extractText("bang.xlsx", book(25_000));
  expect(long.truncated).toBe(true);
  expect(long.text).toContain("\n20000");
  expect(long.text).not.toContain("\n20001");
  expect((await extractText("bang.xlsx", book(20_000))).truncated).toBe(false);
  // Trong file nén: cờ bị cắt của bảng tính bên trong cũng đi ra ngoài.
  const zip = new JSZip();
  zip.file("bang.xlsx", book(25_000));
  zip.file("ghi-chu.txt", "Bảng số liệu.");
  expect((await extractText("du-lieu.zip", new Uint8Array(await zip.generateAsync({ type: "uint8array" })))).truncated).toBe(true);
  // Bảng 2 hàng mà vùng khai tới hàng cuối của Excel: không mất gì, không phải bị cắt.
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([[1], [2]]);
  ws["!ref"] = "A1:A1048576";
  XLSX.utils.book_append_sheet(wb, ws, "Dữ liệu");
  expect((await extractText("bang.xlsx", new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer))).truncated).toBe(false);
  // Hàng trống quanh hàng 20.000: dữ liệu ở hàng 1 và hàng 25.000, hàng sau bị bỏ, nên là bị cắt. Thử xlsx, xls, ods.
  const sparse = XLSX.utils.book_new();
  const sp = XLSX.utils.aoa_to_sheet([["đầu"]]);
  XLSX.utils.sheet_add_aoa(sp, [["cuối"]], { origin: "A25000" });
  XLSX.utils.book_append_sheet(sparse, sp, "Dữ liệu");
  for (const t of ["xlsx", "xls", "ods"] as const) {
    expect((await extractText(`thua.${t}`, new Uint8Array(XLSX.write(sparse, { type: "buffer", bookType: t }) as Buffer))).truncated, t).toBe(true);
  }
  // xlsx không ghi thẻ <dimension>: đọc đủ 20.000 hàng thì coi là bị cắt.
  const nodim = await JSZip.loadAsync(book(25_000));
  const sheet = Object.keys(nodim.files).find((n) => /worksheets\/sheet1\.xml$/.test(n))!;
  nodim.file(sheet, (await nodim.file(sheet)!.async("string")).replace(/<dimension[^>]*\/>/, ""));
  expect((await extractText("khong-dim.xlsx", new Uint8Array(await nodim.generateAsync({ type: "uint8array", compression: "DEFLATE" })))).truncated).toBe(true);
}, 60_000);

test("a table row with a wide gap of empty cells before its last cell is read in linear time (spreadsheet, Word XML)", async () => {
  const XLSX = await import("xlsx");
  // Ô ở cột A và cột cuối XFD: giữa là 16.382 ô trống.
  const ws = XLSX.utils.aoa_to_sheet([["Đầu"]]);
  for (let r = 1; r <= 10; r++) Object.assign(ws, { [`A${r}`]: { t: "s", v: `Hàng ${r}` }, [`XFD${r}`]: { t: "s", v: "cuối" } });
  ws["!ref"] = "A1:XFD10";
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Rộng");
  const xlsx = new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  const tc = (t = "") => `<w:tc>${t && `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`}</w:tc>`;
  const row = `<w:tr>${tc("đầu")}${"<w:tc></w:tc>".repeat(16_382)}${tc("cuối")}</w:tr>`;
  const word = `<?xml version="1.0"?><?mso-application progid="Word.Document"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"><w:body><w:tbl>${row.repeat(10)}</w:tbl></w:body></w:wordDocument>`;
  const gap = " | ".repeat(16_382);
  const t = Date.now();
  expect((await extractText("rong.xlsx", xlsx)).text.split("\n")[1]).toBe("Hàng 1 | … | cuối");
  expect((await extractText("rong.xml", enc(word))).text.split("\n")[0]).toBe(`đầu${gap} | cuối`);
  expect(Date.now() - t).toBeLessThan(2000);
}, 120_000);

test("an OpenDocument sheet whose rows all end in repeated cells keeps those columns (LibreOffice writes 8, 8, 8 as one cell repeated 3 times)", async () => {
  const row = (name: string, n: number) => `<table:table-row><table:table-cell office:value-type="string"><text:p>${name}</text:p></table:table-cell><table:table-cell table:number-columns-repeated="3" office:value-type="float" office:value="${n}"><text:p>${n}</text:p></table:table-cell></table:table-row>`;
  const fods = `<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:body><office:spreadsheet><table:table table:name="Diem">${row("An", 8)}${row("Bình", 7)}</table:table></office:spreadsheet></office:body></office:document>`;
  expect((await extractText("diem.fods", new TextEncoder().encode(fods))).text).toBe("## Diem\nAn | 8 | 8 | 8\nBình | 7 | 7 | 7");
});

test("a sheet with one row filled across all 16,384 columns, or one stray cell in column XFD, does not pad every other row to that width", async () => {
  const XLSX = await import("xlsx");
  // ODS: LibreOffice ghi hàng kẻ "-" kín chiều ngang thành một ô lặp 16.384 lần (file thật 83 KB đã làm server hết bộ nhớ).
  const cell = (v: string, n = 1) => `<table:table-cell${n > 1 ? ` table:number-columns-repeated="${n}"` : ""} office:value-type="string"><text:p>${v}</text:p></table:table-cell>`;
  const body = `<table:table-row>${cell("-", 16_384)}</table:table-row>${Array.from({ length: 3000 }, (_, i) => `<table:table-row>${cell(`Hàng ${i}`)}${cell("a")}${cell("b")}</table:table-row>`).join("")}`;
  const fods = enc(`<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:body><office:spreadsheet><table:table table:name="Kẻ">${body}</table:table></office:spreadsheet></office:body></office:document>`);
  let t = Date.now();
  const ods = (await extractText("ke.fods", fods)).text.split("\n");
  expect(Date.now() - t).toBeLessThan(2000);
  expect([ods[1].split(" | ").length, ods[2], ods.length]).toEqual([16_384, "Hàng 0 | a | b", 3002]);
  // xlsx: một ô lạc ở XFD1 làm vùng của trang rộng 16.384 cột. Ô thêm thẳng vào XML: XLSX.write duyệt trọn vùng, mất cả chục giây.
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(Array.from({ length: 4000 }, (_, i) => [`Hàng ${i}`])), "Lạc");
  const z = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  const sheet = await z.file("xl/worksheets/sheet1.xml")!.async("string");
  expect(sheet).toContain('ref="A1:A4000"');
  z.file("xl/worksheets/sheet1.xml", sheet.replace('ref="A1:A4000"', 'ref="A1:XFD4000"').replace("</row>", '<c r="XFD1" t="inlineStr"><is><t>lạc</t></is></c></row>'));
  const xlsx = await z.generateAsync({ type: "uint8array" });
  t = Date.now();
  const lines = (await extractText("lac.xlsx", xlsx)).text.split("\n");
  expect(Date.now() - t).toBeLessThan(2000);
  expect([lines[1], lines[2], lines.length]).toEqual(["Hàng 0 | … | lạc", "Hàng 1", 4001]);
}, 120_000);

test("stray cells in column XFD on many rows do not fill the text limit with empty cells; a short gap keeps every cell", async () => {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(Array.from({ length: 20_000 }, (_, i) => [`Hàng ${i}`])), "Lạc");
  const z = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  const sheet = await z.file("xl/worksheets/sheet1.xml")!.async("string");
  // Ô lạc ở XFD trên mỗi hàng thứ 100 (200 hàng), và ô ở cột E trên hàng 2: khoảng trống 3 ô giữ nguyên.
  let n = 0;
  z.file("xl/worksheets/sheet1.xml", sheet.replace('ref="A1:A20000"', 'ref="A1:XFD20000"').replace(/<\/row>/g, (m) => {
    n++;
    return n === 2 ? '<c r="E2" t="inlineStr"><is><t>e</t></is></c></row>' : n % 100 === 1 ? `<c r="XFD${n}" t="inlineStr"><is><t>lạc</t></is></c></row>` : m;
  }));
  const r = await extractText("lac-nhieu.xlsx", await z.generateAsync({ type: "uint8array" }));
  const lines = r.text.split("\n");
  expect([r.truncated, lines.length, lines[1], lines[2], lines[20_000]]).toEqual([false, 20_001, "Hàng 0 | … | lạc", "Hàng 1 |  |  |  | e", "Hàng 19999"]);
}, 120_000);

test("a formula that returns \"\" counts as an empty cell: no stray | … lines, and a long run of them is still shortened", async () => {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Tên"], ["An"], ["Bình"]]), "Công");
  const z = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  const sheet = await z.file("xl/worksheets/sheet1.xml")!.async("string");
  // Cột Tổng (IP, cột 250) là =IF(...;"";...) kéo sẵn xuống hàng 4 chưa có người; hàng 3 có 365 ô công thức rỗng trước ô NC.
  const empty = (ref: string) => `<c r="${ref}" t="str"><f>""</f><v></v></c>`;
  let n = 0;
  z.file("xl/worksheets/sheet1.xml", sheet.replace('ref="A1:A3"', 'ref="A1:NC4"').replace(/<\/row>/g, () => {
    n++;
    if (n === 3) return `${Array.from({ length: 365 }, (_, i) => empty(XLSX.utils.encode_cell({ r: 2, c: i + 1 }))).join("")}<c r="NC3" t="inlineStr"><is><t>z</t></is></c></row>`;
    return `${empty(`IP${n}`)}</row>`;
  }).replace("</sheetData>", `<row r="4">${empty("IP4")}</row></sheetData>`));
  const r = await extractText("cong.xlsx", await z.generateAsync({ type: "uint8array" }));
  expect(r.text).toBe("## Công\nTên\nAn\nBình | … | z");
});

test("a real spreadsheet that unpacks past the 100 MB archive limit is still read (sheets have their own 200 MB limit); a bigger one is refused", async () => {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Ô đầu"]]), "Dữ liệu");
  const padded = async (mb: number) => {
    const z = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
    // Phần đệm nén rất tốt, như bảng tính thật có nhiều hàng giống nhau.
    z.file("xl/media/dem.bin", new Uint8Array(mb * 1024 * 1024), { compression: "DEFLATE" });
    return new Uint8Array(await z.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
  };
  expect((await extractText("bang.xlsx", await padded(120))).text).toContain("Ô đầu");
  await expect(extractText("bang.xlsx", await padded(210))).rejects.toThrow("200 MB");
  // Bảng chuỗi dùng chung (sharedStrings) tốn RAM gấp nhiều lần cỡ của nó khi đọc: trần riêng 50 MB.
  const strings = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  const sst = Object.keys(strings.files).find((n) => /sharedStrings\.xml$/i.test(n)) ?? "xl/sharedStrings.xml";
  strings.file(sst, `${await strings.file(sst)?.async("string") ?? ""}${" ".repeat(60 * 1024 * 1024)}`, { compression: "DEFLATE" });
  await expect(extractText("chu.xlsx", new Uint8Array(await strings.generateAsync({ type: "uint8array", compression: "DEFLATE" })))).rejects.toThrow("quá nhiều chữ");
  // .xlsb (sharedStrings.bin) và phần đặt tên lạ cũng chịu trần đó: chỉ trang tính và hình được lớn hơn.
  const bin = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsb" }) as Buffer);
  bin.file("xl/sharedStrings.bin", new Uint8Array(60 * 1024 * 1024), { compression: "DEFLATE" });
  await expect(extractText("chu.xlsb", new Uint8Array(await bin.generateAsync({ type: "uint8array", compression: "DEFLATE" })))).rejects.toThrow("quá nhiều chữ");
  const odd = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  odd.file("xl/chuoi.xml", " ".repeat(60 * 1024 * 1024), { compression: "DEFLATE" });
  await expect(extractText("chu.xlsx", new Uint8Array(await odd.generateAsync({ type: "uint8array", compression: "DEFLATE" })))).rejects.toThrow("quá nhiều chữ");
  // Bảng tổng hợp (pivot) lớn: SheetJS không đọc phần đó, nên không bị từ chối.
  const pivot = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);
  pivot.file("xl/pivotCache/pivotCacheRecords1.xml", " ".repeat(60 * 1024 * 1024), { compression: "DEFLATE" });
  expect((await extractText("pivot.xlsx", new Uint8Array(await pivot.generateAsync({ type: "uint8array", compression: "DEFLATE" })))).text).toContain("Ô đầu");
  // SheetJS tìm bảng chuỗi theo [Content_Types].xml, không theo tên: bảng chuỗi giấu ở phần được miễn vẫn chịu trần 50 MB.
  for (const hidden of ["xl/model/item.data", "content.xml", "xl/media/s.bin"]) {
    const z = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "xlsx", bookSST: true }) as Buffer);
    const types = (await z.file("[Content_Types].xml")!.async("string")).replace("/xl/sharedStrings.xml", `/${hidden}`);
    expect(types).toContain(hidden);
    z.file("[Content_Types].xml", types);
    z.file(hidden, `${await z.file("xl/sharedStrings.xml")!.async("string")}${" ".repeat(60 * 1024 * 1024)}`, { compression: "DEFLATE" });
    z.remove("xl/sharedStrings.xml");
    await expect(extractText("giau.xlsx", new Uint8Array(await z.generateAsync({ type: "uint8array", compression: "DEFLATE" })))).rejects.toThrow("quá nhiều chữ");
  }
  // Dữ liệu Power Pivot (xl/model/item.data) SheetJS cũng không đọc.
  pivot.file("xl/model/item.data", new Uint8Array(60 * 1024 * 1024), { compression: "DEFLATE" });
  expect((await extractText("pivot.xlsx", new Uint8Array(await pivot.generateAsync({ type: "uint8array", compression: "DEFLATE" })))).text).toContain("Ô đầu");
  // ODS để cả bảng trong content.xml ở gốc, như trang tính của xlsx: chỉ chịu trần tổng 200 MB.
  const ods = await JSZip.loadAsync(XLSX.write(wb, { type: "buffer", bookType: "ods" }) as Buffer);
  ods.file("content.xml", `${await ods.file("content.xml")?.async("string") ?? ""}${" ".repeat(60 * 1024 * 1024)}`, { compression: "DEFLATE" });
  expect((await extractText("bang.ods", new Uint8Array(await ods.generateAsync({ type: "uint8array", compression: "DEFLATE" })))).text).toContain("Ô đầu");
}, 120_000);

test("htmlToText recognises tags whose quoted attributes contain '<' or '>', and drops HTML comments, still in linear time", async () => {
  const { htmlToText } = await import("../server/materials");
  expect(htmlToText('<p>Cho <img alt="{\\displaystyle a<b}" src="x.svg"> đúng</p>')).toBe("Cho  đúng\n\n");
  expect(htmlToText('<table><tr><td data-x="a<b">Ô 1</td><td>Ô 2</td></tr></table>')).toBe("Ô 1 | Ô 2\n\n");
  expect(htmlToText('<script data-tpl="<b>x</b>">var k = 1;</script><p>Chữ</p>')).toBe("Chữ\n\n");
  expect(htmlToText("<p>A<!-- nếu a < b thì bỏ --> B</p>")).toBe("A B\n\n");
  expect(htmlToText("<p a='x>y'>Chữ</p>")).toBe("Chữ\n\n");
  const inputs = [
    '<a "'.repeat(50_000),
    "<a '".repeat(50_000),
    '<x"<x"'.repeat(25_000),
    "<!--".repeat(50_000),
    '<td x="'.repeat(50_000),
    '<a href="' + "x".repeat(200_000),
    '<script a="'.repeat(30_000),
  ];
  const t = Date.now();
  for (const x of inputs) htmlToText(x);
  expect(Date.now() - t).toBeLessThan(2000);
});

test("a stray quote in a tag (width=\"10\"\", title=it's) is an ordinary character and does not swallow the text after the tag; a comment marker inside a script and the empty comment <!--> drop nothing else", async () => {
  const { htmlToText } = await import("../server/materials");
  expect(htmlToText('<table><tr><td width="10"">A1</td><td width="10"">A2</td></tr><tr><td width="10"">B1</td><td width="10"">B2</td></tr></table>')).toBe("A1 | A2\n\nB1 | B2\n\n");
  expect(htmlToText('<p class="a"">Noi dung 1</p><p class="b"">Noi dung 2</p><p class="c"">Noi dung 3</p>')).toBe("Noi dung 1\n\nNoi dung 2\n\nNoi dung 3\n\n");
  expect(htmlToText('<p class="a"">Mot</p><p>Hai</p>')).toBe("Mot\n\nHai\n\n");
  expect(htmlToText("<p><a title=it's>Don't go</a></p>")).toBe("Don't go\n\n");
  expect(htmlToText('<p>Đầu</p><script>var s="<!--";</script><p>Giữa</p><!-- c --><p>Cuối</p>')).toBe("Đầu\n\nGiữa\n\nCuối\n\n");
  expect(htmlToText("<p>Một<!-->Hai<!--->Ba</p><!-- x -->")).toBe("MộtHaiBa\n\n");
  // Ngoặc sau dấu "=" vẫn là giá trị, chứa được "<" và ">".
  expect(htmlToText('<p><img alt = "a<b>c" src=x.svg>Sau</p>')).toBe("Sau\n\n");
  const inputs = ['<x="<" '.repeat(40_000), '<a b="10"" '.repeat(40_000), "<p a=b'c ".repeat(40_000), '<a x= "'.repeat(40_000)];
  const t = Date.now();
  for (const x of inputs) htmlToText(x);
  expect(Date.now() - t).toBeLessThan(2000);
});

test("a comment that mentions <script> or <style> without closing it drops nothing after it, and odd tags never make htmlToText slow or overflow the stack", async () => {
  const { htmlToText } = await import("../server/materials");
  expect(htmlToText('<p>Dau</p><!-- <script src="a.js"> --><p>Noi dung</p><script>x()</script><p>Cuoi</p>')).toBe("Dau\n\nNoi dung\n\nCuoi\n\n");
  expect(htmlToText("<p>Dau</p><!-- phan <style> rieng --><p>Noi dung chinh</p><style>p{}</style><p>Cuoi</p>")).toBe("Dau\n\nNoi dung chinh\n\nCuoi\n\n");
  expect(htmlToText('<script>var s="<!--";</script><p>Sau</p><!-- c --><p>Cuoi</p>')).toBe("Sau\n\nCuoi\n\n");
  // Chữ "<" thường và thẻ không đóng ở cuối trang vẫn giữ chữ.
  expect(htmlToText("<p>a < b và c <= d</p><b")).toBe("a < b và c <= d\n\n<b");
  expect(htmlToText("<p>&lt;tag&gt; viết sẵn</p>")).toBe("<tag> viết sẵn\n\n");
  const inputs = ['<a x="" y="'.repeat(40_000), '<td x="" y="'.repeat(40_000), '</script x="'.repeat(40_000), "<script></scriptx".repeat(40_000), "<!--<script>".repeat(40_000)];
  const t = Date.now();
  for (const x of inputs) htmlToText(x);
  expect(Date.now() - t).toBeLessThan(2000);
  expect(htmlToText(`<a ${"b".repeat(9_000_000)}`).length).toBeGreaterThan(8_000_000);
}, 30_000);

test("a Turkish İ (two characters once lowercased) does not shift where comments and scripts are cut", async () => {
  const { htmlToText } = await import("../server/materials");
  const page = (n: number) => `<p>${"İ".repeat(n)}</p><!-- menu --><p>Bài một.</p><script>var a=1;</script><p>Đoạn hai.</p><script>goi(ma);</script><p>Đoạn ba.</p>`;
  for (const n of [1, 8, 30, 200]) expect(htmlToText(page(n))).toBe(`${"İ".repeat(n)}\n\nBài một.\n\nĐoạn hai.\n\nĐoạn ba.\n\n`);
});

test("a tag whose quoted values hold many '<' '>' (MathJax 2 data-mathml, iframe srcdoc) is still a tag, not text", async () => {
  const { htmlToText } = await import("../server/materials");
  const mathml = `<math xmlns=&quot;http://www.w3.org/1998/Math/MathML&quot;>${"<mi>x</mi><mo>+</mo>".repeat(8)}</math>`;
  expect(htmlToText(`<p>Công thức <span class="MathJax" data-mathml="${mathml}" role="presentation">x+x</span> là tổng.</p>`)).toBe("Công thức x+x là tổng.\n\n");
  expect(htmlToText(`<p>A<iframe srcdoc="<html>${"<p>trong</p>".repeat(10)}</html>"></iframe>B</p>`)).toBe("AB\n\n");
  expect(htmlToText(`<p><a title="x" data-content="<ul>${"<li>mục</li>".repeat(9)}</ul>">link</a></p>`)).toBe("link\n\n");
});

test("a broken closing tag (</>, </ p>) is dropped like in a browser, not shown as text", async () => {
  const { htmlToText } = await import("../server/materials");
  expect(htmlToText("<p>a</>b</ p>c</p>")).toBe("abc\n\n");
  expect(htmlToText("<p>cuối </")).toBe("cuối </");
  // Như trình duyệt, thẻ đóng hỏng dừng ở ">" đầu tiên, kể cả ">" nằm sau =" (không coi đó là ngoặc của thuộc tính).
  expect(htmlToText('<p>x </ y="1 > 0 đoạn một</p><p>đoạn hai</p><a href="u">link</a><p>cuối</p>')).toBe("x  0 đoạn một\n\nđoạn hai\n\nlinkcuối\n\n");
});

test("an old math page's named entities for Greek letters and math symbols decode: &pi;r&sup2; reads as πr²", async () => {
  const { htmlToText } = await import("../server/materials");
  expect(htmlToText("<p>S = &pi;r&sup2;, &alpha; &beta; &Delta; &Omega; &sigmaf; &omega;</p>")).toBe("S = πr², α β Δ Ω ς ω\n\n");
  expect(htmlToText("<p>&sum; &prod; &radic;x &isin; &notin; &forall; &exist; &part; &nabla; &int; &infin; &cap; &cup; &sube; &equiv; &empty; &sdot;</p>")).toBe("∑ ∏ √x ∈ ∉ ∀ ∃ ∂ ∇ ∫ ∞ ∩ ∪ ⊆ ≡ ∅ ⋅\n\n");
});
