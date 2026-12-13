import { afterEach, expect, test, vi } from "vitest";
import { unsentAnswers } from "../web/src/components/session/QuestionDock";

afterEach(() => vi.unstubAllGlobals());

const q = (id: string, kind: "choice" | "open") => ({ id, kind, prompt: id, options: kind === "choice" ? ["a", "b"] : null }) as never;

test("unsent answers: a picked choice, written text or 'không biết' count; thinking alone or nothing saved does not", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null });
  const qs = [q("a", "choice"), q("b", "open"), q("c", "open"), q("d", "choice")];
  expect(unsentAnswers(qs)).toBe(0);
  store.set("lh.draft.q.a,b,c,d", JSON.stringify({
    a: { choiceIndex: 1 }, b: { text: "  " , thinking: "đang nghĩ" }, c: { text: "x²" }, d: { dontKnow: true },
  }));
  expect(unsentAnswers(qs)).toBe(3);
  store.set("lh.draft.q.a,b,c,d", "{hỏng");
  expect(unsentAnswers(qs)).toBe(0);
});
