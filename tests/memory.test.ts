import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { formatSubjectMemory, MAX_SUBJECT_MEMORY } from "../server/agents/context";
import { prober } from "../server/agents/prober";
import { planner } from "../server/agents/planner";
import { FakeEngine } from "../server/engines/fake";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { loadProfile, updateProfile } from "../server/store/profile";
import { SessionStore } from "../server/store/sessions";
import { DEFAULT_SETTINGS, loadSettings } from "../server/store/settings";
import { SubjectStore } from "../server/store/subjects";
import type { Session } from "../shared/schemas";
import { makeSession } from "./helpers";

const done = (id: string, title: string, at: string, extra: Partial<Session> = {}): Session =>
  makeSession({
    id, title, goal: title, phase: "done", updatedAt: at,
    plan: { message: "", bigPicture: "", metalearning: { why: "", concepts: [], facts: [], procedures: [], how: "" },
      nodes: [{ id: "a", title: `${title}: bước A`, summary: "", dependsOn: [] }, { id: "b", title: `${title}: bước B`, summary: "", dependsOn: ["a"] }] },
    planAccepted: true, completedNodeIds: ["a"],
    events: [{ id: `${id}f`, at, type: "finish", feedback: "", gaps: [`hổng của ${title}`], nextSteps: [`tiếp của ${title}`] }],
    ...extra,
  });

test("formatSubjectMemory lists finished work newest first, with done steps, gaps, next steps and weak topics", () => {
  const a = done("s1", "Đạo hàm", "2026-12-01T00:00:00.000Z", {
    assessment: { level: "basic", summary: "", topics: [{ name: "Giới hạn", status: "shaky", evidence: "" }, { name: "Hàm số", status: "solid", evidence: "" }], continueFrom: "", suggestions: [] },
  });
  const b = done("s2", "Tích phân", "2026-12-05T00:00:00.000Z");
  const m = formatSubjectMemory({ name: "Giải tích", field: "Toán" }, [a, b])!;
  expect(m).toContain("# Đã học trong môn này: Giải tích (Toán)");
  expect(m.indexOf("Tích phân")).toBeLessThan(m.indexOf("Đạo hàm"));
  expect(m).toContain("Đạo hàm: bước A");
  expect(m).not.toContain("Đạo hàm: bước B");
  expect(m).toContain("hổng của Đạo hàm");
  expect(m).toContain("tiếp của Tích phân");
  expect(m).toContain("Giới hạn (lung lay)");
  expect(m).toContain("Hàm số (vững)");
});

test("formatSubjectMemory stays under the size cap and returns null when nothing was learned yet", () => {
  const many = Array.from({ length: 30 }, (_, i) => done(`s${i}`, `Chủ đề số ${i} ${"x".repeat(80)}`, `2026-12-${String((i % 28) + 1).padStart(2, "0")}T00:00:00.000Z`));
  expect(formatSubjectMemory({ name: "M", field: "" }, many)!.length).toBeLessThanOrEqual(MAX_SUBJECT_MEMORY);
  expect(formatSubjectMemory({ name: "M", field: "" }, [makeSession({ id: "x", phase: "probe" })])).toBeNull();
});

test("prober and planner put the subject memory into their prompt", () => {
  const ctx = {
    session: makeSession({ id: "new" }), profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 }, settings: DEFAULT_SETTINGS,
    expect: "ask_or_done" as const, now: "2026-12-10T00:00:00.000Z", newId: () => "n", materials: [], subjectMemory: "# Đã học trong môn này: X",
  };
  expect(prober.prompt(ctx)).toContain("# Đã học trong môn này: X");
  expect(planner.prompt({ ...ctx, expect: "plan" })).toContain("# Đã học trong môn này: X");
});

test("a new session created in a subject sends earlier sessions of that subject to the prober on its first turn", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-mem-"));
  const sessions = new SessionStore(dir);
  const subjects = new SubjectStore(dir);
  const sub = await subjects.create({ name: "Giải tích", field: "Toán" });
  const other = await subjects.create({ name: "Python", field: "" });
  await sessions.save(done("old", "Đạo hàm", "2026-12-01T00:00:00.000Z"));
  await sessions.save(done("py", "Decorator", "2026-12-02T00:00:00.000Z"));
  await subjects.assign("old", sub.id);
  await subjects.assign("py", other.id);
  const engine = new FakeEngine(() => ({ learnerModel: "m", action: { kind: "done", summary: "s", assessment: null } }));
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: () => loadProfile(dir), updateProfile: (fn) => updateProfile(dir, fn),
    engineFor: () => engine, hub: new SessionHub(), exporter: null,
  });
  const s = await orch.createLearnSession({ goal: "Tích phân", context: "", goalType: "deep", subjectId: sub.id });
  await orch.idle(s.id);
  expect((await subjects.resolver())(s)).toBe(sub.id);
  expect(engine.calls[0].prompt).toContain("hổng của Đạo hàm");
  expect(engine.calls[0].prompt).not.toContain("Decorator");
  await expect(orch.createLearnSession({ goal: "x", context: "", goalType: "deep", subjectId: "khong-co" })).rejects.toThrow(/Không tìm thấy môn/);
});

test("default models favour cheaper settings for probing and planning", () => {
  expect(DEFAULT_SETTINGS.roles.prober).toEqual({ engine: "claude", model: "sonnet", effort: "medium" });
  expect(DEFAULT_SETTINGS.roles.planner).toEqual({ engine: "claude", model: "opus", effort: "high" });
  expect(DEFAULT_SETTINGS.roles.teacher).toEqual({ engine: "claude", model: "opus", effort: "high" });
});
