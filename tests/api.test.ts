import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { getStatus } from "../server/status";
import { CardStore } from "../server/store/cards";
import { loadProfile, updateProfile } from "../server/store/profile";
import { SessionStore } from "../server/store/sessions";
import { loadSettings, saveSettings } from "../server/store/settings";
import { MAX_SUBJECT_MATERIALS, SubjectStore } from "../server/store/subjects";
import { computeCalibration } from "../shared/grading";
import type { Session } from "../shared/schemas";
import { choiceQ, makeSession } from "./helpers";
import { recentOk } from "../shared/graph";

async function setup(responder: (req: EngineRequest) => unknown = () => ({ learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } }), now?: () => string) {
  const dir = await mkdtemp(join(tmpdir(), "lh-api-"));
  const sessions = new SessionStore(dir);
  const hub = new SessionHub();
  const engine = new FakeEngine(responder);
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: () => loadProfile(dir), updateProfile: (fn) => updateProfile(dir, fn),
    engineFor: () => engine, hub, exporter: null, now,
  });
  const cards = new CardStore(dir);
  const app = createApp({ orch, dir, hub, cards, staticDir: null, status: async () => ({ claude: { ok: true, version: "2.1.337", error: null } }) });
  const json = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { dir, app, orch, json, sessions, hub, engine, cards };
}
const goal = { goal: "Hiểu đạo hàm", context: "", goalType: "deep" };

test("PUT /api/sessions/:id/model persists and clears an override, and refuses unknown models", async () => {
  const t = await setup();
  await t.sessions.save(makeSession());
  const model = { model: "sonnet", effort: "low" };
  const r = await t.json("PUT", "/api/sessions/s1/model", { model });
  expect(r.status).toBe(200);
  expect((await r.json()).modelOverride).toEqual(model);
  expect((await t.sessions.load("s1"))?.modelOverride).toEqual(model);
  expect((await t.json("PUT", "/api/sessions/s1/model", { model: { ...model, model: "gpt-5" } })).status).toBe(400);
  expect((await t.sessions.load("s1"))?.modelOverride).toEqual(model);
  const cleared = await t.json("PUT", "/api/sessions/s1/model", { model: null });
  expect(cleared.status).toBe(200);
  expect((await cleared.json()).modelOverride).toBeNull();
  expect((await t.sessions.load("s1"))?.modelOverride).toBeNull();
});

test("PUT /api/sessions/:id/model rejects malformed bodies and unknown sessions", async () => {
  const t = await setup();
  await t.sessions.save(makeSession());
  for (const payload of [{}, { model: {} }, { model: { model: "", effort: "low" } }, { model: { model: "opus", effort: "invalid" } }, { model: null, extra: true }]) {
    expect((await t.json("PUT", "/api/sessions/s1/model", payload)).status).toBe(400);
  }
  expect((await t.json("PUT", "/api/sessions/missing/model", { model: null })).status).toBe(404);
});

test("profile sessions refuse an override because they have no main roles", async () => {
  const t = await setup();
  await t.sessions.save(makeSession({ kind: "profile" }));
  expect((await t.json("PUT", "/api/sessions/s1/model", { model: { model: "sonnet", effort: "low" } })).status).toBe(400);
  expect((await t.json("PUT", "/api/sessions/s1/model", { model: null })).status).toBe(200);
});

test("PUT /api/sessions/:id/model returns 409 during a turn without changing the session", async () => {
  let release!: () => void;
  let entered!: () => void;
  const inEngine = new Promise<void>((r) => { entered = r; });
  const gate = new Promise<void>((r) => { release = r; });
  const t = await setup(async () => { entered(); await gate; return { learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } }; });
  const s = await t.orch.createLearnSession(goal as Parameters<Orchestrator["createLearnSession"]>[0]);
  await inEngine;
  try {
    expect((await t.json("PUT", `/api/sessions/${s.id}/model`, { model: { model: "haiku", effort: "low" } })).status).toBe(409);
    expect((await t.sessions.load(s.id))?.modelOverride).toBeNull();
  } finally {
    release();
    await t.orch.idle(s.id);
  }
});

test("session model validation refuses a model no main role's engine has (learn: prober/planner/teacher; practice: coach)", async () => {
  const t = await setup();
  const settings = await loadSettings(t.dir);
  const gem = { engine: "gemini", model: "gemini-2.5-pro", effort: "high" } as const;
  await saveSettings(t.dir, { ...settings, roles: { ...settings.roles, prober: gem, planner: gem, teacher: gem, coach: gem } });
  await t.sessions.save(makeSession());
  await t.sessions.save(makeSession({ id: "practice", kind: "practice", phase: "practice" }));
  const model = { model: "opus", effort: "low" };
  for (const id of ["s1", "practice"]) {
    expect((await t.json("PUT", `/api/sessions/${id}/model`, { model })).status).toBe(400);
    expect((await t.json("PUT", `/api/sessions/${id}/model`, { model: { model: null, effort: "low" } })).status).toBe(200);
  }
  expect((await t.json("POST", "/api/sessions", { ...goal, model })).status).toBe(400);
  expect((await t.json("POST", "/api/practice", { ownProblem: "Tính 2 + 2", model })).status).toBe(400);
  expect(t.engine.calls).toHaveLength(0);
});

test("POST /api/sessions accepts a model in JSON and multipart and rejects malformed multipart JSON", async () => {
  const t = await setup();
  const model = { model: "haiku", effort: "low" };
  const form = new FormData();
  for (const [key, value] of Object.entries(goal)) form.set(key, value);
  form.set("model", JSON.stringify(model));
  for (const request of [() => t.json("POST", "/api/sessions", { ...goal, model }), () => t.app.request("/api/sessions", { method: "POST", body: form })]) {
    const r = await request();
    expect(r.status).toBe(201);
    const s = await r.json() as Session;
    await t.orch.idle(s.id);
    expect(s.modelOverride).toEqual(model);
    expect((await t.sessions.load(s.id))?.modelOverride).toEqual(model);
    expect(t.engine.calls.findLast((c) => c.role !== "reviewer")).toMatchObject({ role: "prober", ...model });
  }
  form.set("model", "{bad");
  const bad = await t.app.request("/api/sessions", { method: "POST", body: form });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toEqual({ error: "Model không hợp lệ." });
});

test("POST /api/practice applies the model before the first coach turn for an own problem", async () => {
  const t = await setup(() => ({ action: { kind: "exercise", exerciseKind: "apply", markdown: "Tính 2 + 2", claimIds: [] } }));
  const model = { model: "haiku", effort: "low" };
  const r = await t.json("POST", "/api/practice", { ownProblem: "Tính 2 + 2", model });
  expect(r.status).toBe(201);
  const s = await r.json() as Session;
  await t.orch.idle(s.id);
  expect(s.modelOverride).toEqual(model);
  expect(t.engine.calls[0]).toMatchObject({ role: "coach", ...model });
  expect((await t.sessions.load(s.id))?.turn.status).toBe("idle");
});

test("POST /api/sessions rejects empty or >2000-char goal (400) and returns 201 with the session", async () => {
  const t = await setup();
  expect((await t.json("POST", "/api/sessions", { ...goal, goal: " " })).status).toBe(400);
  expect((await t.json("POST", "/api/sessions", { ...goal, goal: "x".repeat(2001) })).status).toBe(400);
  const bad = await t.json("POST", "/api/sessions", { ...goal, goalType: "nope" });
  expect(bad.status).toBe(400);
  expect((await bad.json()).error).toBeTypeOf("string");
  const r = await t.json("POST", "/api/sessions", goal);
  expect(r.status).toBe(201);
  const s = (await r.json()) as Session;
  expect(s.goal).toBe("Hiểu đạo hàm");
  await t.orch.idle(s.id);
  const list = await (await t.app.request("/api/sessions")).json();
  expect(list).toHaveLength(1);
});

