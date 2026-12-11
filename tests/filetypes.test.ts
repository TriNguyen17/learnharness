import JSZip from "jszip";
import { expect, test } from "vitest";
import { ACCEPT_ATTR, fileKind, isAccepted } from "../shared/filetypes";
import { extractText, htmlToText, MaterialError } from "../server/materials";

const enc = (s: string) => new TextEncoder().encode(s);

test("fileKind maps extensions to kinds, case-insensitively, and isAccepted rejects unknown types", () => {
  expect(fileKind("Bài 1.PPTX")).toBe("slides");
  expect(fileKind("a.epub")).toBe("ebook");
  expect(fileKind("a.htm")).toBe("web");
  expect(fileKind("main.py")).toBe("code");
  expect(fileKind("nb.ipynb")).toBe("notebook");
  expect(fileKind("photo.JPG")).toBe("image");
  expect(fileKind("data.csv")).toBe("text");
  expect(isAccepted("x.exe")).toBe(false);
  expect(ACCEPT_ATTR).toContain(".pptx");
});

test("htmlToText drops script/style, keeps paragraph breaks and decodes entities", () => {
  const t = htmlToText("<html><head><style>p{}</style><script>alert(1)</script></head><body><h1>Đạo&nbsp;hàm</h1><p>a &lt; b &amp; c&#39;s</p><p>Hai</p></body></html>");
  expect(t).toContain("Đạo hàm");
  expect(t).toContain("a < b & c's");
  expect(t).not.toContain("alert");
  expect(t.indexOf("Hai")).toBeGreaterThan(t.indexOf("a < b"));
});

test("extractText reads pptx slides in numeric order with slide headings", async () => {
  const z = new JSZip();
  const slide = (t: string) => `<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree><a:t>${t}</a:t><a:t>phần 2</a:t></p:spTree></p:cSld></p:sld>`;
  z.file("ppt/slides/slide10.xml", slide("Mười"));
  z.file("ppt/slides/slide2.xml", slide("Hai"));
  const r = await extractText("bai.pptx", await z.generateAsync({ type: "uint8array" }));
  expect(r.kind).toBe("slides");
  expect(r.text.indexOf("## Slide 2")).toBeLessThan(r.text.indexOf("## Slide 10"));
  expect(r.text).toContain("Hai phần 2");
});

test("extractText keeps slide text in <a:t> tags that carry attributes, and skips look-alike tags", async () => {
  const z = new JSZip();
  z.file("ppt/slides/slide1.xml", `<p:sld xmlns:a="a" xmlns:p="p"><a:t xml:space="preserve"> Đạo hàm </a:t><a:tab/><a:t>là độ dốc</a:t><a:tbl>x</a:tbl></p:sld>`);
  const r = await extractText("bai.pptx", await z.generateAsync({ type: "uint8array" }));
  expect(r.text).toContain("Đạo hàm");
  expect(r.text).toContain("là độ dốc");
  expect(r.text).not.toContain("x");
});

test("htmlToText leaves numeric entities outside Unicode as they are instead of failing the whole file", () => {
  expect(htmlToText("<p>a &#9999999; b &#x110000; c &#65;&#x1F600;</p>")).toBe("a &#9999999; b &#x110000; c A😀\n\n");
});

test("extractText reads epub chapters in spine order", async () => {
  const z = new JSZip();
  z.file("META-INF/container.xml", `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`);
  z.file("OEBPS/content.opf", `<package><manifest><item id="c1" href="ch1.xhtml"/><item id="c2" href="text/ch2.xhtml"/></manifest><spine><itemref idref="c2"/><itemref idref="c1"/></spine></package>`);
  z.file("OEBPS/ch1.xhtml", "<html><body><p>Chương một</p></body></html>");
  z.file("OEBPS/text/ch2.xhtml", "<html><body><p>Chương hai</p></body></html>");
  const r = await extractText("sach.epub", await z.generateAsync({ type: "uint8array" }));
  expect(r.kind).toBe("ebook");
  expect(r.text.indexOf("Chương hai")).toBeLessThan(r.text.indexOf("Chương một"));
});

test("extractText wraps code in a fenced block and reads notebooks cell by cell with text outputs", async () => {
  const code = await extractText("giai.py", enc("def f(x):\n    return x * 2\n"));
  expect(code.kind).toBe("code");
  expect(code.text).toMatch(/^```python\n/);
  const nb = { cells: [
    { cell_type: "markdown", source: ["# Bài 1\n", "Tính đạo hàm"] },
    { cell_type: "code", source: "print(2)", outputs: [{ output_type: "stream", text: ["2\n"] }, { output_type: "display_data", data: { "image/png": "xxx" } }] },
  ], metadata: { kernelspec: { language: "python" } } };
  const r = await extractText("nb.ipynb", enc(JSON.stringify(nb)));
  expect(r.kind).toBe("notebook");
  expect(r.text).toContain("# Bài 1");
  expect(r.text).toContain("```python\nprint(2)\n```");
  expect(r.text).toContain("2");
  expect(r.text).not.toContain("xxx");
});

test("extractText reads html and csv, and still rejects unsupported types", async () => {
  expect((await extractText("trang.html", enc("<p>Xin chào</p>"))).text).toBe("Xin chào");
  expect((await extractText("d.csv", enc("a,b\n1,2"))).text).toBe("a,b\n1,2");
  await expect(extractText("x.exe", enc("MZ"))).rejects.toThrow(MaterialError);
});
