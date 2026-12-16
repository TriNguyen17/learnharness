// Nhận mọi loại tài liệu ngay trong app: nhận dạng theo nội dung (không tin đuôi), bảng mã cũ, Office các đời, OpenDocument,
// RTF, email, file nén, ảnh lạ. Không gọi chương trình ngoài app.
import SevenZip from "7z-wasm";
import JSZip from "jszip";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { expect, test } from "vitest";
import * as XLSX from "xlsx";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { decodeBmp } from "../server/image";
import { decodeText, detectFormat, extractText } from "../server/materials";
import { readMaterial } from "../server/reader";
import { DEFAULT_SETTINGS } from "../server/store/settings";
import { isAccepted, isMediaFile, unsupportedReason } from "../shared/filetypes";

const enc = (s: string) => new TextEncoder().encode(s);
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, "fixtures", name)));
const zipOf = async (files: Record<string, string | Uint8Array>) => {
  const z = new JSZip();
  for (const [k, v] of Object.entries(files)) z.file(k, v);
  return z.generateAsync({ type: "uint8array", compression: "DEFLATE" });
};
/** File OLE2 (khuôn của Office đời cũ) với các luồng cho trước. */
const oleOf = (streams: Record<string, Uint8Array | Buffer>) => {
  const cfb = XLSX.CFB.utils.cfb_new();
  for (const [k, v] of Object.entries(streams)) XLSX.CFB.utils.cfb_add(cfb, `/${k}`, v);
  return new Uint8Array(XLSX.CFB.write(cfb, { type: "buffer" }) as Buffer);
};
async function pdfWith(text: string): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.addPage([300, 200]).drawText(text, { x: 20, y: 100, size: 14, font: await d.embedFont(StandardFonts.Helvetica) });
  return d.save();
}
const kindOf = async (name: string, bytes: Uint8Array) => (await detectFormat(name, bytes)).format;

// ——— Nhận dạng ———

test("isAccepted takes any file except programs and OS junk; known-unreadable types carry a reason", () => {
  for (const n of ["ghi-chu.xyz", "bai.doc", "Bang.XLS", "slide.key", "README", "anh.heic", "goi.rar"]) expect(isAccepted(n)).toBe(true);
  for (const n of ["setup.exe", "lib.dll", ".DS_Store", "Thumbs.db", "x.pyc"]) expect(isAccepted(n)).toBe(false);
  expect(unsupportedReason("bai-giang.mp4")).toBeNull();
  expect(isMediaFile("bai-giang.MP4")).toBe(true);
  expect(isMediaFile("ghi-am", "audio/webm")).toBe(true);
  expect(isMediaFile("bai.pdf")).toBe(false);
  expect(unsupportedReason("sach.mobi")).toMatch(/EPUB/);
  expect(unsupportedReason("anh.psd")).toMatch(/PNG/);
  expect(unsupportedReason("goi.rar")).toBeNull();
  expect(unsupportedReason("bai.pdf")).toBeNull();
});