test("POST /api/sessions/:id/input → 202; 409 while running; 400 for mismatched answers; 404 for unknown id", async () => {
  let release!: () => void;
  // Báo khi lượt thứ hai đã vào engine: thả nó ra lúc đó, không đoán bằng thời gian chờ.
  let entered!: () => void;
  const inEngine = new Promise<void>((r) => { entered = r; });
  let calls = 0;
  const t = await setup((req) => {
    if (req.role === "reviewer") return { ok: true, issues: [], corrected: null };
    calls++;
    if (calls === 1) return { learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } };
    if (calls > 2) throw new Error("planner không có trong test này");
    return new Promise((r) => { release = () => r({ learnerModel: "m", action: { kind: "done", summary: "x", assessment: null } }); entered(); });
  });
  const s = (await (await t.json("POST", "/api/sessions", goal)).json()) as Session;
  await t.orch.idle(s.id);
  const loaded = (await (await t.app.request(`/api/sessions/${s.id}`)).json()) as Session;
  const qid = loaded.pending!.questions[0].id;
  expect((await t.json("POST", `/api/sessions/${s.id}/input`, { type: "answers", answers: [] })).status).toBe(400);
  expect((await t.json("POST", "/api/sessions/nope/input", { type: "stop_probe" })).status).toBe(404);
  expect((await t.json("POST", `/api/sessions/${s.id}/input`, { type: "bogus" })).status).toBe(400);
  const ans = { questionId: qid, choiceIndex: 1, dontKnow: false, text: null, confidence: 50, thinking: "", readingNotes: null, myQuestions: [] };
  expect((await t.json("POST", `/api/sessions/${s.id}/input`, { type: "answers", answers: [ans] })).status).toBe(202);
  expect((await t.json("POST", `/api/sessions/${s.id}/input`, { type: "stop_probe" })).status).toBe(409);
  await inEngine;
  release();
  await t.orch.idle(s.id);
});

test("POST /api/sessions/:id/abort → 204", async () => {
  const t = await setup();
  const s = (await (await t.json("POST", "/api/sessions", goal)).json()) as Session;
  expect((await t.app.request(`/api/sessions/${s.id}/abort`, { method: "POST" })).status).toBe(204);
  await t.orch.idle(s.id);
});

test("GET /api/sessions/:id/events sends an initial 'session' event", async () => {
  const t = await setup();
  const s = (await (await t.json("POST", "/api/sessions", goal)).json()) as Session;
  await t.orch.idle(s.id);
  const ac = new AbortController();
  const r = await t.app.request(`/api/sessions/${s.id}/events`, { signal: ac.signal });
  expect(r.headers.get("content-type")).toContain("text/event-stream");
  const reader = r.body!.getReader();
  const { value } = await reader.read();
  const text = new TextDecoder().decode(value);
  expect(text).toContain("event: session");
  expect(text).toContain(`"id":"${s.id}"`);
  ac.abort();
  await reader.cancel().catch(() => {});
});

test("GET /api/sessions/:id/events forwards drafts as 'draft' events after the first session", async () => {
  const t = await setup();
  const s = (await (await t.json("POST", "/api/sessions", goal)).json()) as Session;
  await t.orch.idle(s.id);
  const ac = new AbortController();
  const r = await t.app.request(`/api/sessions/${s.id}/events`, { signal: ac.signal });
  const reader = r.body!.getReader();
  let text = "";
  while (!text.includes("event: session")) text += new TextDecoder().decode((await reader.read()).value);
  await new Promise((r) => setTimeout(r, 20));
  t.hub.publishDraft(s.id, { startedAt: "2026-12-10T00:00:00.000Z", text: "## Bài giảng đang viết" });
  while (!text.includes("event: draft")) text += new TextDecoder().decode((await reader.read()).value);
  expect(text).toContain('"text":"## Bài giảng đang viết"');
  ac.abort();
  await reader.cancel().catch(() => {});
});

test("GET /api/sessions/:id/events from a client that has already gone unsubscribes instead of listening forever", async () => {
  const t = await setup();
  const s = (await (await t.json("POST", "/api/sessions", goal)).json()) as Session;
  await t.orch.idle(s.id);
  let live = 0;
  const subscribe = t.hub.subscribe.bind(t.hub);
  t.hub.subscribe = (id, fn) => { live++; const off = subscribe(id, fn); return () => { live--; off(); }; };
  const ac = new AbortController();
  ac.abort();
  const r = await t.app.request(`/api/sessions/${s.id}/events`, { signal: ac.signal });
  await r.body?.cancel().catch(() => {});
  await new Promise((r) => setTimeout(r, 20));
  expect(live).toBe(0);
});

test("Obsidian sync routes answer 'not enabled' without a sync object and validate deletions input", async () => {
  const t = await setup();
  expect(await (await t.app.request("/api/obsidian/sync")).json()).toEqual({ enabled: false, lastSync: null, waitingSessions: 0, pendingDeletes: [], errors: [] });
  expect((await t.json("POST", "/api/obsidian/sync")).status).toBe(200);
  expect((await t.json("POST", "/api/obsidian/deletions", { ids: [], action: "delete" })).status).toBe(400);
  expect((await t.json("POST", "/api/obsidian/deletions", { ids: ["x"], action: "wipe" })).status).toBe(400);
});

test("API keys: PUT stores a key, GET only reports set/last4; settings accept the gemini engine; models list both engines", async () => {
  const t = await setup();
  expect(await (await t.app.request("/api/keys")).json()).toEqual({ gemini: { set: false, last4: null } });
  const put = await (await t.json("PUT", "/api/keys", { engine: "gemini", key: "AIza-very-secret-1234" })).json();
  expect(put).toEqual({ gemini: { set: true, last4: "1234" } });
  expect(JSON.stringify(await (await t.app.request("/api/keys")).json())).not.toContain("secret");
  expect((await t.json("PUT", "/api/keys", { engine: "openai", key: "x" })).status).toBe(400);
  const s = await (await t.app.request("/api/settings")).json();
  const next = { ...s, roles: { ...s.roles, teacher: { engine: "gemini", model: "gemini-2.5-flash", effort: "high" } } };
  expect((await t.json("PUT", "/api/settings", next)).status).toBe(200);
  const models = await (await t.app.request("/api/models")).json();
  expect(models.claude).toContain("opus");
  expect(models.gemini).toContain("gemini-2.5-flash");
});

test("GET/PUT /api/settings round-trip; PUT rejects an unknown method id", async () => {
  const t = await setup();
  const s = await (await t.app.request("/api/settings")).json();
  expect(s.roles.planner.effort).toBe("high");
  const next = { ...s, vaultPath: "/tmp/vault", enabledMethods: ["feynman"] };
  expect((await t.json("PUT", "/api/settings", next)).status).toBe(200);
  expect((await (await t.app.request("/api/settings")).json()).vaultPath).toBe("/tmp/vault");
  expect((await t.json("PUT", "/api/settings", { ...s, enabledMethods: ["magic"] })).status).toBe(400);
});

test("GET /api/profile → { profile: null, calibration } initially; PUT edits summary, traits, teachingAdjustments", async () => {
  const t = await setup();
  expect(await (await t.app.request("/api/profile")).json()).toEqual({ profile: null, calibration: computeCalibration([]) });
  const edit = { summary: "Tôi thích ví dụ", traits: [{ dimension: "pace", label: "Nhịp", value: "25 phút", evidence: "tự ghi", confidence: "high" }], teachingAdjustments: ["Ví dụ trước"] };
  expect((await t.json("PUT", "/api/profile", edit)).status).toBe(200);
  const got = await (await t.app.request("/api/profile")).json();
  expect(got.profile).toMatchObject({ version: 1, ...edit });
  expect((await t.json("PUT", "/api/profile", { summary: 3 })).status).toBe(400);
});

