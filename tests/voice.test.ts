import { expect, test } from "vitest";
import { parseChoice, speakableText } from "../web/src/voice";

test("parseChoice maps 'B', 'đáp án hai', 'câu 3', 'chọn a' to indexes; 'không biết' → 'dontKnow'; out of range or noise → null", () => {
  expect(parseChoice("B", 4)).toBe(1);
  expect(parseChoice("B.", 4)).toBe(1);
  expect(parseChoice("đáp án hai", 4)).toBe(1);
  expect(parseChoice("Câu 3", 4)).toBe(2);
  expect(parseChoice("chọn a", 4)).toBe(0);
  expect(parseChoice("phương án D", 4)).toBe(3);
  expect(parseChoice("năm", 5)).toBe(4);
  expect(parseChoice("tôi chọn đáp án một", 3)).toBe(0);
  expect(parseChoice("Không biết", 4)).toBe("dontKnow");
  expect(parseChoice("tôi không biết", 4)).toBe("dontKnow");
  expect(parseChoice("e", 3)).toBeNull();
  expect(parseChoice("câu 4", 3)).toBeNull();
  expect(parseChoice("hôm nay trời đẹp", 4)).toBeNull();
  expect(parseChoice("", 4)).toBeNull();
});

test("speakableText drops code blocks and replaces math with 'công thức'", () => {
  const md = "## Độ dốc\nĐạo hàm của $x^2$ là **2x**.\n\n```python\nprint(1)\n```\n\n$$\\int f$$\n\n- Xem [tài liệu](http://x.y) nhé";
  const t = speakableText(md);
  expect(t).not.toContain("print");
  expect(t).not.toContain("$");
  expect(t).not.toContain("**");
  expect(t).not.toContain("#");
  expect(t).not.toContain("http");
  expect(t).toContain("Đạo hàm của công thức là 2x.");
  expect(t).toContain("Xem tài liệu nhé");
});

test("parseChoice understands ordinals and polite fillers; speakableText drops images and table rules", () => {
  expect(parseChoice("phương án thứ nhất ạ", 4)).toBe(0);
  expect(parseChoice("chọn đ nhé", 4)).toBe(3);
  expect(parseChoice("câu thứ hai đi", 4)).toBe(1);
  const t = speakableText("Xem hình ![đồ thị](data:image/png;base64,AAA)\n\n| a | b |\n|---|:---:|\n| 1 | 2 |");
  expect(t).not.toContain("data:image");
  expect(t).not.toContain("---");
  expect(t).toContain("Xem hình");
});