test("detectFormat trusts the content, not the extension, for binary formats", async () => {
  const pdf = await pdfWith("x");
  expect(await kindOf("tai-lieu", pdf)).toBe("pdf");
  expect(await kindOf("bai.docx", pdf)).toBe("pdf");
  expect(await kindOf("anh", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))).toBe("png");
  expect(await kindOf("anh.dat2", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
  const ftyp = (brand: string, compat = "") => enc(`\0\0\0\x18ftyp${brand}\0\0\0\0${compat || brand}`);
  expect(await kindOf("IMG_0001.JPG", ftyp("heic", "mif1"))).toBe("heic");
  expect(await kindOf("anh", ftyp("mif1", "avif"))).toBe("avif");
  expect(await kindOf("bai-giang.dat", ftyp("isom"))).toBe("media");
  expect(await kindOf("ghi-am", new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0x21]))).toBe("media");
  expect(await kindOf("cuoc-goi.amr", enc("#!AMR\n\x00\x01"))).toBe("media");
  // "BM" chỉ là ảnh BMP khi phần đầu hợp lệ; câu bắt đầu bằng "BM" vẫn là chữ.
  expect(await kindOf("xe.txt", enc("BMW là hãng xe Đức"))).toBe("text");
  expect(await kindOf("goi", enc("Rar!\x1a\x07\x00 rest"))).toBe("archive");
  expect(await kindOf("goi", new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]))).toBe("archive");
  expect(await kindOf("goi", new Uint8Array([0x1f, 0x8b, 8, 0]))).toBe("archive");
  // Office đời cũ: phân loại theo các luồng bên trong.
  expect(await kindOf("x", oleOf({ WordDocument: Buffer.from("w") }))).toBe("doc");
  expect(await kindOf("x.doc", oleOf({ Workbook: Buffer.from("w") }))).toBe("sheet");
  expect(await kindOf("x.dps", oleOf({ "PowerPoint Document": Buffer.from("w") }))).toBe("ppt");
  expect(await kindOf("thu.msg", oleOf({ "__substg1.0_0037001F": Buffer.from("t", "utf16le") }))).toBe("msg");
  await expect(detectFormat("bao-mat.docx", oleOf({ EncryptionInfo: Buffer.from("e"), EncryptedPackage: Buffer.from("e") }))).rejects.toThrow(/mật khẩu/);
  // Zip: Office mới, OpenDocument, EPUB (kể cả thiếu mimetype), iWork, XPS, zip thường.
  expect(await kindOf("bai", await zipOf({ "word/document.xml": "<w:document/>" }))).toBe("docx");
  expect(await kindOf("bai", await zipOf({ "ppt/slides/slide1.xml": "<p:sld/>" }))).toBe("pptx");
  expect(await kindOf("bai", await zipOf({ "xl/workbook.xml": "<workbook/>" }))).toBe("sheet");
  expect(await kindOf("sach", await zipOf({ "META-INF/container.xml": '<rootfile full-path="a.opf"/>' }))).toBe("epub");
  expect(await kindOf("bang", await zipOf({ mimetype: "application/vnd.oasis.opendocument.spreadsheet" }))).toBe("sheet");
  expect(await kindOf("trinh-chieu", await zipOf({ mimetype: "application/vnd.oasis.opendocument.presentation" }))).toBe("odp");
  expect(await kindOf("so-lieu", await zipOf({ "Index/Document.iwa": "x", "Index/CalculationEngine.iwa": "x" }))).toBe("sheet");
  expect(await kindOf("van-ban", await zipOf({ "Index/Document.iwa": "x" }))).toBe("iwork");
  expect(await kindOf("in", await zipOf({ "FixedDocumentSequence.fdseq": "x" }))).toBe("xps");
  expect(await kindOf("goi.docx", await zipOf({ "a.txt": "x" }))).toBe("zip");
});

test("detectFormat reads plain text by extension when it is a text extension, and by content otherwise", async () => {
  expect(await kindOf("bai.md", enc("<div align=center>Tiêu đề</div>\n# Bài 1"))).toBe("text");
  expect(await kindOf("main.py", enc("print('xin chào')"))).toBe("code");
  expect(await kindOf("thong-bao.doc", enc("<html><body><p>Thông báo</p></body></html>"))).toBe("html");
  expect(await kindOf("bang.xls", enc("<table><tr><td>A</td></tr></table>"))).toBe("html");
  expect(await kindOf("diem.xls", enc("Tên,Điểm\nAn,9"))).toBe("text");
  expect(await kindOf("bai.doc", enc("{\\rtf1\\ansi x}"))).toBe("rtf");
  expect(await kindOf("bang.xml", enc('<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook/>'))).toBe("sheet");
  expect(await kindOf("bai.xml", enc('<?xml version="1.0"?><?mso-application progid="Word.Document"?><w:wordDocument/>'))).toBe("word-xml");
  expect(await kindOf("van-ban", enc('<?xml version="1.0"?><office:document office:mimetype="application/vnd.oasis.opendocument.text"/>'))).toBe("odt");
  expect(await kindOf("trang.mht", enc("MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=x\r\n\r\n"))).toBe("mime");
  expect(await kindOf("thu.eml", enc("From: a@b.c\r\nSubject: Hi\r\nMIME-Version: 1.0\r\n\r\nNội dung"))).toBe("eml");
  expect(await kindOf("nb", enc('{"cells": [], "nbformat": 4}'))).toBe("notebook");
  expect(await kindOf("ghi.chu", enc("Giới hạn của dãy số"))).toBe("text");
  // Văn bản tình cờ mở đầu bằng chữ ký của định dạng nhị phân vẫn là chữ.
  expect(await kindOf("ghi-chu", enc("FLV là định dạng video cũ"))).toBe("text");
  expect(await kindOf("ghi-chu", enc("ID3 là thẻ thông tin của MP3"))).toBe("text");
});

