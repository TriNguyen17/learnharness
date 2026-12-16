// Các lỗi tìm ra ở bước review cuối nhánh.
import { mkdtemp, mkdir, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { planner } from "../server/agents/planner";
import type { RoleContext } from "../server/agents/role";
import { teacher } from "../server/agents/teacher";
import { childEnv } from "../server/engines/claude";
import { FakeEngine } from "../server/engines/fake";
import { SessionHub } from "../server/hub";
import { ConflictError, Orchestrator } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { DEFAULT_SETTINGS, loadSettings } from "../server/store/settings";
import { planToMermaid, validatePlan } from "../shared/plan";
import { reviewAccuracy } from "../shared/review";
import type { Session, SessionEvent } from "../shared/schemas";
import { parseChoice } from "../web/src/voice";
import { answer, choiceQ, makeSession } from "./helpers";
import { ObsidianSync } from "../server/obsidian-sync";
import { CardStore } from "../server/store/cards";
import { GraphStore } from "../server/store/graph";

/** ObsidianSync với kho dữ liệu tạm, chỉ để ghi note (không có mệnh đề). */
async function syncFor(vault: string | null): Promise<ObsidianSync> {
  const dir = await mkdtemp(join(tmpdir(), "lh-sync-data-"));
  return new ObsidianSync({ dir, graph: new GraphStore(dir), cards: new CardStore(dir), vaultPath: async () => vault, sessions: async () => new Map() });
}


const at = "2026-12-10T08:00:00.000Z";
const probeAsk = { learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } };

async function orchWith(responder: () => unknown) {
  const dir = await mkdtemp(join(tmpdir(), "lh-hard-"));
  const sessions = new SessionStore(dir);
  const engine = new FakeEngine(responder);
  const orch = new Orchestrator({ dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => engine, hub: new SessionHub(), exporter: null });
  return { dir, sessions, engine, orch };
}

test("two submits at the same time: only one turn runs, the other gets ConflictError", async () => {
  const t = await orchWith(() => probeAsk);
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  const s = (await t.sessions.load(s0.id))!;
  const ans = [answer({ questionId: s.pending!.questions[0].id, choiceIndex: 1, confidence: 50 })];
  const results = await Promise.allSettled([t.orch.submit(s.id, { type: "answers", answers: ans }), t.orch.submit(s.id, { type: "answers", answers: ans })]);
  await t.orch.idle(s.id);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(ConflictError);
  expect(t.engine.calls.filter((c) => c.role !== "reviewer")).toHaveLength(2);
  expect((await t.sessions.load(s.id))!.events.filter((e) => e.type === "answer")).toHaveLength(1);
});

test("addMaterial and submit at the same time do not overwrite each other", async () => {
  const t = await orchWith(() => probeAsk);
  const s0 = await t.orch.createLearnSession({ goal: "G", context: "", goalType: "deep" });
  await t.orch.idle(s0.id);
  const s = (await t.sessions.load(s0.id))!;
  const ans = [answer({ questionId: s.pending!.questions[0].id, choiceIndex: 1 })];
  const r = await Promise.allSettled([
    t.orch.addMaterial(s.id, { name: "a.md", kind: "text", text: "x", truncated: false }),
    t.orch.submit(s.id, { type: "answers", answers: ans }),
  ]);
  await t.orch.idle(s.id);
  const after = (await t.sessions.load(s.id))!;
  if (r[0].status === "fulfilled") expect(after.materials).toHaveLength(1);
  if (r[1].status === "fulfilled") expect(after.events.some((e) => e.type === "answer")).toBe(true);
  expect(r.some((x) => x.status === "rejected")).toBe(true);
});

test("teacher prompt stays under 24000 chars after 8 repair rounds on one node", () => {
  const nodes = [{ id: "a", title: "A", summary: "a", dependsOn: [] }, { id: "b", title: "B", summary: "b", dependsOn: ["a"] }];
  const events: SessionEvent[] = [];
  for (let i = 0; i < 8; i++) {
    events.push({ id: `x${i}`, at, type: "explanation", nodeId: "a", markdown: `GIẢNG-${i} ${"chữ ".repeat(960)}`, isRepair: i > 0, stepSummary: `tóm tắt ${i}`, method: null });
    events.push({ id: `q${i}`, at, type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: `c${i}` }) });
    events.push({ id: `a${i}`, at, type: "answer", answer: answer({ questionId: `c${i}`, choiceIndex: 0, thinking: "nghĩ ".repeat(150) }), correct: false });
  }
  const s = makeSession({ phase: "teach", plan: { message: "m", bigPicture: "b", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes }, planAccepted: true, currentNodeId: "a", events });
  const ctx: RoleContext = { session: s, profile: null, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null }, settings: DEFAULT_SETTINGS, expect: "explain_or_advance", now: at, newId: () => "n", materials: [] };
  const p = teacher.prompt(ctx);
  expect(p.length).toBeLessThan(24_000);
  expect(p).toContain("GIẢNG-7");
  expect(p).toContain("GIẢNG-6");
  expect(p).not.toContain("GIẢNG-0");
  expect(p).toContain("tóm tắt 0");
});

