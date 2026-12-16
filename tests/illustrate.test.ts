import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { NO_WEBRTC, sanitizeSvg, wrapInteractive } from "../server/sanitize-svg";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { loadSettings } from "../server/store/settings";
import { makeSession } from "./helpers";

test("sanitizeSvg keeps drawing elements and drops scripts, handlers, foreignObject, external links and javascript: urls", () => {
  const dirty = `<?xml version="1.0"?><!-- c --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="alert(1)">
    <script>alert(1)</script><style>*{}</style>
    <defs><marker id="m" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#d2a85b"/></marker></defs>
    <path d="M10 90 Q 50 10 90 90" stroke="#bfc4cd" fill="none" marker-end="url(#m)" onclick="x()"/>
    <a href="https://evil.example"><text x="5" y="20" font-size="8">Độ dốc &amp; giới hạn</text></a>
    <foreignObject><div>hi</div></foreignObject>
    <use href="#m"/><use href="https://evil.example/x.svg#a"/>
    <rect width="10" height="10" fill="url(javascript:alert(1))" style="fill:red"/>
  </svg>`;
  const s = sanitizeSvg(dirty)!;
  expect(s.startsWith("<svg")).toBe(true);
  for (const bad of ["script", "onload", "onclick", "<style", "foreignObject", "evil.example", "javascript", "<a", "style=", "<!--", "<?xml"]) expect(s).not.toContain(bad);
  for (const ok of ['viewBox="0 0 100 100"', "<marker", 'marker-end="url(#m)"', "<text", "Độ dốc &amp; giới hạn", '<use href="#m"']) expect(s).toContain(ok);
  expect(sanitizeSvg("<div>not svg</div>")).toBeNull();
});

test("wrapInteractive adds a CSP that blocks all network access", () => {
  const html = wrapInteractive("<input type=range><script>1</script>");
  expect(html).toContain("Content-Security-Policy");
  expect(html).toContain("default-src 'none'");
  expect(html).not.toContain("connect-src *");
  // WebRTC bị gỡ trước khi script của demo chạy.
  expect(html.indexOf(NO_WEBRTC)).toBeGreaterThan(-1);
  expect(html.indexOf(NO_WEBRTC)).toBeLessThan(html.indexOf("<script>1</script>"));
});

async function setup(out: unknown) {
  const dir = await mkdtemp(join(tmpdir(), "lh-ill-"));
  const engine = new FakeEngine((req: EngineRequest) => (req.role === "illustrator" ? out : {}));
  const sessions = new SessionStore(dir);
  await sessions.save(makeSession({ id: "s1", events: [
    { id: "ex1", at: "t", type: "explanation", nodeId: "a", markdown: "Cát tuyến tiến về tiếp tuyến khi h → 0.", isRepair: false, stepSummary: "s", method: null },
  ] }));
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => engine, hub, exporter: null });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  const json = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { engine, sessions, json, orch, hub };
}

test("while a figure is being drawn the hub lists the paragraph it is for, and clears it when done or failed", async () => {
  const t = await setup({ kind: "svg", title: "t", caption: "c", content: '<svg viewBox="0 0 10 10"><line x1="0" y1="0" x2="10" y2="10" stroke="white"/></svg>' });
  const seen: string[][] = [];
  t.hub.subscribeDrawing("s1", (ids) => seen.push(ids));
  await t.orch.illustrate("s1", "ex1");
  expect(seen).toEqual([["ex1"], []]);
  const bad = await setup({ kind: "svg", title: "t", caption: "c", content: "<div>không phải svg</div>" });
  await expect(bad.orch.illustrate("s1", "ex1")).rejects.toThrow();
  expect(bad.hub.drawingOf("s1")).toEqual([]);
});

test("illustrate an explanation: sanitized SVG is stored as an illustration event tied to it, with usage", async () => {
  const t = await setup({ kind: "svg", title: "Cát tuyến", caption: "Khi h nhỏ dần", content: '<svg viewBox="0 0 10 10"><script>x</script><line x1="0" y1="0" x2="10" y2="10" stroke="white"/></svg>' });
  const r = await t.json("POST", "/api/sessions/s1/illustrate", { eventId: "ex1" });
  expect(r.status).toBe(201);
  const s = await r.json();
  const ill = s.events.at(-1);
  expect(ill).toMatchObject({ type: "illustration", forEventId: "ex1", kind: "svg", title: "Cát tuyến" });
  expect(ill.content).toContain("<line");
  expect(ill.content).not.toContain("script");
  expect(s.usage.at(-1).role).toBe("illustrator");
  expect(t.engine.calls[0].prompt).toContain("Cát tuyến tiến về tiếp tuyến");
  expect((await t.json("POST", "/api/sessions/s1/illustrate", { eventId: "nope" })).status).toBe(404);
});