test("detectFormat refuses programs, empty files, unknown binaries and known-unreadable formats with a reason", async () => {
  await expect(detectFormat("a.exe", enc("MZ"))).rejects.toThrow(/không phải tài liệu/);
  await expect(detectFormat("rong.txt", new Uint8Array())).rejects.toThrow(/rỗng/);
  await expect(detectFormat("rac.qqq", new Uint8Array(512).map((_, i) => (i * 37 + 11) % 256))).rejects.toThrow(/Không nhận ra định dạng/);
  const mobi = new Uint8Array(80);
  mobi.set(enc("BOOKMOBI"), 60);
  await expect(detectFormat("sach", mobi)).rejects.toThrow(/Kindle/);
  await expect(detectFormat("cu.wpd", new Uint8Array([0xff, 0x57, 0x50, 0x43, 0, 0]))).rejects.toThrow(/WordPerfect/);
  await expect(detectFormat("chay", new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]))).rejects.toThrow(/chương trình/);
});

test("text in old Vietnamese encodings and UTF-16 (with or without BOM) is decoded and normalised to precomposed letters", async () => {
  // "Tiếng Việt" theo Windows-1258: ê dựng sẵn (0xEA) cộng dấu sắc (0xEC) và dấu nặng (0xF2) tổ hợp.
  const cp1258 = new Uint8Array([0x54, 0x69, 0xea, 0xec, 0x6e, 0x67, 0x20, 0x56, 0x69, 0xea, 0xf2, 0x74]);
  expect((await extractText("cu.txt", cp1258)).text).toBe("Tiếng Việt");
  const le = (s: string) => new Uint8Array(Buffer.from(s, "utf16le"));
  expect(decodeText(new Uint8Array([0xff, 0xfe, ...le("Đạo")]))).toBe("Đạo");
  expect((await extractText("ghi-chu.txt", le("Đạo hàm là độ dốc của tiếp tuyến")) ).text).toBe("Đạo hàm là độ dốc của tiếp tuyến");
  expect((await extractText("mac.md", enc("Việt"))).text).toBe("Việt");
});

// ——— Office đời cũ ———

test("a Word 97-2003 .doc is read with its table cells and footnote", async () => {
  const r = await extractText("van-ban.doc", fixture("van-ban.doc"));
  expect(r.kind).toBe("document");
  expect(r.text).toContain("Chương 1: Giới hạn");
  expect(r.text).toMatch(/Hàm\s+Đạo hàm/);
  expect(r.text).toMatch(/x²\s+2x/);
  expect(r.text).toContain("Chú thích: định nghĩa Cauchy.");
  // Cùng file đặt tên khác (như .wps của WPS Office, hay không đuôi) vẫn đọc được.
  expect((await extractText("bai", fixture("van-ban.doc"))).text).toBe(r.text);
});

test("a PowerPoint 97-2003 .ppt saved by LibreOffice (text in slide shapes) is read slide by slide, without masters or notes", async () => {
  const r = await extractText("slides.ppt", fixture("slides.ppt"));
  expect(r.kind).toBe("slides");
  expect(r.text).toBe([
    "## Slide 1\nGiới hạn của hàm số\nKhung chữ tự do: ε và δ",
    "## Slide 2\nĐạo hàm\nĐộ dốc của tiếp tuyến\nTốc độ thay đổi tức thời",
    "## Slide 3\nSlide ba chỉ có khung tự do",
  ].join("\n\n"));
});

/** Bản ghi của luồng "PowerPoint Document": 8 byte đầu (phiên bản/instance, loại, độ dài) rồi dữ liệu. */
const rec = (type: number, data: Buffer, container = false, instance = 0) => {
  const h = Buffer.alloc(8);
  h.writeUInt16LE((instance << 4) | (container ? 0xf : 0), 0);
  h.writeUInt16LE(type, 2);
  h.writeUInt32LE(data.length, 4);
  return Buffer.concat([h, data]);
};
const box = (type: number, children: Buffer[], instance = 0) => rec(type, Buffer.concat(children), true, instance);
const u32 = (...n: number[]) => Buffer.concat(n.map((v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; }));
const chars = (s: string) => rec(0x0fa0, Buffer.from(s, "utf16le"));
const latin = (s: string) => rec(0x0fa8, Buffer.from(s, "latin1"));
/** Slide chứa một khung chữ tự vẽ (OfficeArt → client textbox). */
const slideWithBox = (text: string) => box(0x03ee, [box(0xf002, [box(0xf003, [box(0xf004, [box(0xf00d, [chars(text)])])])])]);