test("POST /api/profile/interview creates a profile session; GET /api/methods returns 24 cards", async () => {
  const t = await setup(() => ({ notes: "n", action: { kind: "ask", dimension: "goals", questions: [choiceQ({ correctIndex: null, explanation: null })] } }));
  const r = await t.app.request("/api/profile/interview", { method: "POST" });
  expect(r.status).toBe(201);
  const s = (await r.json()) as Session;
  expect(s.kind).toBe("profile");
  await t.orch.idle(s.id);
  const methods = await (await t.app.request("/api/methods")).json();
  expect(methods).toHaveLength(24);
  expect(methods[0]).toHaveProperty("name");
});

test("getStatus parses '2.1.337 (Claude Code)'; a missing binary → ok false with a Vietnamese hint", async () => {
  expect(await getStatus(async () => ({ code: 0, stdout: "2.1.337 (Claude Code)\n" }))).toEqual({ claude: { ok: true, version: "2.1.337", error: null } });
  const bad = await getStatus(async () => { throw new Error("ENOENT"); });
  expect(bad.claude.ok).toBe(false);
  expect(bad.claude.error).toContain("Claude Code");
});

const form = (fields: Record<string, string>, files: { name: string; data: Uint8Array | string }[], field = "files") => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  for (const x of files) f.append(field, new File([x.data as BlobPart], x.name));
  return f;
};

test("POST /api/sessions multipart with a .md file creates a session with one material; an unsupported file → 400 and no session", async () => {
  const t = await setup();
  const r = await t.app.request("/api/sessions", { method: "POST", body: form(goal, [{ name: "chuong1.md", data: "# Giới hạn\nNội dung" }]) });
  expect(r.status).toBe(201);
  const s = (await r.json()) as Session;
  expect(s.materials.map((m) => m.name)).toEqual(["chuong1.md"]);
  await t.orch.idle(s.id);
  const bad = await t.app.request("/api/sessions", { method: "POST", body: form(goal, [{ name: "chuong-trinh.exe", data: "x" }]) });
  expect(bad.status).toBe(400);
  expect((await bad.json()).error).toContain(".exe");
  expect(await t.sessions.list()).toHaveLength(1);
});

test("POST /api/sessions/:id/materials → 201 adds a material; > 20 MB → 413", async () => {
  const t = await setup();
  const s = (await (await t.json("POST", "/api/sessions", goal)).json()) as Session;
  await t.orch.idle(s.id);
  const r = await t.app.request(`/api/sessions/${s.id}/materials`, { method: "POST", body: form({}, [{ name: "ghi-chu.txt", data: "đạo hàm" }], "file") });
  expect(r.status).toBe(201);
  expect(((await r.json()) as Session).materials).toHaveLength(1);
  const big = new Uint8Array(20 * 1024 * 1024 + 1).fill(97);
  const r2 = await t.app.request(`/api/sessions/${s.id}/materials`, { method: "POST", body: form({}, [{ name: "to.txt", data: big }], "file") });
  expect(r2.status).toBe(413);
});

test("POST /api/sessions/:id/review → 201 for a done session; GET /api/reviews lists it", async () => {
  const t = await setup();
  const s = (await (await t.json("POST", "/api/sessions", goal)).json()) as Session;
  await t.orch.idle(s.id);
  expect((await t.app.request(`/api/sessions/${s.id}/review`, { method: "POST" })).status).toBe(400);
  await t.sessions.save({ ...(await t.sessions.load(s.id))!, phase: "done" });
  const items = await (await t.app.request("/api/reviews")).json();
  expect(items).toMatchObject([{ sessionId: s.id, step: 0 }]);
  const r = await t.app.request(`/api/sessions/${s.id}/review`, { method: "POST" });
  expect(r.status).toBe(201);
  const rs = (await r.json()) as Session;
  expect(rs.reviewOf).toBe(s.id);
  await t.orch.idle(rs.id);
});

test("subjects API: create (201), duplicate name (400), assign a session on create and move it, unknown subject (404), delete unassigns", async () => {
  const t = await setup();
  const r = await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" });
  expect(r.status).toBe(201);
  const sub = await r.json();
  expect((await t.json("POST", "/api/subjects", { name: "giải tích" })).status).toBe(400);
  expect((await t.json("POST", "/api/sessions", { ...goal, subjectId: "khong-co" })).status).toBe(404);
  const s = await (await t.json("POST", "/api/sessions", { ...goal, subjectId: sub.id })).json();
  const list = async () => (await (await t.json("GET", "/api/sessions")).json()) as { id: string; subjectId: string | null }[];
  expect((await list()).find((x) => x.id === s.id)?.subjectId).toBe(sub.id);
  expect((await t.json("PUT", `/api/sessions/${s.id}/subject`, { subjectId: null })).status).toBe(200);
  expect((await list()).find((x) => x.id === s.id)?.subjectId).toBeNull();
  expect((await t.json("PUT", `/api/sessions/nope/subject`, { subjectId: sub.id })).status).toBe(404);
  await t.json("PUT", `/api/sessions/${s.id}/subject`, { subjectId: sub.id });
  const up = await t.json("PUT", `/api/subjects/${sub.id}`, { name: "Giải tích 1", field: "Toán" });
  expect((await up.json()).name).toBe("Giải tích 1");
  expect((await t.json("DELETE", `/api/subjects/${sub.id}`)).status).toBe(200);
  expect((await (await t.json("GET", "/api/subjects")).json()).subjects).toEqual([]);
  expect((await list()).find((x) => x.id === s.id)?.subjectId).toBeNull();
  expect((await t.json("DELETE", `/api/subjects/${sub.id}`)).status).toBe(404);
});

test("DELETE /api/sessions/:id/materials/:mid removes the material; unknown material → 404; up to 30 files per session", async () => {
  const t = await setup(() => { throw new Error("chưa cần AI"); });
  const f = new FormData();
  f.append("goal", "G"); f.append("context", ""); f.append("goalType", "deep");
  for (let i = 0; i < 12; i++) f.append("files", new File([`nội dung ${i}`], `t${i}.md`));
  const r = await t.app.request("/api/sessions", { method: "POST", body: f });
  expect(r.status).toBe(201);
  const s = await r.json();
  expect(s.materials).toHaveLength(12);
  await t.orch.idle(s.id);
  const del = await t.json("DELETE", `/api/sessions/${s.id}/materials/${s.materials[0].id}`);
  expect(del.status).toBe(200);
  expect((await del.json()).materials).toHaveLength(11);
  expect((await t.json("DELETE", `/api/sessions/${s.id}/materials/nope`)).status).toBe(404);
});

test("an image dropped into a session is transcribed by the reader role and its usage is recorded", async () => {
  const t = await setup((req) => (req.role === "reader" ? { text: "Đề: tính $\\int x\\,dx$" } : { learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } }));
  const s = await (await t.json("POST", "/api/sessions", goal)).json();
  await t.orch.idle(s.id);
  const f = new FormData();
  f.append("file", new File([new Uint8Array([137, 80, 78, 71])], "de.png", { type: "image/png" }));
  const r = await t.app.request(`/api/sessions/${s.id}/materials`, { method: "POST", body: f });
  expect(r.status).toBe(201);
  const after = await r.json();
  expect(after.materials.at(-1)).toMatchObject({ name: "de.png", kind: "image" });
  expect(after.usage.some((u: { role: string }) => u.role === "reader")).toBe(true);
});

test("an image dropped on a finished session is refused before the reader spends tokens on it", async () => {
  const t = await setup((req) => (req.role === "reader" ? { text: "x" } : { learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } }));
  const s = makeSession({ id: "finished1", phase: "done" });
  await t.sessions.save(s);
  const f = new FormData();
  f.append("file", new File([new Uint8Array([137, 80, 78, 71])], "de.png", { type: "image/png" }));
  const r = await t.app.request(`/api/sessions/${s.id}/materials`, { method: "POST", body: f });
  expect(r.status).toBe(400);
  expect(t.engine.calls.some((c) => c.role === "reader")).toBe(false);
});

