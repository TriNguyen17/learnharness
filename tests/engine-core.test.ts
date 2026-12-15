import { expect, test } from "vitest";
import { z } from "zod";
import { demoResponder, saysNumber } from "../server/engines/demo";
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

test("demo coach still grades an answer sent after a hint, and notes the stumble as the exercise's mistake", () => {
  const act = (prompt: string) => (demoResponder({ ...base({ role: "coach", expect: "coach" }), prompt, schema: {} }) as { action: { verdict: string; mistake?: string | null } }).action;
  const ex = "# Bài hiện tại (vận dụng, level 2)\nTính độ dốc tại $x=4$.\n\n";
  expect(act(`${ex}## Người học (xin gợi ý)\n(không viết gì)\n\n## Bạn đã phản hồi (đang tiến)\nf\nGợi ý: g\n\n## Người học\nđộ dốc là 8`)).toMatchObject({ verdict: "solved", mistake: expect.stringMatching(/\S/) });
  expect(act(`${ex}## Người học\nđộ dốc là 8`)).toMatchObject({ verdict: "solved", mistake: null });
  expect(act(`${ex}## Người học (xin gợi ý)\n(không viết gì)\n\n# Việc cần làm\nNgười học xin gợi ý. Xét đoạn suy nghĩ mới nhất`)).toMatchObject({ verdict: "progress" });
  expect(act(`${ex}## Người học (xin xem lời giải)\n\n# Việc cần làm\nNgười học xin xem lời giải. Trả`)).toMatchObject({ verdict: "gave_up", mistake: expect.stringMatching(/\S/) });
});

test("demo tutor grades the transfer question by what the learner wrote", () => {
  const grade = (said: string) => (demoResponder({ ...base({ role: "teacher", expect: "explain_or_advance" }), prompt: `# Câu kiểm tra\nNgười học trả lời: ${said}`, schema: {}, meta: { sessionId: "x", goalType: "deep", currentNodeId: "n2", nextNodeId: "n3" } }) as { checkAssessment: { verdict: string } | null }).checkAssessment?.verdict;
  expect(grade("Vận tốc là đạo hàm $2t$, lúc $t = 3$ là 6 m/s.")).toBe("correct");
  expect(grade("6m/s")).toBe("correct");
  expect(grade("Xe đi được 9 mét nên chạy 9 m/s.")).toBe("incorrect");
  expect(grade("Không biết")).toBe("incorrect");
  expect(grade("16 m/s")).toBe("incorrect");
});

test("demo adapter says the data is too thin when few answers carry a confidence, and reads the gap otherwise", () => {
  const obs = (line: string) => (demoResponder({ ...base({ role: "adapter", expect: "adapt" }), prompt: `# Hành vi học\n${line}`, schema: {} }) as { observations: string[] }).observations.join(" ");
  expect(obs("- Chưa đủ câu có độ tự tin để so")).toMatch(/chưa đủ/);
  expect(obs("- Tự tin trung bình 80% so với tỉ lệ đúng 75% (lệch 5, trên 4 câu)")).toMatch(/chưa đủ/);
  expect(obs("- Tự tin trung bình 85% so với tỉ lệ đúng 55% (lệch 30, trên 20 câu)")).toMatch(/đi trước/);
  expect(obs("- Tự tin trung bình 50% so với tỉ lệ đúng 80% (lệch -30, trên 20 câu)")).toMatch(/nhiều hơn bạn nghĩ/);
  expect(obs("- Tự tin trung bình 70% so với tỉ lệ đúng 72.5% (lệch -2.5, trên 20 câu)")).toMatch(/sát/);
});

test("demo grading reads common ways to write a number (Codex P10)", () => {
  for (const t of ["6 m/s", "6,0 m/s", "6.0 m/s", "Lấy đạo hàm 2t, thay t = 3.\n\nVậy 6 m/s."]) expect(saysNumber(t, 6)).toBe(true);
  for (const t of ["-6 m/s", "−6 m/s", "16 m/s", "6,5"]) expect(saysNumber(t, 6)).toBe(false);
  expect(saysNumber("18", 8)).toBe(false);
  expect(saysNumber("y' = 2x, tại x = 4 được 8.", 8)).toBe(true);
});