test("an interactive demo is stored wrapped with the CSP; an SVG answer that is not SVG is retried then rejected", async () => {
  const t = await setup({ kind: "interactive", title: "Thử h", caption: "Kéo thanh trượt", content: "<input type=range id=h><canvas></canvas><script>/* vẽ */</script>" });
  const s = await (await t.json("POST", "/api/sessions/s1/illustrate", { eventId: "ex1" })).json();
  expect(s.events.at(-1).content).toContain("default-src 'none'");
  const bad = await setup({ kind: "svg", title: "x", caption: "y", content: "<div>không phải svg</div>" });
  expect((await bad.json("POST", "/api/sessions/s1/illustrate", { eventId: "ex1" })).status).toBe(502);
});

test("while an illustration is being drawn the learner can still act on the session, and the illustration is saved on top", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const t = await setup(gate.then(() => ({ kind: "svg", title: "T", caption: "c", content: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>' })));
  const drawing = t.json("POST", "/api/sessions/s1/illustrate", { eventId: "ex1" });
  await new Promise((r) => setTimeout(r, 20));
  const r = await t.json("POST", "/api/sessions/s1/input", { type: "reflection", text: "ý mới" });
  expect(r.status).toBe(202);
  release();
  expect((await drawing).status).toBe(201);
  const s = (await t.sessions.load("s1"))!;
  expect(s.events.map((e) => e.type)).toEqual(["explanation", "reflection", "illustration"]);
});

test("an illustration finishing while another request holds the session lock waits its turn instead of failing", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const t = await setup(gate.then(() => ({ kind: "svg", title: "T", caption: "c", content: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>' })));
  const drawing = t.json("POST", "/api/sessions/s1/illustrate", { eventId: "ex1" });
  await new Promise((r) => setTimeout(r, 20));
  // Giả lập một thao tác khác đang giữ khóa đúng lúc AI vẽ xong.
  const locked = (t.orch as unknown as { locked: Set<string> }).locked;
  locked.add("s1");
  release();
  setTimeout(() => locked.delete("s1"), 120);
  expect((await drawing).status).toBe(201);
  expect((await t.sessions.load("s1"))!.events.at(-1)!.type).toBe("illustration");
});

test("a learner's own request and chosen kind reach the illustrator; a drawing of the wrong kind is sent back", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-ill-"));
  const prompts: string[] = [];
  const outs = [
    { kind: "svg", title: "t", caption: "c", content: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="2"/></svg>' },
    { kind: "interactive", title: "SGD", caption: "Kéo learning rate", content: "<input type=range><script>1</script>" },
  ];
  const engine = new FakeEngine((req: EngineRequest) => { prompts.push(req.prompt); return outs.shift(); });
  const sessions = new SessionStore(dir);
  await sessions.save(makeSession({ id: "s1", phase: "done", events: [
    { id: "ex1", at: "t", type: "explanation", nodeId: "a", markdown: "SGD đi theo gradient ngẫu nhiên.", isRepair: false, stepSummary: "s", method: null },
  ] }));
  const orch = new Orchestrator({ dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => engine, hub: new SessionHub(), exporter: null });
  const app = createApp({ orch, dir, hub: new SessionHub(), staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  const r = await app.request("/api/sessions/s1/illustrate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ eventId: "ex1", request: { kind: "demo", idea: "Demo SGD chỉnh được điểm xuất phát" } }) });
  expect(r.status).toBe(201);
  expect(prompts[0]).toContain("Người học yêu cầu");
  expect(prompts[0]).toContain("Demo SGD chỉnh được điểm xuất phát");
  // Lần đầu vẽ SVG trong khi cần demo: bị trả về và vẽ lại.
  expect(prompts).toHaveLength(2);
  const s = (await sessions.load("s1"))!;
  expect(s.events.find((e) => e.type === "illustration")).toMatchObject({ kind: "interactive", forEventId: "ex1" });
});

test("R40-39: the demo engine draws an interactive demo when one is asked for", async () => {
  const { demoResponder } = await import("../server/engines/demo");
  const req = (prompt: string) => ({ role: "illustrator", expect: "illustrate", prompt, system: "", meta: { sessionId: "s" } }) as never;
  expect((demoResponder(req("Loại minh họa cần vẽ: demo tương tác (`interactive`).")) as { kind: string }).kind).toBe("interactive");
  expect((demoResponder(req("Loại minh họa cần vẽ: sơ đồ tĩnh (`svg`).")) as { kind: string }).kind).toBe("svg");
});
