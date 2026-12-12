import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { behaviorStats, formatBehavior } from "../server/adapt";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { loadProfile, saveProfile } from "../server/store/profile";
import { SessionStore } from "../server/store/sessions";
import { loadSettings } from "../server/store/settings";
import type { LearnerProfile, Session } from "../shared/schemas";
import { answer, choiceQ, makeSession } from "./helpers";

const learned = (id: string, correct: boolean, repairs: number): Session => makeSession({
  id, phase: "done", updatedAt: "2026-12-09T00:00:00.000Z",
  events: [
    { id: `${id}q`, at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: `${id}c` }) },
    { id: `${id}a`, at: "t", type: "answer", answer: answer({ questionId: `${id}c`, choiceIndex: 0, confidence: 90 }), correct },
    ...Array.from({ length: repairs }, (_, i) => ({ id: `${id}r${i}`, at: "t", type: "explanation" as const, nodeId: "a", markdown: "m", isRepair: true, stepSummary: "s", method: null })),
  ],
});

test("behaviorStats summarises accuracy by question type, repairs, practice and cards without any AI call", () => {
  const practice = makeSession({ id: "p", kind: "practice", phase: "done", practice: { claimIds: [], level: 4, solved: 3, attempts: 5, hintsUsed: 2, exHints: 0, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false } });
  const st = behaviorStats({
    sessions: [learned("a", true, 0), learned("b", false, 2), practice],
    cards: [{ srs: { lapses: 3, reps: 5 } }, { srs: { lapses: 0, reps: 2 } }],
    focus: [{ minutes: 25, at: new Date().toISOString() }],
  });
  expect(st).toMatchObject({ finished: 2, checkAccuracy: 50, repairsPerSession: 1, practice: { sessions: 1, avgLevel: 4, solved: 3, hintsPerAttempt: 0.4 }, cards: { total: 2, reviews: 7, lapses: 3 }, focusMinutes14d: 25 });
  expect(st.calibration.avgConfidence).toBe(90);
  const text = formatBehavior(st);
  expect(text).toContain("50%");
  expect(text).toContain("giảng lại");
});

test("a practice session with no attempt yet is reported as such, not as \"null\" hints per attempt", () => {
  const practice = makeSession({ id: "p", kind: "practice", phase: "practice", practice: { claimIds: [], level: 2, solved: 0, attempts: 0, hintsUsed: 0, exHints: 0, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false } });
  const text = formatBehavior(behaviorStats({ sessions: [practice], cards: [], focus: [] }));
  expect(text).toContain("- Luyện tập: 1 buổi");
  expect(text).toContain("chưa nộp lần nào");
  expect(text).not.toContain("null");
});

const profile: LearnerProfile = { version: 1, updatedAt: "t", interviewSessionId: null, summary: "s", traits: [], teachingAdjustments: ["Ví dụ từ lập trình"], experiments: [], adaptedAt: null };

async function setup(withProfile = true) {
  const dir = await mkdtemp(join(tmpdir(), "lh-adapt-"));
  const sessions = new SessionStore(dir);
  await sessions.save(learned("a", false, 2));
  if (withProfile) await saveProfile(dir, profile);
  const engine = new FakeEngine((req: EngineRequest) => req.role === "adapter" ? {
    observations: ["Bạn tự tin 90% nhưng đúng 0%"],
    changes: [{ kind: "add", adjustment: "Trước mỗi câu kiểm tra, yêu cầu tự giải thích lại bước vừa học" }, { kind: "remove", adjustment: "Ví dụ từ lập trình" }],
    experiment: { hypothesis: "Tự giải thích trước làm giảm tự tin sai", try: "Viết 1 câu giải thích trước mỗi câu kiểm tra", measure: "Độ lệch tự tin", sessions: 3 },
    previousVerdict: null,
  } : {});
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: () => loadProfile(dir), saveProfile: (p) => saveProfile(dir, p), engineFor: () => engine, hub, exporter: null });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  const json = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { dir, engine, json };
}

test("accepting a body that is not a proposal object is a 400, not a server error", async () => {
  const t = await setup();
  for (const body of [null, [], "x"]) expect((await t.json("POST", "/api/profile/adapt/accept", body)).status).toBe(400);
});

test("adapt proposes from real behaviour without saving; accepting applies changes and starts the experiment", async () => {
  const t = await setup();
  const prop = await (await t.json("POST", "/api/profile/adapt")).json();
  expect(prop.changes).toHaveLength(2);
  expect(t.engine.calls[0].prompt).toContain("Ví dụ từ lập trình");
  expect(t.engine.calls[0].prompt).toContain("giảng lại");
  expect((await loadProfile(t.dir))!.experiments).toEqual([]);
  const p = await (await t.json("POST", "/api/profile/adapt/accept", prop)).json();
  expect(p.teachingAdjustments).toEqual(["Trước mỗi câu kiểm tra, yêu cầu tự giải thích lại bước vừa học"]);
  expect(p.experiments[0]).toMatchObject({ status: "running", sessions: 3, sessionsAtStart: 1, try: "Viết 1 câu giải thích trước mỗi câu kiểm tra" });
  expect(p.adaptedAt).not.toBeNull();
  // Lần đề xuất sau nhận thử nghiệm đang chạy để đánh giá.
  await t.json("POST", "/api/profile/adapt");
  expect(t.engine.calls[1].prompt).toContain("Thử nghiệm đang chạy");
  // Sửa hồ sơ bằng tay không làm mất thử nghiệm.
  const edited = await (await t.json("PUT", "/api/profile", { summary: "mới", traits: [], teachingAdjustments: p.teachingAdjustments })).json();
  expect(edited.experiments).toHaveLength(1);
});

test("adapt without a profile → 400", async () => {
  const t = await setup(false);
  expect((await t.json("POST", "/api/profile/adapt")).status).toBe(400);
});

test("a running experiment is passed to every teaching role through the profile section", async () => {
  const { formatProfile } = await import("../server/agents/context");
  const p = { ...profile, experiments: [{ id: "e", hypothesis: "h", try: "Giải mẫu một bài trước khi luyện", measure: "m", sessions: 3, startedAt: "t", sessionsAtStart: 1, status: "running" as const, verdict: null }] };
  expect(formatProfile(p, { answered: 0, avgConfidence: null, accuracy: null, gap: null })).toContain("Thử nghiệm cách học đang chạy (người học đã đồng ý; làm đúng theo đây): Giải mẫu một bài trước khi luyện");
});
