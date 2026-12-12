import { expect, test } from "vitest";
import { isControl, isTyping } from "../web/src/lib/keys";

const el = (tagName: string, role: string | null = null, isContentEditable = false) => ({ tagName, isContentEditable, getAttribute: (n: string) => (n === "role" ? role : null) });

test("page shortcuts leave Enter and Space to a focused button or link (the review page flipped the card instead)", () => {
  expect(isControl(el("BUTTON"))).toBe(true);
  expect(isControl(el("A"))).toBe(true);
  expect(isControl(el("DIV", "button"))).toBe(true);
  expect(isControl(el("DIV"))).toBe(false);
  expect(isControl(el("BODY"))).toBe(false);
  expect(isControl(null)).toBe(false);
  expect(isTyping(el("TEXTAREA"))).toBe(true);
  expect(isTyping(el("DIV", null, true))).toBe(true);
  expect(isTyping(el("BUTTON"))).toBe(false);
});
