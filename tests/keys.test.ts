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

test("arrow keys move through answer choices like native radios, wrapping at the ends", async () => {
  const { radioStep } = await import("../web/src/lib/keys");
  expect(radioStep("ArrowDown", 0, 4)).toBe(1);
  expect(radioStep("ArrowRight", 3, 4)).toBe(0);
  expect(radioStep("ArrowUp", 0, 4)).toBe(3);
  expect(radioStep("ArrowLeft", 2, 4)).toBe(1);
  expect(radioStep("Home", 2, 4)).toBe(0);
  expect(radioStep("End", 0, 4)).toBe(3);
  expect(radioStep("a", 0, 4)).toBeNull();
});