test("an image dropped into a full subject library is refused before the reader spends tokens on it", async () => {
  const t = await setup((req) => (req.role === "reader" ? { text: "x" } : { learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } }));
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json();
  const store = new SubjectStore(t.dir);
  await Promise.all(Array.from({ length: MAX_SUBJECT_MATERIALS }, (_, i) => store.addMaterial(sub.id, { name: `f${i}.txt`, kind: "text", text: "x", truncated: false })));
  const f = new FormData();
  f.append("file", new File([new Uint8Array([137, 80, 78, 71])], "de.png", { type: "image/png" }));
  const r = await t.app.request(`/api/subjects/${sub.id}/materials`, { method: "POST", body: f });
  expect(r.status).toBe(400);
  expect((await r.json()).error).toContain(`tối đa ${MAX_SUBJECT_MATERIALS} file`);
  expect(t.engine.calls.some((c) => c.role === "reader")).toBe(false);
});

test("subject library: add and remove files; a new session in that subject sees library excerpts in its first prompt", async () => {
  const t = await setup();
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json();
  const f = new FormData();
  f.append("file", new File(["Quy tắc L'Hôpital dùng khi giới hạn có dạng 0/0."], "giao-trinh.md"));
  const r = await t.app.request(`/api/subjects/${sub.id}/materials`, { method: "POST", body: f });
  expect(r.status).toBe(201);
  const after = await r.json();
  expect(after.materials).toHaveLength(1);
  expect(after.materials[0]).toMatchObject({ name: "giao-trinh.md", kind: "text" });
  const s = await (await t.json("POST", "/api/sessions", { ...goal, subjectId: sub.id })).json();
  await t.orch.idle(s.id);
  const engine = (t.orch as unknown as { d: { engineFor: () => { calls: { prompt: string }[] } } }).d.engineFor();
  expect(engine.calls[0].prompt).toContain("L'Hôpital");
  const del = await t.json("DELETE", `/api/subjects/${sub.id}/materials/${after.materials[0].id}`);
  expect((await del.json()).materials).toEqual([]);
  expect((await t.json("DELETE", `/api/subjects/${sub.id}/materials/nope`)).status).toBe(404);
  expect((await t.app.request(`/api/subjects/khong-co/materials`, { method: "POST", body: f })).status).toBe(404);
});

test("deleting a subject removes its library files; its claims and cards stay, with no subject", async () => {
  const t = await setup();
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json();
  const f = new FormData();
  f.append("file", new File(["Giới hạn dạng 0/0."], "gt.md"));
  expect((await t.app.request(`/api/subjects/${sub.id}/materials`, { method: "POST", body: f })).status).toBe(201);
  const lib = join(t.dir, "materials", `subject-${sub.id}`);
  expect((await readdir(lib)).length).toBe(1);
  const at = "2026-12-01T00:00:00.000Z";
  await t.orch.graph.change((g) => ({ graph: { ...g, claims: [
    { id: "c1", text: "Đạo hàm là giới hạn", kind: "concept", subjectId: sub.id, sources: [], evidence: { correct: 1, total: 1 }, createdAt: at, updatedAt: at },
    { id: "c2", text: "Khác môn", kind: "concept", subjectId: "khac", sources: [], evidence: { correct: 1, total: 1 }, createdAt: at, updatedAt: at },
  ] }, out: null }));
  expect((await t.json("POST", "/api/cards", { front: "Hỏi", back: "Đáp", kind: "basic", subjectId: sub.id })).status).toBe(201);
  expect((await t.json("DELETE", `/api/subjects/${sub.id}`)).status).toBe(200);
  await expect(readdir(lib)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await t.orch.graph.load()).claims.map((c) => [c.id, c.subjectId])).toEqual([["c1", null], ["c2", "khac"]]);
  const cards = await (await t.json("GET", "/api/cards")).json();
  expect(cards.map((c: { subjectId: string | null }) => c.subjectId)).toEqual([null]);
});


test("GET /api/graph returns claims and edges; POST /api/sessions/:id/graph refuses unfinished sessions", async () => {
  const t = await setup();
  expect(await (await t.json("GET", "/api/graph")).json()).toEqual({ version: 1, claims: [], edges: [], notes: {} });
  const s = await (await t.json("POST", "/api/sessions", goal)).json();
  await t.orch.idle(s.id);
  expect((await t.json("POST", `/api/sessions/${s.id}/graph`)).status).toBe(400);
});

test("PUT /api/settings rejects a model from another engine and Gemini for the researcher", async () => {
  const t = await setup();
  const s = await (await t.app.request("/api/settings")).json();
  const put = (roles: Record<string, unknown>) => t.json("PUT", "/api/settings", { ...s, roles: { ...s.roles, ...roles } });
  expect((await put({ teacher: { engine: "gemini", model: "opus", effort: "high" } })).status).toBe(400);
  expect((await put({ teacher: { engine: "claude", model: "gemini-2.5-pro", effort: "high" } })).status).toBe(400);
  expect((await put({ researcher: { engine: "gemini", model: "gemini-2.5-pro", effort: "high" } })).status).toBe(400);
  expect((await put({ teacher: { engine: "gemini", model: null, effort: "high" } })).status).toBe(200);
});

test("closing the request stops a side-role model call (research): the engine sees the abort", async () => {
  let seen: AbortSignal | null = null;
  let entered!: () => void;
  const inEngine = new Promise<void>((r) => { entered = r; });
  const t = await setup((req) => {
    if (req.role !== "researcher") return { learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } };
    seen = req.signal;
    entered();
    return new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new Error("aborted"))));
  });
  const s = await (await t.json("POST", "/api/sessions", goal)).json();
  await t.orch.idle(s.id);
  const ac = new AbortController();
  const r = Promise.resolve(t.app.request(`/api/sessions/${s.id}/research`, { method: "POST", signal: ac.signal })).catch(() => null);
  await inEngine;
  ac.abort();
  await r;
  expect(seen).not.toBeNull();
  expect(seen!.aborted).toBe(true);
});

test("PUT /api/sessions/:id/title renames a session; an empty or too long title is refused", async () => {
  const t = await setup();
  const s = await (await t.json("POST", "/api/sessions", goal)).json();
  await t.orch.idle(s.id);
  expect((await t.json("PUT", `/api/sessions/${s.id}/title`, { title: "   " })).status).toBe(400);
  expect((await t.json("PUT", `/api/sessions/${s.id}/title`, { title: "x".repeat(121) })).status).toBe(400);
  const r = await t.json("PUT", `/api/sessions/${s.id}/title`, { title: "  LLM:   toán  " });
  expect(r.status).toBe(200);
  expect((await t.sessions.load(s.id))!.title).toBe("LLM: toán");
  expect((await t.json("PUT", "/api/sessions/nope/title", { title: "x" })).status).toBe(404);
});