test("a .ppt from PowerPoint (placeholder text in the slide list, shapes found through the persist directory) keeps presentation order", () => {
  // Trong luồng: slide B đứng trước slide A, nhưng thứ tự trình chiếu là A rồi B.
  const slideB = slideWithBox("Khung chữ B");
  const slideA = slideWithBox("Khung chữ A");
  const doc = box(0x03e8, [
    box(0x0ff0, [rec(0x03f3, u32(1, 0, 0, 0, 0)), chars("Tiêu đề A\rý hai"), rec(0x03f3, u32(2, 0, 0, 0, 0)), latin("Title B")], 0),
    box(0x0ff0, [rec(0x03f3, u32(9, 0, 0, 0, 0)), chars("Click to edit Master title style")], 1),
  ]);
  const persist = rec(0x1772, u32((2 << 20) | 1, slideB.length, 0));
  const ppt = oleOf({ "PowerPoint Document": Buffer.concat([slideB, slideA, doc, persist]) });
  return extractText("bai.ppt", ppt).then((r) => {
    expect(r.text).toBe("## Slide 1\nTiêu đề A\ný hai\nKhung chữ A\n\n## Slide 2\nTitle B\nKhung chữ B");
  });
});

test("spreadsheets of every kind (xls, xlsb, ods, Excel XML, misnamed) give the same rows, with ISO dates and column positions kept", async () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Họ tên", "Điểm", "Ngày thi"], ["Nguyễn An", 9.25, new Date(Date.UTC(2026, 11, 1))], [], ["Trần Bình", 8]]), "Lớp 10A");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["", "", "Ô lệch cột"]]), "Ghi chú");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "Trống");
  const expected = "## Lớp 10A\nHọ tên | Điểm | Ngày thi\nNguyễn An | 9.25 | 2026-12-01\nTrần Bình | 8\n\n## Ghi chú\n|  | Ô lệch cột";
  for (const [type, name] of [["biff8", "diem.xls"], ["xlsb", "diem.xlsb"], ["xlsx", "diem.xlsx"], ["xlsx", "diem.xls"]] as const) {
    const r = await extractText(name, new Uint8Array(XLSX.write(wb, { bookType: type, type: "buffer" })));
    expect(r.kind, name).toBe("sheet");
    expect(r.text, name).toBe(expected);
  }
  for (const [type, name] of [["ods", "diem.ods"], ["xlml", "diem.xml"]] as const) {
    const r = await extractText(name, new Uint8Array(XLSX.write(wb, { bookType: type, type: "buffer" })));
    expect(r.kind, name).toBe("sheet");
    expect(r.text, name).toContain("Nguyễn An | 9.25");
    expect(r.text, name).toContain("## Ghi chú\n|  | Ô lệch cột");
  }
});

// ——— RTF, OpenDocument, Word XML, XPS ———

test("RTF: code page escapes, \\u with fallback, skipped groups, binary data, field results and tables", async () => {
  const rtf = [
    "{\\rtf1\\ansi\\ansicpg1258\\deff0{\\fonttbl{\\f0 Times New Roman;}}{\\info{\\title Kh\\'f4ng l\\'e2\\'ecy}}{\\*\\generator X;}{\\pict\\pngblip 89504e47}",
    "\\pard Ti\\'ea\\'ecng Vi\\'ea\\'f2t c\\u361?\\par",
    "\\u272?\\u7841?o h\\u224?m\\tab x\\bin3 ABC\\par",
    "{\\field{\\*\\fldinst HYPERLINK \"http://x\"}{\\fldrslt li\\u234?n k\\u7871?t}}\\par",
    "\\trowd\\cellx1000\\cellx2000 H\\u224?m\\cell \\u272?\\u7841?o h\\u224?m\\cell\\row",
    "}",
  ].join("\n");
  const r = await extractText("bai.rtf", enc(rtf));
  expect(r.kind).toBe("document");
  expect(r.text).toBe("Tiếng Việt cũ\nĐạo hàm\tx\nliên kết\nHàm | Đạo hàm");
});

test("OpenDocument text: spaces, tabs, line breaks, footnotes in place, table cells; deleted text and comments left out", async () => {
  const content = `<office:document-content><office:body><office:text>
    <text:tracked-changes><text:changed-region><text:deletion><text:p>Chữ đã xóa</text:p></text:deletion></text:changed-region></text:tracked-changes>
    <text:h text:outline-level="1">Chương 1</text:h>
    <text:p>a<text:s text:c="3"/>b<text:tab/>c<text:line-break/>d<office:annotation><text:p>Bình luận</text:p></office:annotation><text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>Chú thích</text:p></text:note-body></text:note></text:p>
    <table:table><table:table-row><table:table-cell><text:p>Ô 1</text:p><text:p>dòng 2</text:p></table:table-cell><table:table-cell/><table:table-cell><text:p>Ô 3 &amp; 4</text:p></table:table-cell></table:table-row></table:table>
  </office:text></office:body></office:document-content>`;
  const odt = await zipOf({ mimetype: "application/vnd.oasis.opendocument.text", "content.xml": content });
  const r = await extractText("bai.odt", odt);
  expect(r.kind).toBe("document");
  expect(r.text).toBe("Chương 1\na   b\tc\nd (Chú thích)\nÔ 1 dòng 2 |  | Ô 3 & 4");
});

