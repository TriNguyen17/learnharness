import { expect, test } from "vitest";
import { fixMathEscapes } from "../web/src/mathText";

test("fixMathEscapes undoes a doubled backslash before a command inside math, like the \\to Claude wrote", () => {
  expect(fixMathEscapes(String.raw`Khi cho $h\\to 0$ trong $\frac{f(x+h)-f(x)}{h}$`)).toBe(String.raw`Khi cho $h\to 0$ trong $\frac{f(x+h)-f(x)}{h}$`);
  expect(fixMathEscapes(String.raw`$$\\frac{a}{b} + \\sqrt{x}$$`)).toBe(String.raw`$$\frac{a}{b} + \sqrt{x}$$`);
  expect(fixMathEscapes(String.raw`$\\{x \mid x > 0\\}$`)).toBe(String.raw`$\{x \mid x > 0\}$`);
  expect(fixMathEscapes(String.raw`$\\\to$`)).toBe(String.raw`$\to$`);
});

test("fixMathEscapes leaves real line breaks, environments, code and text outside math alone", () => {
  const same = [
    String.raw`$$a \\ b$$`,
    String.raw`$$\begin{pmatrix} a & b \\c & d \end{pmatrix}$$`,
    String.raw`Viết ` + "`" + String.raw`$h\\to 0$` + "`" + String.raw` trong code`,
    "```\n" + String.raw`$h\\to 0$` + "\n```",
    String.raw`Đường dẫn C:\\Users\\an không phải công thức`,
    String.raw`Giá \$5 và \\to ngoài công thức`,
    "Không có gạch ngược nào",
  ];
  for (const s of same) expect(fixMathEscapes(s)).toBe(s);
});
