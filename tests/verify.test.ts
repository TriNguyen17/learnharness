import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { checkLinks, isPrivateAddress } from "../server/researcher";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from "../server/store/settings";
import { choiceQ } from "./helpers";

let base = "";
const srv = createServer((req, res) => {
  if (req.url === "/ok") { res.writeHead(200); res.end("ok"); return; }
  if (req.url === "/moved") { res.writeHead(301, { location: "/ok" }); res.end(); return; }
  if (req.url === "/blocked") { res.writeHead(403); res.end(); return; }
  res.writeHead(404); res.end();
});
beforeAll(async () => { await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`; });
afterAll(() => srv.close());

test("checkLinks follows redirects: 2xx ok, 404 dead, 403/unreachable unknown", async () => {
  const r = await checkLinks([`${base}/ok`, `${base}/moved`, `${base}/gone`, `${base}/blocked`, "http://127.0.0.1:1/x"], 3000, { allowPrivate: true });
  expect(r).toEqual(["ok", "ok", "dead", "unknown", "unknown"]);
});

test("checkLinks never calls this machine or the local network (each redirect hop goes through the same check)", async () => {
  let hits = 0;
  const local = createServer((_, res) => { hits++; res.writeHead(200); res.end("ok"); });
  await new Promise<void>((r) => local.listen(0, "127.0.0.1", r));
  const port = (local.address() as AddressInfo).port;
  const r = await checkLinks([`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, `http://[::1]:${port}/`, "http://192.168.1.1/", "file:///etc/passwd"], 3000);
  local.close();
  expect(r).toEqual(["unknown", "unknown", "unknown", "unknown", "unknown"]);
  expect(hits).toBe(0);
  for (const ip of ["10.1.2.3", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::ffff:127.0.0.1", "fd00::1", "fe80::1"]) expect(isPrivateAddress(ip)).toBe(true);
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
});

const nodes = [{ id: "a", title: "A", summary: "a", dependsOn: [] }, { id: "b", title: "B", summary: "b", dependsOn: ["a"] }];
async function setup(review: (req: EngineRequest) => unknown, on = true) {
  const dir = await mkdtemp(join(tmpdir(), "lh-ver-"));
  await saveSettings(dir, { ...DEFAULT_SETTINGS, reviewLectures: on });
  const engine = new FakeEngine((req) => {
    if (req.role === "reviewer") return review(req);
    if (req.role === "researcher") return { sources: [
      { title: "Sách gốc", url: `${base}/ok`, type: "book", why: "nguồn gốc", level: "beginner", priority: 1 },
      { title: "Link chết", url: `${base}/gone`, type: "article", why: "x", level: "beginner", priority: 2 },
      { title: "Bị chặn", url: `${base}/blocked`, type: "video", why: "y", level: "beginner", priority: 3 },
    ] };
    if (req.role === "prober") return { learnerModel: "m", action: { kind: "done", summary: "s", assessment: null } };
    if (req.role === "planner") return { learnerModel: "m", message: "m", bigPicture: "bp", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes };
    if (req.expect === "predict") return { learnerModel: "m", questionUpdates: [], action: { kind: "predict", nodeId: "a", question: choiceQ() } };
    return { learnerModel: "m", questionUpdates: [], action: { kind: "explain", nodeId: "a", markdown: "Đạo hàm của $x^2$ là $x$.", isRepair: false, stepSummary: "s", method: null, check: choiceQ({ id: "k1" }) } };
  });
  const sessions = new SessionStore(dir);
  const hub = new SessionHub();
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, saveProfile: async () => {}, engineFor: () => engine, hub, exporter: null,
    checkLinks: (urls) => checkLinks(urls, 3000, { allowPrivate: true }),
  });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  return { dir, engine, sessions, orch, app };
}

async function toExplanation(t: Awaited<ReturnType<typeof setup>>) {
  let s = await t.orch.createLearnSession({ goal: "Đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  await t.orch.submit(s.id, { type: "plan_accept" });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  const q = s.pending!.questions[0];
  await t.orch.submit(s.id, { type: "answers", answers: [{ questionId: q.id, choiceIndex: 0, dontKnow: false, text: null, confidence: 50, thinking: "", readingNotes: null, myQuestions: [] }] });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  return { s, ex: s.events.findLast((e) => e.type === "explanation")! };
}

test("a lecture with an error is corrected by the reviewer before the learner sees it; usage is recorded", async () => {
  const t = await setup(() => ({ ok: false, issues: [{ quote: "là $x$", problem: "Đạo hàm của $x^2$ là $2x$." }], corrected: "Đạo hàm của $x^2$ là $2x$." }));
  const { s, ex } = await toExplanation(t);
  expect(ex).toMatchObject({ markdown: "Đạo hàm của $x^2$ là $2x$.", review: { status: "fixed", issues: [{ quote: "là $x$" }] } });
  expect(s.usage.some((u) => u.role === "reviewer")).toBe(true);
  const rv = t.engine.calls.find((c) => c.role === "reviewer")!;
  expect(rv.prompt).toContain("Đạo hàm của $x^2$ là $x$.");
});

test("reviewer failure keeps the original lecture marked as unchecked; turning reviews off skips the reviewer", async () => {
  const t = await setup(() => { throw new Error("hết hạn mức"); });
  const { ex } = await toExplanation(t);
  expect(ex).toMatchObject({ markdown: "Đạo hàm của $x^2$ là $x$.", review: { status: "failed" } });
  const off = await setup(() => ({ ok: true, issues: [], corrected: null }), false);
  const r = await toExplanation(off);
  expect(r.ex).toMatchObject({ review: null });
  expect(off.engine.calls.some((c) => c.role === "reviewer")).toBe(false);
});

test("POST /api/sessions/:id/research stores checked sources on the session, and later prompts list working ones", async () => {
  const t = await setup(() => ({ ok: true, issues: [], corrected: null }));
  const { s } = await toExplanation(t);
  const r = await t.app.request(`/api/sessions/${s.id}/research`, { method: "POST" });
  expect(r.status).toBe(200);
  const after = await r.json();
  expect(after.sources.map((x: { title: string; link: string }) => [x.title, x.link])).toEqual([["Sách gốc", "ok"], ["Link chết", "dead"], ["Bị chặn", "unknown"]]);
  const req = t.engine.calls.find((c) => c.role === "researcher")!;
  expect(req.tools).toEqual(["WebSearch", "WebFetch"]);
  expect(req.prompt).toContain("Đạo hàm");
});