test("OpenDocument slides, also as a single flat XML file without extension, one section per page and no speaker notes", async () => {
  const page = (t: string) => `<draw:page draw:name="p"><draw:frame><draw:text-box><text:p>${t}</text:p></draw:text-box></draw:frame><presentation:notes><draw:frame><draw:text-box><text:p>Ghi chú diễn giả</text:p></draw:text-box></draw:frame></presentation:notes></draw:page>`;
  const flat = `<?xml version="1.0"?><office:document office:mimetype="application/vnd.oasis.opendocument.presentation"><office:body><office:presentation>${page("Giới hạn")}${page("Đạo hàm")}</office:presentation></office:body></office:document>`;
  const r = await extractText("trinh-chieu", enc(flat));
  expect(r.kind).toBe("slides");
  expect(r.text).toBe("## Slide 1\nGiới hạn\n\n## Slide 2\nĐạo hàm");
});

test("Word 2003 XML: footnote in brackets, table cells, tabs and entities", async () => {
  const xml = `<?xml version="1.0"?><?mso-application progid="Word.Document"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"><w:body>
    <w:p><w:r><w:t>Câu một</w:t></w:r><w:r><w:footnote><w:p><w:r><w:t>ghi chú</w:t></w:r></w:p></w:footnote></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:tcPr/><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    <w:p><w:r><w:t xml:space="preserve">x </w:t><w:tab/><w:t>&amp; y</w:t></w:r></w:p></w:body></w:wordDocument>`;
  const r = await extractText("bai.xml", enc(xml));
  expect(r.kind).toBe("document");
  expect(r.text).toBe("Câu một (ghi chú)\nA | B\nx \t& y");
});

test("XPS: pages in numeric order, text from the glyph runs", async () => {
  const page = (t: string) => `<FixedPage><Glyphs OriginX="1" UnicodeString="${t}" /></FixedPage>`;
  const xps = await zipOf({
    "FixedDocumentSequence.fdseq": "<FixedDocumentSequence/>",
    "Documents/1/Pages/10.fpage": page("Trang mười"),
    "Documents/1/Pages/2.fpage": page("{}{x} &amp; y"),
  });
  const r = await extractText("in.xps", xps);
  expect(r.text).toBe("## Trang 1\n{x} & y\n\n## Trang 2\nTrang mười");
});

// ——— Email, trang web lưu một file, Pages/Keynote, bảng HTML, pptx, docx ———

test("an Outlook .msg gives subject, sender and body", async () => {
  const msg = oleOf({
    "__substg1.0_0037001F": Buffer.from("Lịch học tuần sau", "utf16le"),
    "__substg1.0_0C1A001F": Buffer.from("Thầy Minh", "utf16le"),
    "__substg1.0_1000001F": Buffer.from("Các em ôn chương 2.", "utf16le"),
  });
  const r = await extractText("thu.msg", msg);
  expect(r.kind).toBe("text");
  expect(r.text).toBe("Tiêu đề: Lịch học tuần sau\nNgười gửi: Thầy Minh\n\nCác em ôn chương 2.");
});

test("a .doc that is really a single-file web page (MHT, quoted-printable) and an .eml with encoded subject are read", async () => {
  const mht = [
    "MIME-Version: 1.0", 'Content-Type: multipart/related; boundary="B"', "", "--B",
    "Content-Transfer-Encoding: quoted-printable", 'Content-Type: text/html; charset="utf-8"', "",
    "<html><body><h1>Th=C3=B4ng b=C3=A1o</h1><p>L=E1=BB=8Bch thi gi=E1=BB=AFa k=E1=BB=B3 =", "m=C3=B4n Gi=E1=BA=A3i t=C3=ADch.</p></body></html>",
    "--B", "Content-Type: image/png", "Content-Transfer-Encoding: base64", "", "iVBORw0KGgo=", "--B--", "",
  ].join("\r\n");
  const doc = await extractText("thong-bao.doc", enc(mht));
  expect(doc.kind).toBe("web");
  expect(doc.text).toBe("Thông báo\n\nLịch thi giữa kỳ môn Giải tích.");
  const eml = [
    "From: =?utf-8?B?" + Buffer.from("Thầy Minh").toString("base64") + "?= <gv@example.com>",
    "Subject: =?utf-8?Q?B=C3=A0i_t=E1=BA=ADp?=", "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="b1"', "", "--b1",
    "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", Buffer.from("Làm bài 3.").toString("base64"),
    "--b1", "Content-Type: text/html; charset=utf-8", "", "<p>Bản HTML</p>", "--b1",
    "Content-Type: application/pdf", "Content-Disposition: attachment; filename=a.pdf", "", "JVBERi0=", "--b1--", "",
  ].join("\r\n");
  const mail = await extractText("bai-tap.eml", enc(eml));
  expect(mail.kind).toBe("text");
  expect(mail.text).toBe("Tiêu đề: Bài tập\nNgười gửi: Thầy Minh <gv@example.com>\n\nLàm bài 3.");
});