test("system prompts: list, edit (used by the next turn), reset to the original; unknown names are 404", async () => {
  const { setPromptOverrideDir } = await import("../server/prompt-files");
  const { buildSystemPrompt } = await import("../server/agents/prompts");
  const t = await setup();
  setPromptOverrideDir(t.dir);
  try {
    const list = await (await t.json("GET", "/api/prompts")).json() as { name: string; edited: boolean }[];
    expect(list.map((p) => p.name)).toContain("teacher");
    expect(list.every((p) => !p.edited)).toBe(true);
    const before = await buildSystemPrompt("reviewer", []);
    const got = await (await t.json("GET", "/api/prompts/reviewer")).json();
    expect(got).toMatchObject({ name: "reviewer", edited: false });
    expect(before).toContain(got.original.trim().slice(0, 40));
    const saved = await (await t.json("PUT", "/api/prompts/reviewer", { text: "Prompt soát bài của tôi." })).json();
    expect(saved).toMatchObject({ edited: true, outdated: false, text: "Prompt soát bài của tôi." });
    // Bản gốc đổi sau lần sửa (mô phỏng bằng mã bản gốc khác), hay bản sửa từ trước khi app ghi mã: báo bản sửa đã cũ.
    await writeFile(join(t.dir, "prompts", "reviewer.base"), "ma-cu");
    expect(await (await t.json("GET", "/api/prompts/reviewer")).json()).toMatchObject({ edited: true, outdated: true });
    expect((await (await t.json("GET", "/api/prompts")).json() as { name: string; outdated: boolean }[]).find((p) => p.name === "reviewer")!.outdated).toBe(true);
    await rm(join(t.dir, "prompts", "reviewer.base"));
    expect(await (await t.json("GET", "/api/prompts/reviewer")).json()).toMatchObject({ outdated: true });
    // Lưu lại (đã xem bản gốc mới): hết cũ.
    expect(await (await t.json("PUT", "/api/prompts/reviewer", { text: "Prompt soát bài của tôi." })).json()).toMatchObject({ outdated: false });
    expect(await buildSystemPrompt("reviewer", [])).toContain("Prompt soát bài của tôi.");
    const reset = await (await t.json("DELETE", "/api/prompts/reviewer")).json();
    expect(reset.edited).toBe(false);
    expect(await buildSystemPrompt("reviewer", [])).toBe(before);
    expect((await t.json("GET", "/api/prompts/..%2Fsettings")).status).toBe(404);
    expect((await t.json("PUT", "/api/prompts/nope", { text: "x" })).status).toBe(404);
    expect((await t.json("PUT", "/api/prompts/reviewer", { text: "" })).status).toBe(400);
  } finally {
    setPromptOverrideDir(null);
  }
});

test("session model validation accepts a model from the engine of any main role of the session", async () => {
  const t = await setup();
  const { saveSettings } = await import("../server/store/settings");
  const { engineModels } = await import("../server/engines/models");
  const gem = engineModels().gemini[0];
  const st = await loadSettings(t.dir);
  await saveSettings(t.dir, { ...st, roles: { ...st.roles, prober: { engine: "gemini", model: gem, effort: "medium" } } });
  const s = await (await t.json("POST", "/api/sessions", goal)).json();
  await t.orch.idle(s.id);
  expect((await t.json("PUT", `/api/sessions/${s.id}/model`, { model: { model: gem, effort: "low" } })).status).toBe(200);
  expect((await t.json("PUT", `/api/sessions/${s.id}/model`, { model: { model: "opus", effort: "low" } })).status).toBe(200);
  expect((await t.json("PUT", `/api/sessions/${s.id}/model`, { model: { model: "gpt-5", effort: "low" } })).status).toBe(400);
});

test("a session model may leave the effort empty: only the model changes", async () => {
  const t = await setup();
  const s = await (await t.json("POST", "/api/sessions", goal)).json();
  await t.orch.idle(s.id);
  const r = await t.json("PUT", `/api/sessions/${s.id}/model`, { model: { model: "sonnet", effort: null } });
  expect(r.status).toBe(200);
  expect((await t.sessions.load(s.id))!.modelOverride).toEqual({ model: "sonnet", effort: null });
});

test("deleting a subject that is cut off midway can be run again and clears the claims' and cards' subject", async () => {
  const t = await setup();
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json();
  await t.orch.graph.change(() => ({ graph: { version: 1, claims: [{ id: "c1", text: "Đạo hàm", kind: "concept", subjectId: sub.id, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }], edges: [] }, out: null }));
  const card = await (await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic", claimId: null, subjectId: sub.id })).json();
  expect(card.subjectId).toBe(sub.id);
  const real = t.orch.graph.change.bind(t.orch.graph);
  let fail = true;
  t.orch.graph.change = (async (fn: Parameters<typeof real>[0]) => {
    if (fail) { fail = false; throw Object.assign(new Error("EBUSY: graph.json"), { code: "EBUSY" }); }
    return real(fn);
  }) as typeof real;
  expect((await t.json("DELETE", `/api/subjects/${sub.id}`)).status).toBe(500);
  expect((await t.json("DELETE", `/api/subjects/${sub.id}`)).status).toBe(200);
  expect((await t.orch.graph.load()).claims[0].subjectId).toBeNull();
  expect((await (await t.json("GET", "/api/cards")).json()).find((c: { id: string }) => c.id === card.id).subjectId).toBeNull();
  expect((await (await t.json("GET", "/api/subjects")).json()).subjects).toEqual([]);
});

test("a card review is graded once: a repeated or second-tab grade from the same state is refused, and a graph hiccup does not make the learner grade again", async () => {
  const t = await setup();
  const card = await (await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic", claimId: null })).json();
  const ok = await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: card.front, back: card.back });
  expect(ok.status).toBe(200);
  expect((await ok.json()).srs.reps).toBe(1);
  // Bấm lại (hay tab khác) từ cùng trạng thái reps 0: không chấm thêm.
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: card.front, back: card.back })).status).toBe(409);
  const after = (await (await t.json("GET", "/api/cards")).json()).find((c: { id: string }) => c.id === card.id);
  expect(after.srs.reps).toBe(1);
  // Thiếu reps: không biết người học chấm từ trạng thái nào, nên không nhận (hai lần gửi sẽ chấm hai lần).
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3 })).status).toBe(400);
  // Thẻ gắn mệnh đề; ghi đồ thị lỗi sau khi thẻ đã lưu: báo lỗi để người học bấm lại; lần bấm lại không chấm thẻ thêm (409)
  // nhưng ghi nốt kết quả vào đồ thị, đúng một lần.
  await t.orch.graph.change((g) => ({ graph: { ...g, claims: [...g.claims, { id: "cl1", text: "Mệnh đề", kind: "concept", subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }] }, out: null }));
  const linked = await (await t.json("POST", "/api/cards", { front: "f2", back: "b2", kind: "basic", claimId: "cl1" })).json();
  const real = t.orch.recordEvidence.bind(t.orch);
  let fail = true;
  t.orch.recordEvidence = (async (...a: Parameters<typeof real>) => { if (fail) { fail = false; throw new Error("EBUSY: graph.json"); } return real(...a); }) as typeof real;
  const r = await t.json("POST", `/api/cards/${linked.id}/review`, { rating: 4, reps: 0, front: linked.front, back: linked.back });
  expect(r.status).toBeGreaterThanOrEqual(500);
  const evidence = async () => (await t.orch.graph.load()).claims.find((c) => c.id === "cl1")!.evidence;
  expect((await evidence()).total).toBe(0);
  expect((await t.json("POST", `/api/cards/${linked.id}/review`, { rating: 4, reps: 0, front: linked.front, back: linked.back })).status).toBe(409);
  expect(await evidence()).toMatchObject({ correct: 1, total: 1 });
  expect((await t.json("POST", `/api/cards/${linked.id}/review`, { rating: 4, reps: 0, front: linked.front, back: linked.back })).status).toBe(409);
  expect((await evidence()).total).toBe(1);
  const card2 = (await (await t.json("GET", "/api/cards")).json()).find((c: { id: string }) => c.id === linked.id);
  expect(card2.srs.reps).toBe(1);
});

