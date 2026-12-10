import { expect, test } from "vitest";
import { draftText } from "../shared/draft";

test("draftText: null until a draft field opens, then the decoded partial string", () => {
  expect(draftText("")).toBeNull();
  expect(draftText('{"learnerModel": "biết đạo hàm", "action": {"kind": "expl')).toBeNull();
  expect(draftText('{"action": {"kind": "explain", "markdown": "## Ý\\n\\nTốc độ $\\\\frac{')).toBe("## Ý\n\nTốc độ $\\frac{");
  expect(draftText('{"markdown": "xong", "check": {"prompt": "hỏi"}}')).toBe("xong");
});

test("draftText: drops an unfinished escape at the end, decodes \\u escapes", () => {
  expect(draftText('{"markdown": "a\\')).toBe("a");
  expect(draftText('{"markdown": "a\\u00')).toBe("a");
  expect(draftText('{"markdown": "\\u0110\\u1ea1o h\\u00e0m"}')).toBe("Đạo hàm");
  expect(draftText('{"markdown": "x \\"y\\" \\t z"}')).toBe('x "y" \t z');
});

test("draftText: a field name inside a string value or array is not a key; markdown beats feedback beats a question prompt", () => {
  expect(draftText('{"stepSummary": "markdown", "x": ["markdown", "feedback"]')).toBeNull();
  expect(draftText('{"feedback": "đúng rồi", "nextNodeId": "n2", "markdown": "bài mới')).toBe("bài mới");
  expect(draftText('{"feedback" : "khoảng trắng')).toBe("khoảng trắng");
  expect(draftText('{"markdown": "m", "level": 3, "feedback": 1')).toBe("m");
});

test("draftText: a predict turn streams the question prompt; a lecture keeps showing while its check question is written", () => {
  expect(draftText('{"learnerModel": "m", "action": {"kind": "predict", "question": {"kind": "choice", "prompt": "Một chiếc xe')).toBe("Một chiếc xe");
  expect(draftText('{"action": {"markdown": "Bài giảng", "check": {"prompt": "Câu hỏi')).toBe("Bài giảng");
  expect(draftText('{"action": {"feedback": "Tốt", "nextPredict": {"prompt": "Đoán')).toBe("Tốt");
});
