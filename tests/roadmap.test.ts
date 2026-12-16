import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { loadSettings } from "../server/store/settings";
import { roadmapStatus } from "../shared/roadmap";

const items = [
  { id: "r1", title: "Giới hạn", goal: "Hiểu giới hạn của hàm số", why: "nền", dependsOn: [] },
  { id: "r2", title: "Đạo hàm", goal: "Hiểu đạo hàm là độ dốc tức thời", why: "lõi", dependsOn: ["r1"] },
  { id: "r3", title: "Tích phân", goal: "Hiểu tích phân là diện tích", why: "tiếp", dependsOn: ["r2"] },
];

async function setup(curriculum: (r: EngineRequest) => unknown) {
  const dir = await mkdtemp(join(tmpdir(), "lh-road-"));
  const engine = new FakeEngine((req) => {
    if (req.role === "curriculum") return curriculum(req);
    if (req.role === "prober") return { learnerModel: "m", action: { kind: "done", summary: "s", assessment: null } };
    return { learnerModel: "m", message: "m", bigPicture: "bp", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes: [{ id: "a", title: "A", summary: "a", dependsOn: [] }, { id: "b", title: "B", summary: "b", dependsOn: ["a"] }] };
  });
  const sessions = new SessionStore(dir);
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => engine, hub, exporter: null });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  const json = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { engine, sessions, orch, json };
}

test("roadmapStatus: done when its session finished, active while learning, ready when all prerequisites are done, else locked", () => {
  const rm = { goal: "g", message: "", updatedAt: "t", items: items.map((x, i) => ({ ...x, sessionId: i === 0 ? "s1" : i === 1 ? "s2" : null })) };
  expect(roadmapStatus(rm, new Map([["s1", "done"], ["s2", "teach"]]))).toEqual({ r1: "done", r2: "active", r3: "locked" });
  expect(roadmapStatus(rm, new Map([["s1", "done"], ["s2", "done"]]))).toEqual({ r1: "done", r2: "done", r3: "ready" });
});

test("subject roadmap: generate from a long-term goal, revise with feedback, start an item as a session that knows its place", async () => {
  const t = await setup((r) => ({ message: r.prompt.includes("Bớt") ? "đã rút gọn" : "Lộ trình 3 buổi", items }));
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích 1", field: "Toán" })).json();
  expect((await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: " " })).status).toBe(400);
  let r = await (await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua Giải tích 1" })).json();
  expect(r.roadmap).toMatchObject({ goal: "Thi qua Giải tích 1", message: "Lộ trình 3 buổi" });
  expect(r.roadmap.items.map((x: { id: string; sessionId: null }) => [x.id, x.sessionId])).toEqual([["r1", null], ["r2", null], ["r3", null]]);
  expect(t.engine.calls[0].prompt).toContain("Thi qua Giải tích 1");
  r = await (await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua Giải tích 1", feedback: "Bớt phần tích phân" })).json();
  expect(r.roadmap.message).toBe("đã rút gọn");
  expect(t.engine.calls.at(-1)!.prompt).toContain("# Lộ trình trước");
  const s = await (await t.json("POST", `/api/subjects/${sub.id}/roadmap/r2/start`)).json();
  expect(s).toMatchObject({ goal: "Hiểu đạo hàm là độ dốc tức thời", roadmapItemId: "r2" });
  await t.orch.idle(s.id);
  const plan = t.engine.calls.find((c) => c.role === "planner" && c.meta.sessionId === s.id)!;
  expect(plan.prompt).toContain("# Vị trí trong lộ trình dài hạn");
  expect(plan.prompt).toContain("Tích phân");
  const again = await (await t.json("POST", `/api/subjects/${sub.id}/roadmap/r2/start`)).json();
  expect(again.id).toBe(s.id);
  const after = await (await t.json("GET", "/api/subjects")).json();
  expect(after.subjects[0].roadmap.items[1].sessionId).toBe(s.id);
});

test("an invalid roadmap (cycle) is rejected and retried, never saved", async () => {
  const bad = { message: "x", items: [{ ...items[0], dependsOn: ["r2"] }, items[1]] };
  const t = await setup(() => bad);
  const sub = await (await t.json("POST", "/api/subjects", { name: "M", field: "" })).json();
  expect((await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "g" })).status).toBe(502);
  expect((await (await t.json("GET", "/api/subjects")).json()).subjects[0].roadmap).toBeNull();
});

