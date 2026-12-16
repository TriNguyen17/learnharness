import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { loadSettings } from "../server/store/settings";

async function app(remote: string, onShutdown = () => {}) {
  const dir = await mkdtemp(join(tmpdir(), "lh-app-"));
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions: new SessionStore(dir), loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => new FakeEngine(() => ({})), hub, exporter: null });
  return createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }), remoteAddress: () => remote, onShutdown });
}

test("GET /api/health → 200 {ok:true}; POST /api/shutdown from a non-loopback address → 403", async () => {
  let stopped = 0;
  const local = await app("127.0.0.1", () => stopped++);
  expect(await (await local.request("http://localhost:4321/api/health")).json()).toMatchObject({ ok: true, app: "learnharness" });
  expect((await local.request("http://localhost:4321/api/shutdown", { method: "POST" })).status).toBe(202);
  await new Promise((r) => setTimeout(r, 20));
  expect(stopped).toBe(1);
  const remote = await app("192.168.1.9", () => stopped++);
  expect((await remote.request("http://localhost:4321/api/shutdown", { method: "POST" })).status).toBe(403);
  expect(stopped).toBe(1);
});

test("requests from other websites are refused: foreign Origin on POST → 403, foreign Host (DNS rebinding) → 403", async () => {
  const a = await app("127.0.0.1");
  const body = JSON.stringify({ goal: "x", context: "", goalType: "deep" });
  const post = (origin: string | null, host = "http://localhost:4321") =>
    a.request(`${host}/api/sessions`, { method: "POST", body, headers: { "content-type": "application/json", ...(origin ? { origin } : {}) } });
  expect((await post("https://evil.example")).status).toBe(403);
  expect((await post("http://localhost:5173")).status).not.toBe(403);
  expect((await post(null)).status).not.toBe(403);
  expect((await a.request("http://evil.example:4321/api/health")).status).toBe(403);
  expect((await a.request("http://127.0.0.1:4321/api/health")).status).toBe(200);
});

test("CSRF: another local web server (other port) and cross-site fetches cannot write; the app's own origin can", async () => {
  const a = await app("127.0.0.1");
  const body = JSON.stringify({ goal: "x", context: "", goalType: "deep" });
  const post = (headers: Record<string, string>) =>
    a.request("http://127.0.0.1:4321/api/sessions", { method: "POST", body, headers: { "content-type": "application/json", ...headers } });
  expect((await post({ origin: "http://localhost:3000" })).status).toBe(403);
  expect((await post({ origin: "http://127.0.0.1:8080" })).status).toBe(403);
  expect((await post({ "sec-fetch-site": "same-site" })).status).toBe(403);
  expect((await post({ "sec-fetch-site": "cross-site" })).status).toBe(403);
  expect((await post({ origin: "http://127.0.0.1:4321", "sec-fetch-site": "same-origin" })).status).not.toBe(403);
  expect((await post({ "sec-fetch-site": "none" })).status).not.toBe(403);
  expect((await a.request("http://127.0.0.1:4321/api/health", { headers: { origin: "http://localhost:3000" } })).status).toBe(200);
});