test("Pages/Keynote: the bundled PDF preview is read; without one the learner is told how to export", async () => {
  const pages = await zipOf({ "Index/Document.iwa": "x", "QuickLook/Preview.pdf": await pdfWith("Derivative is slope") });
  expect((await extractText("bai.pages", pages)).text).toContain("Derivative is slope");
  await expect(extractText("bai.key", await zipOf({ "Index/Document.iwa": "x" }))).rejects.toThrow(/xuất sang PDF/);
});

test("HTML tables keep their cells apart, pptx paragraphs become lines, and docx tables keep their cells", async () => {
  expect((await extractText("bang.xls", enc("<table><tr><td>Mã</td><td>Tên <b>môn</b></td></tr><tr><td>MA101</td><td><p>Giải</p><p>tích</p></td></tr></table>"))).text)
    .toBe("Mã | Tên môn\n\nMA101 | Giải tích");
  const slide = `<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/><a:p><a:pPr/><a:r><a:t>Đạo h</a:t></a:r><a:r><a:t>àm</a:t></a:r></a:p><a:p><a:r><a:t>Dòng 2</a:t></a:r><a:br/><a:r><a:t>Dòng 3</a:t></a:r></a:p><a:p/></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  const pptx = await zipOf({ "ppt/presentation.xml": "<p:presentation/>", "ppt/slides/slide1.xml": slide });
  expect((await extractText("bai.pptx", pptx)).text).toBe("## Slide 1\nĐạo hàm\nDòng 2\nDòng 3");
  const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
  const docx = await zipOf({
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Bảng đạo hàm</w:t></w:r></w:p><w:tbl><w:tr>${cell("Hàm")}${cell("Đạo hàm")}</w:tr><w:tr>${cell("x²")}${cell("2x")}</w:tr></w:tbl></w:body></w:document>`,
  });
  expect((await extractText("bang.docx", docx)).text).toBe("Bảng đạo hàm\n\nHàm | Đạo hàm\n\nx² | 2x");
});

// ——— File nén ———

test("a zip is read file by file, skipping images and listing what it could not read", async () => {
  const z = await zipOf({
    "chuong1.md": "# Giới hạn",
    "bang/diem.csv": "a,b\n1,2",
    "anh.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    "__MACOSX/._chuong1.md": "x",
  });
  const r = await extractText("goi.zip", z);
  expect(r.kind).toBe("archive");
  expect(r.text).toBe("# bang/diem.csv\na,b\n1,2\n\n# chuong1.md\n# Giới hạn\n\n(Không đọc: anh.png)");
});

test("a zip entry that would unpack past 20 MB is skipped without being unpacked", async () => {
  const z = await zipOf({ "to.txt": "a".repeat(21 * 1024 * 1024), "nho.txt": "Nội dung nhỏ" });
  expect((await extractText("bom.zip", z)).text).toBe("# nho.txt\nNội dung nhỏ\n\n(Không đọc: to.txt)");
});

/** Tạo file nén bằng chính 7-Zip WebAssembly của app. */
async function sevenZip(type: string, out: string, files: Record<string, string>, inputs = Object.keys(files)) {
  const z = await SevenZip({ print: () => {}, printErr: () => {} });
  z.FS.mkdir("/src");
  for (const [k, v] of Object.entries(files)) {
    const dir = k.includes("/") ? `/src/${k.slice(0, k.lastIndexOf("/"))}` : null;
    if (dir) try { z.FS.mkdir(dir); } catch { /* đã có */ }
    z.FS.writeFile(`/src/${k}`, v);
  }
  z.FS.chdir("/src");
  z.callMain(["a", `-t${type}`, `/${out}`, ...inputs]);
  return new Uint8Array(z.FS.readFile(`/${out}`) as Uint8Array);
}

