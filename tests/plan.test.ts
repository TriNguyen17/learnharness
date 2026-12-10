import { expect, test } from "vitest";
import { plainMath, planToMermaid, topoOrder, validatePlan } from "../shared/plan";
import type { PlanNode } from "../shared/schemas";

const n = (id: string, dependsOn: string[] = [], title = id.toUpperCase()): PlanNode => ({ id, title, summary: `về ${id}`, dependsOn });

test("validatePlan flags duplicate id, unknown dependsOn, self-dependency, cycle, bad id pattern, fewer than 2 or more than 20 nodes", () => {
  const has = (errs: string[], needle: string) => errs.some((e) => e.includes(needle));
  expect(has(validatePlan([n("a"), n("a"), n("b")]), "a")).toBe(true);
  expect(has(validatePlan([n("a"), n("b", ["zz"])]), "zz")).toBe(true);
  expect(has(validatePlan([n("a", ["a"]), n("b")]), "a")).toBe(true);
  const cyc = validatePlan([n("a", ["b"]), n("b", ["a"]), n("c")]);
  expect(cyc.length).toBeGreaterThan(0);
  expect(has(cyc, "a") || has(cyc, "b")).toBe(true);
  expect(has(validatePlan([n("Bad Id"), n("b")]), "Bad Id")).toBe(true);
  expect(validatePlan([n("a")]).length).toBeGreaterThan(0);
  const many = Array.from({ length: 21 }, (_, i) => n(`n${i}`));
  expect(validatePlan(many).length).toBeGreaterThan(0);
  expect(validatePlan(many.slice(0, 20))).toEqual([]);
});

test("validatePlan returns [] for a valid 5-node DAG", () => {
  expect(validatePlan([n("a"), n("b", ["a"]), n("c", ["a"]), n("d", ["b", "c"]), n("e", ["d"])])).toEqual([]);
});

test("topoOrder keeps array order for ties", () => {
  expect(topoOrder([n("a"), n("b", ["a"]), n("c")])).toEqual(["a", "b", "c"]);
  expect(topoOrder([n("c"), n("a"), n("b", ["a"])])).toEqual(["c", "a", "b"]);
  expect(topoOrder([n("b", ["a"]), n("a")])).toEqual(["a", "b"]);
});

test("planToMermaid emits 'graph TD', one 'x --> y' per dependency, 'class y current', and no raw double quote in labels", () => {
  const out = planToMermaid([n("a", [], 'Câu "khó"'), n("b", ["a"]), n("c", ["a", "b"])], { a: "done", b: "current", c: "todo" });
  expect(out.startsWith("graph TD")).toBe(true);
  expect(out.match(/-->/g)?.length).toBe(3);
  expect(out).toContain("n0 --> n1");
  expect(out).toContain("n0 --> n2");
  expect(out).toContain("n1 --> n2");
  expect(out).toContain("class n1 current");
  expect(out).toContain("class n0 done");
  expect(out).toContain(`n0["Câu 'khó'"]`);
  expect(out).toContain("classDef current");
});

test("plainMath turns simple LaTeX in step titles into readable text", () => {
  expect(plainMath("$\\frac{a^h-1}{h}$ là độ dốc gì?")).toBe("(a^h-1)/(h) là độ dốc gì?");
  expect(plainMath("Vì sao $(e^x)'=e^x$")).toBe("Vì sao (e^x)'=e^x");
  expect(plainMath("Đạo hàm của $a^x$ là $L\\cdot a^x$")).toBe("Đạo hàm của a^x là L· a^x");
  expect(plainMath("Không có công thức")).toBe("Không có công thức");
});