test("review results the graph missed are written when the due list is opened again, one card's failure not blocking another, and before a card is deleted", async () => {
  const t = await setup();
  for (const id of ["cl1", "cl2"]) await t.orch.graph.change((g) => ({ graph: { ...g, claims: [...g.claims, { id, text: id, kind: "concept", subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }] }, out: null }));
  const total = async (id: string) => (await t.orch.graph.load()).claims.find((c) => c.id === id)!.evidence.total;
  const a = await (await t.json("POST", "/api/cards", { front: "a", back: "a", kind: "basic", claimId: "cl1" })).json();
  const b = await (await t.json("POST", "/api/cards", { front: "b", back: "b", kind: "basic", claimId: "cl2" })).json();
  const real = t.orch.recordEvidence.bind(t.orch);
  const broken = new Set(["cl1", "cl2"]);
  t.orch.recordEvidence = (async (...x: Parameters<typeof real>) => { if (broken.has(x[0][0])) throw new Error("EBUSY: graph.json"); return real(...x); }) as typeof real;
  for (const card of [a, b]) expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: card.front, back: card.back })).status).toBeGreaterThanOrEqual(500);
  // Ghi cl2 được lại, cl1 vẫn lỗi (thẻ a đứng trước b): mở danh sách đến hạn thì b được ghi nốt, không chờ khởi động lại.
  broken.delete("cl2");
  expect((await t.app.request("/api/cards/due")).status).toBe(200);
  await vi.waitFor(async () => expect(await total("cl2")).toBe(1));
  expect(await total("cl1")).toBe(0);
  // Xóa thẻ a khi kết quả ôn của nó chưa vào được đồ thị: chưa xóa; đồ thị ghi được thì ghi nốt rồi mới xóa.
  expect((await t.app.request(`/api/cards/${a.id}`, { method: "DELETE" })).status).toBeGreaterThanOrEqual(500);
  expect((await (await t.app.request("/api/cards")).json()).map((c: { id: string }) => c.id)).toContain(a.id);
  broken.delete("cl1");
  expect((await t.app.request(`/api/cards/${a.id}`, { method: "DELETE" })).status).toBe(200);
  expect(await total("cl1")).toBe(1);
  expect((await (await t.app.request("/api/cards")).json()).map((c: { id: string }) => c.id)).toEqual([b.id]);
});

const addClaims = (t: Awaited<ReturnType<typeof setup>>, ...ids: string[]) => t.orch.graph.change((g) => ({ graph: { ...g, claims: [...g.claims, ...ids.map((id) => ({ id, text: id, kind: "concept" as const, subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }))] }, out: null }));

test("a card graded again in another tab while it is being deleted is not deleted with that grade unwritten", async () => {
  const t = await setup();
  await addClaims(t, "cl1");
  const card = await (await t.json("POST", "/api/cards", { front: "a", back: "a", kind: "basic", claimId: "cl1" })).json();
  const real = t.orch.recordEvidence.bind(t.orch);
  let broken = true;
  let regraded = false;
  t.orch.recordEvidence = (async (...x: Parameters<typeof real>) => {
    if (broken) throw new Error("EBUSY: graph.json");
    // Lần xóa đang ghi nốt lần ôn đầu thì tab khác chấm thẻ lần nữa, và lần ghi đồ thị của lần chấm đó lỗi.
    if (x[2] === `review:${card.id}:1` && !regraded) {
      regraded = true;
      broken = true;
      expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 1, front: card.front, back: card.back })).status).toBeGreaterThanOrEqual(500);
      broken = false;
    }
    return real(...x);
  }) as typeof real;
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: card.front, back: card.back })).status).toBeGreaterThanOrEqual(500);
  broken = false;
  expect((await t.app.request(`/api/cards/${card.id}`, { method: "DELETE" })).status).toBe(200);
  expect(regraded).toBe(true);
  expect((await t.orch.graph.load()).claims[0].evidence.total).toBe(2);
  expect(await t.cards.all()).toEqual([]);
});

test("a review result written to the graph later keeps the time it was graded, not the time it was written", async () => {
  let clock: string | null = null;
  const t = await setup(undefined, () => clock ?? new Date().toISOString());
  await addClaims(t, "cl1");
  const card = await (await t.json("POST", "/api/cards", { front: "a", back: "a", kind: "basic", claimId: "cl1" })).json();
  const real = t.orch.recordEvidence.bind(t.orch);
  let broken = true;
  t.orch.recordEvidence = (async (...x: Parameters<typeof real>) => { if (broken) throw new Error("EBUSY: graph.json"); return real(...x); }) as typeof real;
  const before = Date.now();
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: card.front, back: card.back })).status).toBeGreaterThanOrEqual(500);
  // Bốn ngày sau mới ghi được: lần ôn vẫn là lần ôn ngay hôm tạo mệnh đề, không thành lần nhớ lại sau nhiều ngày.
  broken = false;
  clock = new Date(before + 4 * 86_400_000).toISOString();
  expect((await t.app.request("/api/cards/due")).status).toBe(200);
  await vi.waitFor(async () => expect((await t.orch.graph.load()).claims[0].evidence.total).toBe(1));
  const at = Date.parse((await t.orch.graph.load()).claims[0].evidence.log![0].at);
  expect(at).toBeGreaterThanOrEqual(before);
  expect(at).toBeLessThan(before + 86_400_000);
});

test("a review result saved by an older version without its grading time takes the card's last review time", async () => {
  let clock: string | null = null;
  const t = await setup(undefined, () => clock ?? new Date().toISOString());
  await addClaims(t, "cl1");
  const card = await (await t.json("POST", "/api/cards", { front: "a", back: "a", kind: "basic", claimId: "cl1" })).json();
  const real = t.orch.recordEvidence.bind(t.orch);
  let broken = true;
  t.orch.recordEvidence = (async (...x: Parameters<typeof real>) => { if (broken) throw new Error("EBUSY: graph.json"); return real(...x); }) as typeof real;
  const before = Date.now();
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: card.front, back: card.back })).status).toBeGreaterThanOrEqual(500);
  // Bản cũ: kết quả chờ không có at.
  const file = join(t.dir, "cards.json");
  const data = JSON.parse(await readFile(file, "utf8"));
  for (const c of data.cards) for (const p of c.pending) delete p.at;
  await writeFile(file, JSON.stringify(data));
  broken = false;
  clock = new Date(before + 4 * 86_400_000).toISOString();
  const fresh = new CardStore(t.dir);
  const app = createApp({ orch: t.orch, dir: t.dir, hub: t.hub, cards: fresh, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  expect((await app.request("/api/cards/due")).status).toBe(200);
  await vi.waitFor(async () => expect((await t.orch.graph.load()).claims[0].evidence.total).toBe(1));
  const at = Date.parse((await t.orch.graph.load()).claims[0].evidence.log![0].at);
  expect(at).toBeLessThan(before + 86_400_000);
});

test("when a card cannot drop a review the graph already took, the rest of that pass waits, so the graph's memory of that review is not pushed out", async () => {
  const t = await setup();
  await addClaims(t, "cl1", "cl2");
  const total = async (id: string) => (await t.orch.graph.load()).claims.find((c) => c.id === id)!.evidence.total;
  const a = await (await t.json("POST", "/api/cards", { front: "a", back: "a", kind: "basic", claimId: "cl1" })).json();
  const b = await (await t.json("POST", "/api/cards", { front: "b", back: "b", kind: "basic", claimId: "cl2" })).json();
  const real = t.orch.recordEvidence.bind(t.orch);
  let broken = true;
  const calls: string[] = [];
  t.orch.recordEvidence = (async (...x: Parameters<typeof real>) => { calls.push(x[0][0]); if (broken) throw new Error("EBUSY: graph.json"); return real(...x); }) as typeof real;
  for (const card of [a, b]) expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: card.front, back: card.back })).status).toBeGreaterThanOrEqual(500);
  broken = false;
  calls.length = 0;
  const settled = t.cards.settled.bind(t.cards);
  let failed = false;
  t.cards.settled = (async (id: string, op: string) => {
    if (id === a.id && !failed) { failed = true; throw new Error("EBUSY: cards.json"); }
    return settled(id, op);
  }) as typeof settled;
  expect((await t.app.request("/api/cards/due")).status).toBe(200);
  await vi.waitFor(() => expect(failed).toBe(true));
  await new Promise((r) => setTimeout(r, 100));
  expect(calls).toEqual(["cl1"]);
  expect((await t.app.request("/api/cards/due")).status).toBe(200);
  await vi.waitFor(async () => expect((await t.cards.all()).flatMap((c) => c.pending ?? [])).toEqual([]));
  expect([await total("cl1"), await total("cl2")]).toEqual([1, 1]);
});