test("7z, tar.gz (a tar inside a gzip) and bz2 archives are opened inside the app", async () => {
  const files = { "chuong/bai1.md": "# Bài 1\nGiới hạn là gì?", "ghi-chu.txt": "Ôn tập" };
  const seven = await extractText("goi.7z", await sevenZip("7z", "goi.7z", files));
  expect(seven.text).toBe("# chuong/bai1.md\n# Bài 1\nGiới hạn là gì?\n\n# ghi-chu.txt\nÔn tập");
  const tar = await sevenZip("tar", "goi.tar", files);
  const z = await SevenZip({ print: () => {}, printErr: () => {} });
  z.FS.writeFile("/goi.tar", tar);
  z.callMain(["a", "-tgzip", "/goi.tar.gz", "/goi.tar"]);
  const tgz = await extractText("goi.tar.gz", new Uint8Array(z.FS.readFile("/goi.tar.gz") as Uint8Array));
  expect(tgz.text).toBe("# goi.tar/chuong/bai1.md\n# Bài 1\nGiới hạn là gì?\n\n# goi.tar/ghi-chu.txt\nÔn tập");
  const bz2 = await extractText("ghi-chu.txt.bz2", await sevenZip("bzip2", "ghi-chu.txt.bz2", { "ghi-chu.txt": "Ôn tập" }));
  expect(bz2.text).toBe("# ghi-chu.txt\nÔn tập");
});

// ——— Ảnh ———

const reader = (seen: EngineRequest[]) => ({
  loadSettings: async () => DEFAULT_SETTINGS,
  engineFor: () => new FakeEngine((r) => { seen.push(r); return { text: "chữ trong ảnh" }; }),
});
const sentImage = async (seen: EngineRequest[]) => {
  const a = seen.at(-1)!.attachments![0];
  return { mediaType: a.mediaType, meta: a.mediaType.startsWith("image/") ? await sharp(Buffer.from(a.data, "base64")).metadata() : null };
};

/** BMP 2×2 điểm ảnh 24-bit (đỏ, xanh lá / xanh dương, trắng). */
function bmp24(): Uint8Array {
  const b = new Uint8Array(54 + 16);
  const v = new DataView(b.buffer);
  b.set([0x42, 0x4d]);
  v.setUint32(2, b.length, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, 2, true);
  v.setInt32(22, 2, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 24, true);
  // Hàng dưới trước (BGR, đệm cho đủ 4 byte): xanh dương, trắng; rồi hàng trên: đỏ, xanh lá.
  b.set([255, 0, 0, 255, 255, 255, 0, 0], 54);
  b.set([0, 0, 255, 0, 255, 0, 0, 0], 62);
  return b;
}

test("decodeBmp reads uncompressed and RLE-compressed bitmaps", () => {
  expect(Array.from(decodeBmp(bmp24()).data)).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
  // RLE4 4×1, bảng 2 màu: lặp 3 điểm xen kẽ màu 0/1, rồi 1 điểm nguyên văn màu 1, hết hàng, hết ảnh.
  const rle4 = new Uint8Array(62 + 10);
  const v = new DataView(rle4.buffer);
  rle4.set([0x42, 0x4d]);
  v.setUint32(10, 62, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, 4, true);
  v.setInt32(22, 1, true);
  v.setUint16(28, 4, true);
  v.setUint32(30, 2, true);
  v.setUint32(46, 2, true);
  rle4.set([0, 0, 0, 0, 255, 255, 255, 0], 54);
  rle4.set([3, 0x01, 0, 3, 0x11, 0x10, 0, 0, 0, 1], 62);
  const px = Array.from(decodeBmp(rle4).data);
  expect(px.filter((_, i) => i % 4 === 0)).toEqual([0, 255, 0, 255]);
});

test("images Claude does not take (bmp, avif) or that are too wide are converted to JPEG inside the app before sending", async () => {
  const seen: EngineRequest[] = [];
  expect(await readMaterial("bang.bmp", bmp24(), reader(seen))).toMatchObject({ kind: "image", text: "chữ trong ảnh" });
  expect((await sentImage(seen)).mediaType).toBe("image/jpeg");
  const avif = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#fff" } }).avif().toBuffer();
  await readMaterial("anh", new Uint8Array(avif), reader(seen));
  expect((await sentImage(seen)).mediaType).toBe("image/jpeg");
  const wide = await sharp({ create: { width: 9000, height: 20, channels: 3, background: "#fff" } }).png().toBuffer();
  await readMaterial("rong.png", new Uint8Array(wide), reader(seen));
  const sent = await sentImage(seen);
  expect(sent.mediaType).toBe("image/jpeg");
  expect(sent.meta!.width).toBe(2400);
  // PNG vừa cỡ thì gửi nguyên.
  const small = await sharp({ create: { width: 30, height: 30, channels: 3, background: "#000" } }).png().toBuffer();
  await readMaterial("nho.png", new Uint8Array(small), reader(seen));
  expect(seen.at(-1)!.attachments![0]).toEqual({ mediaType: "image/png", data: small.toString("base64") });
});

