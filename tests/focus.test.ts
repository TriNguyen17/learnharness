import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { DEFAULT_SETTINGS, loadSettings } from "../server/store/settings";
import { makeSession } from "./helpers";

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "lh-focus-"));
  const sessions = new SessionStore(dir);
  await sessions.save(makeSession({ id: "s1", phase: "teach" }));
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => new FakeEngine(() => ({})), hub, exporter: null });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  const json = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { sessions, json };
}

test("focus settings default to 25/5 minutes, on", () => {
  expect(DEFAULT_SETTINGS.focus).toEqual({ enabled: true, workMinutes: 25, breakMinutes: 5 });
});

test("focus log: record minutes with an intention, list recent entries; bad minutes → 400", async () => {
  const t = await setup();
  expect((await t.json("POST", "/api/focus", { sessionId: "s1", minutes: 25, intention: "Hiểu quy tắc chuỗi" })).status).toBe(201);
  await t.json("POST", "/api/focus", { sessionId: null, minutes: 10, intention: "" });
  expect((await t.json("POST", "/api/focus", { sessionId: "s1", minutes: 0, intention: "" })).status).toBe(400);
  expect((await t.json("POST", "/api/focus", { sessionId: "s1", minutes: 500, intention: "" })).status).toBe(400);
  const list = await (await t.json("GET", "/api/focus")).json();
  expect(list.map((x: { minutes: number }) => x.minutes)).toEqual([25, 10]);
  expect(list[0]).toMatchObject({ sessionId: "s1", intention: "Hiểu quy tắc chuỗi" });
});

test("a reflection written after a break is saved in the session without calling the AI", async () => {
  const t = await setup();
  const r = await t.json("POST", "/api/sessions/s1/input", { type: "reflection", text: "Cát tuyến xoay thành tiếp tuyến khi h → 0" });
  expect(r.status).toBe(202);
  const s = (await t.sessions.load("s1"))!;
  expect(s.events.at(-1)).toMatchObject({ type: "reflection", text: "Cát tuyến xoay thành tiếp tuyến khi h → 0" });
  expect(s.turn.status).toBe("idle");
  expect((await t.json("POST", "/api/sessions/s1/input", { type: "reflection", text: "  " })).status).toBe(400);
});