test("a tab that saw a demo server cannot write to a real server started on the same port, and the other way round", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-api-"));
  const sessions = new SessionStore(dir);
  const hub = new SessionHub();
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: () => loadProfile(dir), updateProfile: (fn) => updateProfile(dir, fn),
    engineFor: () => new FakeEngine(() => ({ learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } })), hub, exporter: null,
  });
  const make = (demo: boolean) => createApp({ orch, dir, hub, staticDir: null, demo, status: async () => ({ claude: { ok: true, version: "x", error: null }, demo }) });
  let n = 0;
  const post = (app: ReturnType<typeof createApp>, expect: string | null) =>
    app.request("/api/subjects", { method: "POST", headers: { "content-type": "application/json", ...(expect === null ? {} : { "x-lh-demo": expect }) }, body: JSON.stringify({ name: `Toán ${++n}`, field: "Toán" }) });
  const real = make(false);
  // 412, không phải 409: 409 ở trang ôn thẻ nghĩa là "thẻ đã được chấm".
  const r = await post(real, "1");
  expect(r.status).toBe(412);
  expect((await r.json()).error).toMatch(/dữ liệu thật/);
  // Mọi phản hồi API mang chế độ của server.
  expect(r.headers.get("x-lh-mode")).toBe("real");
  expect((await make(true).request("/api/health")).headers.get("x-lh-mode")).toBe("demo");
  expect((await post(make(true), "0")).status).toBe(412);
  // Đúng chế độ, hoặc trang chưa biết chế độ (chưa đọc được trạng thái): ghi như thường.
  expect((await post(real, "0")).status).toBe(201);
  expect((await post(real, null)).status).toBe(201);
});

test("while a subject is being deleted nothing new can be filed under it", async () => {
  const t = await setup();
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json();
  await t.orch.graph.change(() => ({ graph: { version: 1, claims: [{ id: "c1", text: "Đạo hàm", kind: "concept", subjectId: sub.id, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }], edges: [] }, out: null }));
  const real = t.orch.subjects.remove.bind(t.orch.subjects);
  t.orch.subjects.remove = (async (id: string) => {
    // Đúng lúc môn sắp được gỡ (mệnh đề, thẻ có thể đã dọn xong), người học tạo một thẻ trong môn đó.
    await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic", claimId: null, subjectId: sub.id });
    return real(id);
  }) as typeof real;
  expect((await t.json("DELETE", `/api/subjects/${sub.id}`)).status).toBe(200);
  const cards = await (await t.json("GET", "/api/cards")).json();
  expect(cards).toHaveLength(1);
  expect(cards[0].subjectId).toBeNull();
  expect((await t.orch.graph.load()).claims[0].subjectId).toBeNull();
});

test("a review's result reaches the graph exactly as graded: a refused grade from another tab cannot change it, and a result left unwritten is finished on the next start", async () => {
  const t = await setup();
  await t.orch.graph.change((g) => ({ graph: { ...g, claims: [...g.claims, { id: "cl1", text: "Mệnh đề", kind: "concept", subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }] }, out: null }));
  const evidence = async () => (await t.orch.graph.load()).claims.find((c) => c.id === "cl1")!.evidence;
  const card = await (await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic", claimId: "cl1" })).json();
  // Tab A chấm Dễ; tab B (cùng trạng thái) chấm Quên và bị từ chối: đồ thị giữ kết quả của A.
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 4, reps: 0, front: card.front, back: card.back })).status).toBe(200);
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 1, reps: 0, front: card.front, back: card.back })).status).toBe(409);
  expect(await evidence()).toMatchObject({ correct: 1, total: 1 });
  expect((await evidence()).recent!.map(recentOk)).toEqual([true]);
  // Lần chấm sau: ghi đồ thị lỗi; người học tải lại trang (không gửi lại). Lần khởi động sau ghi nốt, đúng một lần.
  const real = t.orch.recordEvidence.bind(t.orch);
  t.orch.recordEvidence = (async () => { throw new Error("EBUSY: graph.json"); }) as typeof real;
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 1, reps: 1, front: card.front, back: card.back })).status).toBeGreaterThanOrEqual(500);
  t.orch.recordEvidence = real;
  expect((await evidence()).total).toBe(1);
  createApp({ orch: t.orch, dir: t.dir, hub: t.hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  await new Promise((r) => setTimeout(r, 200));
  expect(await evidence()).toMatchObject({ correct: 1, total: 2 });
  expect((await evidence()).recent!.map(recentOk)).toEqual([true, false]);
});