test("a photo over 5 MB is shrunk below 5 MB instead of being refused", { timeout: 30_000 }, async () => {
  const noise = Buffer.alloc(2600 * 2000 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
  const big = await sharp(noise, { raw: { width: 2600, height: 2000, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
  expect(big.length).toBeGreaterThan(5 * 1024 * 1024);
  const seen: EngineRequest[] = [];
  await readMaterial("anh-chup.jpg", new Uint8Array(big), reader(seen));
  const a = seen[0].attachments![0];
  expect(a.mediaType).toBe("image/jpeg");
  expect(Buffer.from(a.data, "base64").length).toBeLessThanOrEqual(5 * 1024 * 1024);
});

test("a multi-page TIFF scan is sent as a PDF of its pages", async () => {
  const page = (c: string) => sharp({ create: { width: 60, height: 40, channels: 3, background: c } }).png().toBuffer();
  const tiff = await sharp(await Promise.all(["#f00", "#0f0", "#00f"].map(page)), { join: { animated: true } }).tiff().toBuffer();
  const seen: EngineRequest[] = [];
  const m = await readMaterial("scan.tiff", new Uint8Array(tiff), reader(seen));
  expect(m).toMatchObject({ kind: "image", truncated: false });
  const a = seen[0].attachments![0];
  expect(a.mediaType).toBe("application/pdf");
  expect((await PDFDocument.load(Buffer.from(a.data, "base64"))).getPageCount()).toBe(3);
  expect(seen[0].prompt).toContain("bản scan 3 trang");
});

test("a phone photo that only records its rotation in EXIF is turned upright before sending", async () => {
  const sideways = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#fff" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const seen: EngineRequest[] = [];
  await readMaterial("IMG_0002.JPG", new Uint8Array(sideways), reader(seen));
  const sent = await sentImage(seen);
  expect(sent.meta).toMatchObject({ width: 20, height: 40 });
  expect(sent.meta!.orientation ?? 1).toBe(1);
});

test("R40-18: pptx slides are read in the order of the presentation, not by their file names", async () => {
  const slide = (t: string) => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`;
  const pptx = await zipOf({
    "ppt/presentation.xml": '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>',
    "ppt/_rels/presentation.xml.rels": '<Relationships><Relationship Id="rId2" Type="slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="slide" Target="slides/slide2.xml"/></Relationships>',
    "ppt/slides/slide1.xml": slide("Kéo xuống sau"),
    "ppt/slides/slide2.xml": slide("Kéo lên đầu"),
  });
  expect((await extractText("bai.pptx", pptx)).text).toBe("## Slide 1\nKéo lên đầu\n\n## Slide 2\nKéo xuống sau");
});

test("R40b NEW-07: a slide whose relationship target has '..' is still read in order, and a slide missing from the list is kept at the end", async () => {
  const slide = (t: string) => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`;
  const pptx = await zipOf({
    "ppt/presentation.xml": '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst></p:presentation>',
    "ppt/_rels/presentation.xml.rels": '<Relationships><Relationship Id="rId2" Target="./slides/../slides/slide2.xml"/><Relationship Id="rId3" Target="slides/slide1.xml"/></Relationships>',
    "ppt/slides/slide1.xml": slide("Thứ hai"),
    "ppt/slides/slide2.xml": slide("Thứ nhất"),
    "ppt/slides/slide3.xml": slide("Ngoài danh sách"),
  });
  expect((await extractText("bai.pptx", pptx)).text).toBe("## Slide 1\nThứ nhất\n\n## Slide 2\nThứ hai\n\n## Slide 3\nNgoài danh sách");
});

test("an uncompressed zip or a tar whose first file is a PDF is an archive, not a PDF; a PDF with a few junk bytes before %PDF- is still a PDF", async () => {
  const { default: JSZip } = await import("jszip");
  const { detectFormat } = await import("../server/formats");
  const pdf = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
  const zip = new JSZip();
  zip.file("de.pdf", pdf);
  expect((await detectFormat("de.zip", new Uint8Array(await zip.generateAsync({ type: "uint8array" })))).kind).toBe("archive");
  // Tar: phần đầu 512 byte (tên, "ustar" ở byte 257), rồi nội dung file.
  const tar = new Uint8Array(1536);
  tar.set(new TextEncoder().encode("de.pdf"), 0);
  tar.set(new TextEncoder().encode("ustar\x0000"), 257);
  tar.set(pdf, 512);
  expect((await detectFormat("de.tar", tar)).kind).toBe("archive");
  const junk = new Uint8Array([0, 1, 2, 3, ...pdf]);
  expect((await detectFormat("de.pdf", junk)).format).toBe("pdf");
});