test("planner prompt after stop_probe lists the probe answers given so far", () => {
  const events: SessionEvent[] = [
    { id: "1", at, type: "question", role: "probe", nodeId: null, dimension: null, question: choiceQ({ id: "p1", prompt: "Độ dốc là gì?" }) },
    { id: "2", at, type: "answer", answer: answer({ questionId: "p1", choiceIndex: 1, confidence: 80 }), correct: true },
    { id: "3", at, type: "probe_done", summary: null, stoppedByLearner: true },
  ];
  const ctx: RoleContext = { session: makeSession({ phase: "plan", events }), profile: null, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null }, settings: DEFAULT_SETTINGS, expect: "plan", now: at, newId: () => "n", materials: [] };
  const p = planner.prompt(ctx);
  expect(p).toContain("dừng sớm sau 1 câu");
  expect(p).toContain("Độ dốc là gì?");
  expect(p).not.toContain("bỏ qua bước dò");
});

test("two sessions with the same title on the same day get separate Obsidian notes", async () => {
  const vault = await mkdtemp(join(tmpdir(), "lh-vault2-"));
  const ex = await syncFor(vault);
  await ex.exportSession(makeSession({ id: "aaaaaaaa1", title: "Ôn lại: X" }));
  await ex.exportSession(makeSession({ id: "bbbbbbbb2", title: "Ôn lại: X" }));
  expect((await readdir(join(vault, "LearnHarness", "Buổi học"))).sort()).toHaveLength(2);
});

test("SessionStore.all skips unreadable session files instead of failing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-bad-"));
  const store = new SessionStore(dir);
  await store.save(makeSession({ id: "good" }));
  await mkdir(join(dir, "sessions"), { recursive: true });
  await writeFile(join(dir, "sessions", "bad.json"), "{ không phải json");
  expect((await store.all()).map((s) => s.id)).toEqual(["good"]);
});

test("validatePlan reports duplicate dependencies instead of a fake cycle; mermaid ids are prefixed", () => {
  const nodes = [{ id: "a", title: "A", summary: "", dependsOn: [] }, { id: "end", title: "B", summary: "", dependsOn: ["a", "a"] }];
  const errs = validatePlan(nodes);
  expect(errs.join(" ")).toContain("trùng");
  expect(errs.join(" ")).not.toContain("vòng");
  const m = planToMermaid([nodes[0], { ...nodes[1], dependsOn: ["a"] }], { a: "done" });
  expect(m).toContain('n1["B"]');
  expect(m).toContain("n0 --> n1");
  expect(m).not.toMatch(/\bend\b/);
});

test("reviewAccuracy ignores predict questions (pre-tests)", () => {
  const ev = (id: string, role: "predict" | "check", correct: boolean): SessionEvent[] => [
    { id: `q${id}`, at, type: "question", role, nodeId: "a", dimension: null, question: choiceQ({ id }) },
    { id: `a${id}`, at, type: "answer", answer: answer({ questionId: id, choiceIndex: correct ? 1 : 0 }), correct },
  ];
  const s: Session = makeSession({ events: [...ev("p1", "predict", false), ...ev("p2", "predict", false), ...ev("c1", "check", true)] });
  expect(reviewAccuracy(s)).toBe(100);
});

test("parseChoice understands Vietnamese letter names and a sixth option", () => {
  expect(parseChoice("bê", 4)).toBe(1);
  expect(parseChoice("đáp án xê", 4)).toBe(2);
  expect(parseChoice("đê", 4)).toBe(3);
  expect(parseChoice("dê", 4)).toBe(3);
  expect(parseChoice("sáu", 6)).toBe(5);
  expect(parseChoice("f", 6)).toBe(5);
});

test("childEnv keeps CLAUDE_CODE_OAUTH_TOKEN but drops other parent-session variables", () => {
  const env = childEnv({ CLAUDE_CODE_OAUTH_TOKEN: "tok", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDECODE: "1", PATH: "/bin" });
  expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("tok");
  expect(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined();
  expect(env.CLAUDECODE).toBeUndefined();
});

test("childEnv drops an Anthropic API key or auth token from the shell, so lessons run on the Claude subscription instead of billing the API", () => {
  const env = childEnv({ ANTHROPIC_API_KEY: "sk-ant-x", ANTHROPIC_AUTH_TOKEN: "t", CLAUDE_CODE_OAUTH_TOKEN: "tok", PATH: "/bin" });
  expect(env.ANTHROPIC_API_KEY).toBeUndefined();
  expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  expect(env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: "tok", PATH: "/bin" });
});