test("a card is not created for a claim that was deleted meanwhile, nor left in a subject deleted while it was being created", async () => {
  const t = await setup();
  const r = await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic", claimId: "da-xoa" });
  expect(r.status).toBe(400);
  expect((await r.json()).error).toContain("mệnh đề");
  // Môn bị xóa trọn (gỡ và dọn xong) đúng lúc thẻ đang được tạo: thẻ không trỏ tới môn đã mất.
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json();
  const realExists = t.orch.subjects.exists.bind(t.orch.subjects);
  t.orch.subjects.exists = (async (id: string) => {
    const ok = await realExists(id);
    await t.json("DELETE", `/api/subjects/${sub.id}`);
    return ok;
  }) as typeof realExists;
  const card = await (await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic", claimId: null, subjectId: sub.id })).json();
  t.orch.subjects.exists = realExists;
  expect((await (await t.json("GET", "/api/cards")).json()).find((c: { id: string }) => c.id === card.id).subjectId).toBeNull();
});

test("a subject whose library files could not be removed stays listed as being deleted, and is cleaned on the next try", async () => {
  const t = await setup();
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json();
  const realRm = t.orch.subjects.removeMaterials.bind(t.orch.subjects);
  let fail = true;
  t.orch.subjects.removeMaterials = (async (id: string) => { if (fail) { fail = false; throw Object.assign(new Error("EBUSY: materials"), { code: "EBUSY" }); } return realRm(id); }) as typeof realRm;
  expect((await t.json("DELETE", `/api/subjects/${sub.id}`)).status).toBe(500);
  expect((await t.orch.subjects.load()).deleting).toEqual([sub.id]);
  expect((await t.json("DELETE", `/api/subjects/${sub.id}`)).status).toBe(200);
  expect((await t.orch.subjects.load()).deleting).toEqual([]);
});

test("a subject delete left half done is finished when the server starts", async () => {
  const t = await setup();
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích", field: "Toán" })).json();
  await t.orch.graph.change(() => ({ graph: { version: 1, claims: [{ id: "c1", text: "Đạo hàm", kind: "concept", subjectId: sub.id, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }], edges: [] }, out: null }));
  // Server tắt ngay sau khi gỡ môn, trước khi dọn mệnh đề.
  await t.orch.subjects.remove(sub.id);
  createApp({ orch: t.orch, dir: t.dir, hub: t.hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  await new Promise((r) => setTimeout(r, 200));
  expect((await t.orch.graph.load()).claims[0].subjectId).toBeNull();
  expect((await t.orch.subjects.load()).deleting).toEqual([]);
});

test("GET /api/today → an empty plan when nothing is due", async () => {
  const t = await setup();
  expect(await (await t.app.request("/api/today")).json()).toEqual({ minutes: 0, items: [] });
});

test("R40-11: a claim deleted while its card is being created leaves no card pointing at it", async () => {
  const t = await setup();
  const claim = { id: "c-x", text: "Đạo hàm của hằng số bằng 0", kind: "fact" as const, subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" };
  await t.orch.graph.change((g) => ({ graph: { ...g, claims: [claim] }, out: null }));
  const realCreate = t.cards.create.bind(t.cards);
  t.cards.create = (async (...a: Parameters<typeof realCreate>) => {
    // Đồng bộ Obsidian xác nhận xóa mệnh đề sau lần kiểm đầu, trước khi thẻ được ghi.
    await t.orch.graph.change((g) => ({ graph: { ...g, claims: [] }, out: null }));
    return realCreate(...a);
  }) as typeof realCreate;
  const r = await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic", claimId: "c-x" });
  expect(r.status).toBe(409);
  expect(await t.cards.all()).toEqual([]);
});

test("R40b NEW-04: a card is checked against the graph inside its own write, so a graph read error leaves no card behind", async () => {
  const t = await setup();
  const claim = { id: "c-y", text: "Đạo hàm của x là 1", kind: "fact" as const, subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" };
  await t.orch.graph.change((g) => ({ graph: { ...g, claims: [claim] }, out: null }));
  const realLoad = t.orch.graph.load.bind(t.orch.graph);
  let n = 0;
  // Lần đọc đầu (kiểm mệnh đề) được, lần đọc trong lượt ghi thẻ lỗi.
  t.orch.graph.load = (async () => { if (++n === 2) throw new Error("EIO"); return realLoad(); }) as typeof realLoad;
  const r = await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic", claimId: "c-y" });
  expect(r.status).toBe(500);
  expect(await t.cards.all()).toEqual([]);
});

test("R40-30: a profile edit made from a stale copy is refused instead of overwriting another tab's save", async () => {
  const t = await setup();
  const first = await (await t.json("PUT", "/api/profile", { summary: "bản đầu", traits: [], teachingAdjustments: [] })).json();
  const a = await t.json("PUT", "/api/profile", { summary: "tab A", traits: [], teachingAdjustments: ["A"], base: first.updatedAt });
  expect(a.status).toBe(200);
  const b = await t.json("PUT", "/api/profile", { summary: "tab B", traits: [], teachingAdjustments: ["B"], base: first.updatedAt });
  expect(b.status).toBe(409);
  expect((await (await t.json("GET", "/api/profile")).json()).profile.summary).toBe("tab A");
});

test("R40-20: when the stream's session read fails, the event stream still unsubscribes its listeners", async () => {
  const t = await setup();
  const s = (await (await t.json("POST", "/api/sessions", goal)).json()) as Session;
  await t.orch.idle(s.id);
  let live = 0;
  const subscribe = t.hub.subscribe.bind(t.hub);
  t.hub.subscribe = (id, fn) => { live++; const off = subscribe(id, fn); return () => { live--; off(); }; };
  const realLoad = t.sessions.load.bind(t.sessions);
  let reads = 0;
  // Lần đọc đầu (kiểm buổi có tồn tại) được, lần đọc thứ hai trong luồng lỗi.
  t.sessions.load = async (id: string) => { if (++reads === 2) throw new Error("EIO"); return realLoad(id); };
  const ac = new AbortController();
  const r = await t.app.request(`/api/sessions/${s.id}/events`, { signal: ac.signal });
  await r.body?.cancel().catch(() => {});
  ac.abort();
  await new Promise((r) => setTimeout(r, 20));
  expect(live).toBe(0);
});

test("R40-21: /api/health says it is LearnHarness, whether it serves the app, and whether the desktop launcher started it", async () => {
  const t = await setup();
  expect(await (await t.app.request("/api/health")).json()).toEqual({ ok: true, app: "learnharness", ui: false, desktop: false });
});

test("R40b-02: saving a new vault path in Settings creates the folder; saving other settings later does not", async () => {
  const { mkdtemp: mk, readdir: rd, rm: rmd } = await import("node:fs/promises");
  const { tmpdir: td } = await import("node:os");
  const { join: j } = await import("node:path");
  const t = await setup();
  const vault = j(await mk(j(td(), "lh-set-")), "Vault mới");
  const s = await (await t.json("GET", "/api/settings")).json();
  expect((await t.json("PUT", "/api/settings", { ...s, vaultPath: vault })).status).toBe(200);
  expect(await rd(vault)).toEqual([]);
  await rmd(vault, { recursive: true });
  expect((await t.json("PUT", "/api/settings", { ...s, vaultPath: vault, reviewLectures: !s.reviewLectures })).status).toBe(200);
  await expect(rd(vault)).rejects.toThrow();
});

test("'Báo sai' stores a snapshot of the reported AI content and who wrote it; only AI content can be reported", async () => {
  const t = await setup();
  const at = "2026-12-10T08:05:00.000Z";
  await t.sessions.save(makeSession({
    events: [
      { id: "ex", at, type: "explanation", nodeId: "a", markdown: "Đạo hàm của $x^n$ là $n x^{n+1}$.", isRepair: false, stepSummary: "Quy tắc lũy thừa.", method: null, review: null },
      { id: "q", at, type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "c1", prompt: "Thủ đô của Úc?", options: ["Sydney", "Canberra"], correctIndex: 0, explanation: "Sydney." }) },
      { id: "me", at, type: "learner_message", text: "Em hỏi chút" },
    ] as Session["events"],
    usage: [
      { at: "2026-12-10T08:00:00.000Z", role: "planner", engine: "claude", model: "opus", effort: "high", durationMs: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      { at: "2026-12-10T08:04:00.000Z", role: "teacher", engine: "claude", model: "opus", effort: "high", durationMs: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      { at: "2026-12-10T08:04:30.000Z", role: "reviewer", engine: "claude", model: "sonnet", effort: "medium", durationMs: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    ],
  }));
  const r = await t.json("POST", "/api/sessions/s1/reports", { eventId: "ex", note: "  Số mũ phải là n-1  " });
  expect(r.status).toBe(201);
  expect(await r.json()).toMatchObject({
    sessionId: "s1", eventId: "ex", eventType: "explanation", note: "Số mũ phải là n-1",
    content: "Đạo hàm của $x^n$ là $n x^{n+1}$.\n\nTóm tắt: Quy tắc lũy thừa.",
    author: { role: "teacher", engine: "claude", model: "opus" },
  });
  expect((await (await t.json("POST", "/api/sessions/s1/reports", { eventId: "q", note: "" })).json()).content).toBe("Thủ đô của Úc?\n0. Sydney (đáp án)\n1. Canberra\nGiải thích: Sydney.");
  expect((await t.json("POST", "/api/sessions/s1/reports", { eventId: "me", note: "" })).status).toBe(400);
  expect((await t.json("POST", "/api/sessions/s1/reports", { eventId: "khong-co", note: "" })).status).toBe(400);
  expect((await t.json("POST", "/api/sessions/nope/reports", { eventId: "ex", note: "" })).status).toBe(404);
  expect((await t.json("POST", "/api/sessions/s1/reports", { eventId: "ex", note: "x".repeat(2001) })).status).toBe(400);
  expect((await (await t.json("GET", "/api/sessions/s1/reports")).json()).map((x: { eventId: string }) => x.eventId)).toEqual(["ex", "q"]);
  expect(await (await t.json("GET", "/api/sessions/other/reports")).json()).toEqual([]);
});

test("every response, API or static file, forbids being framed by another page (clickjacking)", async () => {
  const t = await setup();
  const web = await mkdtemp(join(tmpdir(), "lh-web-"));
  await writeFile(join(web, "index.html"), "<!doctype html><title>LH</title>");
  const app = createApp({ orch: t.orch, dir: t.dir, hub: t.hub, cards: t.cards, staticDir: web, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  for (const path of ["/api/health", "/", "/index.html", "/#/graph"]) {
    const r = await app.request(path);
    expect(r.headers.get("content-security-policy"), path).toBe("frame-ancestors 'none'");
  }
  // Request bị chặn (host lạ) cũng mang header.
  const blocked = await app.request("http://evil.example/api/health");
  expect(blocked.status).toBe(403);
  expect(blocked.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
});
