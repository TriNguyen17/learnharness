import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { checkLinks, isPrivateAddress, research } from "../server/researcher";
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
  const r = await checkLinks([`${base}/ok`, `${base}/moved`, `${base}/gone`, `${base}/blocked`, "http://127.0.0.1:1/x"], 3000, { allow: () => true });
  expect(r).toEqual(["ok", "ok", "dead", "unknown", "unknown"]);
});

/** Server cục bộ đếm số request; `to` (nếu có) là chỗ nó redirect tới. */
async function counter(to?: (port: number) => string) {
  const s = { hits: 0, port: 0, close: () => {} };
  const srv = createServer((req, res) => {
    s.hits++;
    if (to && req.url === "/start") res.writeHead(302, { location: to(s.port) });
    else res.writeHead(200);
    res.end();
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  s.port = (srv.address() as AddressInfo).port;
  s.close = () => srv.close();
  return s;
}

test("checkLinks never calls this machine or the local network, however the address is written", async () => {
  const local = await counter();
  const p = local.port;
  const r = await checkLinks([
    `http://127.0.0.1:${p}/`, `http://localhost:${p}/`, `http://[::1]:${p}/`, `http://[::ffff:127.0.0.1]:${p}/`, `http://[::ffff:7f00:1]:${p}/`,
    `http://0x7f000001:${p}/`, `http://2130706433:${p}/`, `http://127.1:${p}/`, "http://192.168.1.1/", "file:///etc/passwd",
  ], 3000);
  local.close();
  expect(r.every((x) => x === "unknown")).toBe(true);
  expect(local.hits).toBe(0);
});

test("checkLinks checks every redirect hop again: a redirect to this machine is not followed", async () => {
  // Chỉ cho đúng 127.0.0.1 (đóng vai trang công khai); trang đó redirect sang cùng máy viết kiểu IPv6.
  const seen: string[] = [];
  const allow = (a: string) => { seen.push(a); return a === "127.0.0.1"; };
  const site = await counter((port) => `http://[::ffff:127.0.0.1]:${port}/after`);
  const r = await checkLinks([`http://127.0.0.1:${site.port}/start`], 3000, { allow });
  site.close();
  expect(r).toEqual(["unknown"]);
  expect(site.hits).toBe(1);
  expect(seen).toEqual(["127.0.0.1", "::ffff:7f00:1"]);
});

test("checkLinks checks host names when connecting, and stops when the request is cancelled", async () => {
  const local = await counter();
  // localhost được phân giải lúc mở kết nối rồi mới bị chặn: không có request nào tới server.
  const seen: string[] = [];
  expect(await checkLinks([`http://localhost:${local.port}/`], 3000, { allow: (a) => { seen.push(a); return false; } })).toEqual(["unknown"]);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((a) => a === "127.0.0.1" || a === "::1")).toBe(true);
  expect(local.hits).toBe(0);
  // Hủy: không chờ hết 10 giây của link treo.
  const hang = createServer(() => {});
  await new Promise<void>((r) => hang.listen(0, "127.0.0.1", r));
  const ac = new AbortController();
  const t0 = Date.now();
  const pending = checkLinks([`http://127.0.0.1:${(hang.address() as AddressInfo).port}/`], 10_000, { allow: () => true, signal: ac.signal });
  setTimeout(() => ac.abort(), 50);
  expect(await pending).toEqual(["unknown"]);
  expect(Date.now() - t0).toBeLessThan(2000);
  hang.closeAllConnections();
  hang.close();
  local.close();
});

test("isPrivateAddress: only public unicast passes; IPv4 written inside IPv6 in any form is blocked", () => {
  for (const ip of [
    "10.1.2.3", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "127.0.0.1", "192.168.1.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:c0a8:101", "::7f00:1", "::ffff:0:7f00:1", "64:ff9b::7f00:1",
    "fd00::1", "fe80::1", "fe80::1%eth0", "fec0::1", "ff02::1", "100::1", "2002:7f00:1::", "2001:db8::1", "[::1]", "không-phải-ip", "",
    "198.18.0.1", "198.19.255.254", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "3fff::1", "3fff:fff:ffff::1",
  ]) expect(isPrivateAddress(ip), ip).toBe(true);
  for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "198.17.0.1", "198.20.0.1", "2606:4700::1111", "2a00:1450:4001::200e", "[2606:4700::1111]", "2001:4860:4860::8888", "3ffe::1", "3fff:1000::1"]) {
    expect(isPrivateAddress(ip), ip).toBe(false);
  }
});

test("research stops when cancelled while links are being checked, instead of returning unchecked sources", async () => {
  const ac = new AbortController();
  const engine = new FakeEngine(() => ({ sources: [1, 2, 3].map((i) => ({ title: `N${i}`, url: `https://example.com/${i}`, type: "article", why: "w", level: "beginner", priority: i })) }));
  const run = research({ goal: "g", context: "", steps: [], subject: null }, {
    settings: DEFAULT_SETTINGS, engineFor: () => engine, signal: ac.signal,
    checkLinks: async (urls) => { ac.abort(); return urls.map(() => "unknown" as const); },
  });
  await expect(run).rejects.toMatchObject({ name: "EngineError", message: "Đã dừng." });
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
    if (req.expect === "predict") return { learnerModel: "m", questionUpdates: [], action: { kind: "predict", nodeId: "a", question: choiceQ() }, check: null };
    return { learnerModel: "m", questionUpdates: [], action: { kind: "explain", nodeId: "a", markdown: "Đạo hàm của $x^2$ là $x$.", isRepair: false, stepSummary: "s", method: null }, check: choiceQ({ id: "k1" }) };
  });
  const sessions = new SessionStore(dir);
  const hub = new SessionHub();
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, saveProfile: async () => {}, engineFor: () => engine, hub, exporter: null,
    checkLinks: (urls, signal) => checkLinks(urls, 3000, { allow: () => true, signal }),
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