test("revising a roadmap keeps a session started on an item while the AI was planning", async () => {
  let started: (() => Promise<unknown>) | null = null;
  const t = await setup(async () => {
    if (started) await started();
    return { message: "m", items };
  });
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích 1", field: "Toán" })).json();
  await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua Giải tích 1" });
  let sessionId = "";
  started = async () => {
    started = null;
    sessionId = (await (await t.json("POST", `/api/subjects/${sub.id}/roadmap/r1/start`)).json()).id;
  };
  const r = await (await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua Giải tích 1", feedback: "sửa" })).json();
  expect(sessionId).not.toBe("");
  expect(r.roadmap.items.find((x: { id: string }) => x.id === "r1").sessionId).toBe(sessionId);
});

test("R40-10: two tabs starting the same roadmap item at once get one session", async () => {
  const t = await setup(() => ({ message: "Lộ trình", items }));
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích 1", field: "Toán" })).json();
  await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua" });
  const [a, b] = await Promise.all([1, 2].map(async () => (await t.json("POST", `/api/subjects/${sub.id}/roadmap/r1/start`)).json()));
  expect(a.id).toBe(b.id);
  expect((await t.sessions.all()).length).toBe(1);
});

test("R40-33: a new roadmap that reuses an id for a different item does not inherit the old item's progress", async () => {
  let next = items;
  const t = await setup(() => ({ message: "m", items: next }));
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích 1", field: "Toán" })).json();
  await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua" });
  const s1 = (await (await t.json("POST", `/api/subjects/${sub.id}/roadmap/r1/start`)).json()).id;
  next = [
    { id: "r1", title: "Tích phân", goal: "Hiểu tích phân là diện tích", why: "lõi", dependsOn: [] },
    { id: "r2", title: "Tích phân từng phần", goal: "Dùng tích phân từng phần", why: "tiếp", dependsOn: ["r1"] },
  ];
  const r = await (await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua", feedback: "đổi hẳn" })).json();
  expect(r.roadmap.items.map((x: { sessionId: string | null }) => x.sessionId)).toEqual([null, null]);
  // Lập lại mà còn đúng mục cũ (cùng tên) thì giữ.
  next = items;
  await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua", feedback: "như cũ" });
  const again = await (await t.json("POST", `/api/subjects/${sub.id}/roadmap/r1/start`)).json();
  expect(again.id).not.toBe(s1);
});

test("R40-34: a roadmap session moved to another subject no longer counts for the old roadmap nor reads a position from the new one", async () => {
  const t = await setup(() => ({ message: "m", items }));
  const a = await (await t.json("POST", "/api/subjects", { name: "Giải tích 1", field: "Toán" })).json();
  const b = await (await t.json("POST", "/api/subjects", { name: "Giải tích 2", field: "Toán" })).json();
  await t.json("POST", `/api/subjects/${a.id}/roadmap`, { goal: "Thi qua 1" });
  await t.json("POST", `/api/subjects/${b.id}/roadmap`, { goal: "Thi qua 2" });
  const s = (await (await t.json("POST", `/api/subjects/${a.id}/roadmap/r1/start`)).json());
  await t.orch.idle(s.id);
  expect((await t.json("PUT", `/api/sessions/${s.id}/subject`, { subjectId: b.id })).status).toBe(200);
  const subs = (await t.orch.subjects.load()).subjects;
  expect(subs.find((x) => x.id === a.id)!.roadmap!.items.find((x) => x.id === "r1")!.sessionId).toBeNull();
  const { ContextBuilder } = await import("../server/context-builder");
  const cb = new ContextBuilder({ dir: "", graph: t.orch.graph, subjects: t.orch.subjects } as never);
  expect(await cb.roadmapFor((await t.sessions.load(s.id))!, [])).toBeNull();
});

test("R40b-33: a roadmap re-planned while an item's session is being created does not get that session on a different item with the same id", async () => {
  let next = items;
  let replan: (() => Promise<unknown>) | null = null;
  const t = await setup(() => ({ message: "m", items: next }));
  const sub = await (await t.json("POST", "/api/subjects", { name: "Giải tích 1", field: "Toán" })).json();
  await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua" });
  const realCreate = t.orch.createLearnSession.bind(t.orch);
  t.orch.createLearnSession = (async (...a: Parameters<typeof realCreate>) => {
    const s = await realCreate(...a);
    await replan?.();
    return s;
  }) as typeof realCreate;
  next = [{ id: "r1", title: "Tích phân", goal: "Hiểu tích phân", why: "x", dependsOn: [] }, { id: "r2", title: "Chuỗi", goal: "Hiểu chuỗi", why: "y", dependsOn: ["r1"] }];
  replan = async () => { replan = null; await t.json("POST", `/api/subjects/${sub.id}/roadmap`, { goal: "Thi qua", feedback: "đổi" }); };
  await t.json("POST", `/api/subjects/${sub.id}/roadmap/r1/start`);
  const rm = (await t.orch.subjects.load()).subjects.find((x) => x.id === sub.id)!.roadmap!;
  expect(rm.items.find((x) => x.id === "r1")!.sessionId).toBeNull();
});

test("R40b-34: a session moved to another subject while the old subject's roadmap is being re-planned is not linked back", async () => {
  let moving: (() => Promise<unknown>) | null = null;
  const t = await setup(async () => { await moving?.(); return { message: "m", items }; });
  const a = await (await t.json("POST", "/api/subjects", { name: "Giải tích 1", field: "Toán" })).json();
  const b = await (await t.json("POST", "/api/subjects", { name: "Giải tích 2", field: "Toán" })).json();
  await t.json("POST", `/api/subjects/${a.id}/roadmap`, { goal: "Thi qua" });
  const s = await (await t.json("POST", `/api/subjects/${a.id}/roadmap/r1/start`)).json();
  await t.orch.idle(s.id);
  moving = async () => { moving = null; await t.json("PUT", `/api/sessions/${s.id}/subject`, { subjectId: b.id }); };
  await t.json("POST", `/api/subjects/${a.id}/roadmap`, { goal: "Thi qua", feedback: "giữ nguyên" });
  const rm = (await t.orch.subjects.load()).subjects.find((x) => x.id === a.id)!.roadmap!;
  expect(rm.items.find((x) => x.id === "r1")!.sessionId).toBeNull();
});
