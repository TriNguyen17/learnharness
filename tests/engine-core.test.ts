import { expect, test } from "vitest";
import { z } from "zod";
import { demoResponder } from "../server/engines/demo";
import { FakeEngine, scripted } from "../server/engines/fake";
import { toEngineSchema } from "../server/engines/schema";
import { runStructured, StructuredOutputError } from "../server/engines/structured";
import { EngineError, type EngineRequest } from "../server/engines/types";
import { PlanTurn, ProbeTurn, ProfileTurn, TeachTurn, type Expect, type RoleName } from "../shared/schemas";

const base = (over: Partial<EngineRequest> = {}): Omit<EngineRequest, "schema"> => ({
  role: "prober", expect: "ask_or_done", system: "sys", prompt: "hỏi đi", model: null, effort: null,
  signal: new AbortController().signal, meta: { sessionId: "s1", goalType: "deep", currentNodeId: null, nextNodeId: null }, ...over,
});
const Out = z.strictObject({ n: z.number() });
const usage = { input: 10, output: 5, cacheRead: 1, cacheWrite: 2 };

function walk(v: unknown, visit: (o: Record<string, unknown>) => void) {
  if (Array.isArray(v)) v.forEach((x) => walk(x, visit));
  else if (v && typeof v === "object") {
    visit(v as Record<string, unknown>);
    Object.values(v).forEach((x) => walk(x, visit));
  }
}

test("toEngineSchema(ProbeTurn) has object root, no $schema and no oneOf at any depth, additionalProperties false on every object", () => {
  const js = toEngineSchema(ProbeTurn);
  expect(js.type).toBe("object");
  expect(js.$schema).toBeUndefined();
  let objects = 0;
  walk(js, (o) => {
    expect(o.oneOf).toBeUndefined();
    for (const k of ["minimum", "maximum", "minItems", "maxItems", "minLength", "maxLength", "pattern"]) expect(o[k]).toBeUndefined();
    if (o.type === "object") {
      objects++;
      expect(o.additionalProperties).toBe(false);
    }
  });
  expect(objects).toBeGreaterThanOrEqual(4);
});

test("runStructured returns the first valid output with attempts 1", async () => {
  const eng = new FakeEngine(() => ({ n: 1 }));
  const r = await runStructured(eng, base(), Out, () => []);
  expect(r.output).toEqual({ n: 1 });
  expect(r.attempts).toBe(1);
  expect(eng.calls.length).toBe(1);
  expect(eng.calls[0].schema.type).toBe("object");
});

test("runStructured retries once; second prompt contains '# Lỗi ở lần trả lời trước' and the error text; usage is summed", async () => {
  const eng = scripted([{ n: -1 }, { n: 2 }]);
  const check = (o: { n: number }) => (o.n < 0 ? ["n phải không âm"] : []);
  const r = await runStructured(eng, base(), Out, check);
  expect(r.output).toEqual({ n: 2 });
  expect(r.attempts).toBe(2);
  expect(eng.calls[1].prompt).toContain("hỏi đi");
  expect(eng.calls[1].prompt).toContain("# Lỗi ở lần trả lời trước");
  expect(eng.calls[1].prompt).toContain("n phải không âm");
  expect(r.usage).toEqual({ input: 20, output: 10, cacheRead: 2, cacheWrite: 4 });
});

test("runStructured throws StructuredOutputError after two invalid outputs (zod error or check error)", async () => {
  await expect(runStructured(scripted([{ x: 1 }, { n: "a" }]), base(), Out, () => [])).rejects.toBeInstanceOf(StructuredOutputError);
  const err = await runStructured(scripted([{ n: 1 }, { n: 1 }]), base(), Out, () => ["sai luật"]).catch((e) => e);
  expect(err).toBeInstanceOf(StructuredOutputError);
  expect(err.errors).toEqual(["sai luật"]);
});

test("runStructured rethrows EngineError without retrying", async () => {
  let calls = 0;
  const eng = new FakeEngine(() => {
    calls++;
    throw new EngineError("Claude: đã chạm hạn mức gói", false);
  });
  await expect(runStructured(eng, base(), Out, () => [])).rejects.toThrow("hạn mức");
  expect(calls).toBe(1);
});

test("demoResponder output parses with the role schema for every (role, expect) pair", () => {
  const pairs: [RoleName, Expect, z.ZodType][] = [
    ["profiler", "ask_or_done", ProfileTurn], ["profiler", "done", ProfileTurn],
    ["prober", "ask_or_done", ProbeTurn], ["prober", "done", ProbeTurn],
    ["planner", "plan", PlanTurn],
    ["teacher", "predict", TeachTurn], ["teacher", "explain", TeachTurn], ["teacher", "explain_or_advance", TeachTurn],
    ["teacher", "explain_back", TeachTurn], ["teacher", "finish", TeachTurn],
  ];
  for (const goalType of ["deep", "check"] as const) {
    for (const [role, expect_, schema] of pairs) {
      for (let i = 0; i < 3; i++) {
        const out = demoResponder({ ...base({ role, expect: expect_ }), schema: {}, meta: { sessionId: `d-${goalType}`, goalType, currentNodeId: "n1", nextNodeId: i === 2 ? null : "n2" } });
        const p = schema.safeParse(out);
        expect(p.success, `${role}/${expect_}: ${p.success ? "" : p.error.message}`).toBe(true);
      }
    }
  }
  const done = ProbeTurn.parse(demoResponder({ ...base({ expect: "done" }), schema: {}, meta: { sessionId: "x", goalType: "check", currentNodeId: null, nextNodeId: null } }));
  expect(done.action.kind === "done" && done.action.assessment !== null).toBe(true);
});

test("demo coach grades only the learner's latest attempt, not numbers elsewhere in the prompt", () => {
  const ask = (prompt: string) => (demoResponder({ ...base({ role: "coach", expect: "coach" }), prompt, schema: {}, meta: { sessionId: "x", goalType: "deep", currentNodeId: null, nextNodeId: null } }) as { action: { verdict: string } }).action.verdict;
  const history = "# Lịch sử theo mệnh đề\n- Ý A\n  - 8 ngày trước, bài luyện: sai\n\n# Bài hiện tại (vận dụng, level 2)\nTính độ dốc tại $x=4$.\n\n";
  expect(ask(`${history}## Người học\n5`)).toBe("off_track");
  expect(ask(`${history}## Người học\n5\n\n## Bạn đã phản hồi (lệch hướng)\nf\n\n## Người học\nđộ dốc là 8`)).toBe("solved");
});
