import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { checkLinks, isPrivateAddress, research } from "../server/researcher";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator, type MaterialInput } from "../server/orchestrator";
import { SessionStore } from "../server/store/sessions";
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from "../server/store/settings";
import { choiceQ, openQ } from "./helpers";
import { reviewSolution, reviewStep } from "../server/reviewer";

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
async function setup(review: (req: EngineRequest) => unknown, on = true, illustrate: { kind: "svg" | "demo"; idea: string } | null = null, probe: unknown = null, settings = DEFAULT_SETTINGS) {
  const dir = await mkdtemp(join(tmpdir(), "lh-ver-"));
  await saveSettings(dir, { ...settings, reviewLectures: on });
  let probed = false;
  const engine = new FakeEngine((req) => {
    if (req.role === "reviewer") return review(req);
    if (req.role === "researcher") return { sources: [
      { title: "Sách gốc", url: `${base}/ok`, type: "book", why: "nguồn gốc", level: "beginner", priority: 1 },
      { title: "Link chết", url: `${base}/gone`, type: "article", why: "x", level: "beginner", priority: 2 },
      { title: "Bị chặn", url: `${base}/blocked`, type: "video", why: "y", level: "beginner", priority: 3 },
    ] };
    if (req.role === "prober" && probe && !probed) { probed = true; return probe; }
    if (req.role === "prober") return { learnerModel: "m", action: { kind: "done", summary: "s", assessment: null } };
    if (req.role === "planner") return { learnerModel: "m", message: "m", bigPicture: "bp", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes };
    if (req.expect === "predict") return { learnerModel: "m", questionUpdates: [], action: { kind: "predict", nodeId: "a", question: choiceQ() }, check: null };
    if (req.role === "illustrator") return { kind: "svg", title: "t", caption: "c", content: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>" };
    return {
      learnerModel: "m", questionUpdates: [],
      action: { kind: "explain", nodeId: "a", markdown: "Đạo hàm của $x^2$ là $x$.", isRepair: false, stepSummary: "Đạo hàm của $x^2$ là $x$.", method: null, illustrate },
      check: choiceQ({ id: "k1", prompt: "Đạo hàm của $x^2$ tại $x = 3$?", options: ["3", "6", "9"], correctIndex: 0, explanation: "Vì đạo hàm là $x$." }),
    };
  });
  const sessions = new SessionStore(dir);
  const hub = new SessionHub();
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => engine, hub, exporter: null,
    checkLinks: (urls, signal) => checkLinks(urls, 3000, { allow: () => true, signal }),
  });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  return { dir, engine, sessions, orch, app };
}

async function toExplanation(t: Awaited<ReturnType<typeof setup>>, materials: MaterialInput[] = []) {
  let s = await t.orch.createLearnSession({ goal: "Đạo hàm", context: "", goalType: "deep", materials });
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

/** Bước học đã sửa: cùng lỗi công thức được sửa ở bài giảng, tóm tắt, câu kiểm tra và đáp án. */
const fixedStep = {
  markdown: "Đạo hàm của $x^2$ là $2x$.",
  stepSummary: "Đạo hàm của $x^2$ là $2x$.",
  check: { prompt: "Đạo hàm của $x^2$ tại $x = 3$?", options: ["3", "6", "9"], correctIndex: 1, explanation: "Vì đạo hàm là $2x$." },
  illustrateIdea: null,
};

test("a lecture with an error is corrected by the reviewer before the learner sees it; usage is recorded", async () => {
  const t = await setup(() => ({ ok: false, issues: [{ quote: "là $x$", problem: "Đạo hàm của $x^2$ là $2x$." }], corrected: fixedStep }));
  const { s, ex } = await toExplanation(t);
  expect(ex).toMatchObject({ markdown: "Đạo hàm của $x^2$ là $2x$.", review: { status: "fixed", issues: [{ quote: "là $x$" }] } });
  expect(s.usage.some((u) => u.role === "reviewer")).toBe(true);
  const rv = t.engine.calls.find((c) => c.role === "reviewer" && c.expect === "review")!;
  expect(rv.prompt).toContain("Đạo hàm của $x^2$ là $x$.");
});

test("the reviewer checks the whole step: a wrong formula is fixed in the summary, the check question and its answer too", async () => {
  const t = await setup(() => ({ ok: false, issues: [{ quote: "là $x$", problem: "Đạo hàm của $x^2$ là $2x$." }], corrected: fixedStep }));
  const { s, ex } = await toExplanation(t);
  const rv = t.engine.calls.find((c) => c.role === "reviewer" && c.expect === "review")!;
  // Reviewer thấy cả tóm tắt, câu kiểm tra, các lựa chọn và đáp án đang coi là đúng.
  expect(rv.prompt).toContain("Đạo hàm của $x^2$ tại $x = 3$?");
  expect(rv.prompt).toContain("Vì đạo hàm là $x$.");
  expect(ex).toMatchObject({ stepSummary: "Đạo hàm của $x^2$ là $2x$." });
  const q = s.events.findLast((e) => e.type === "question" && e.role === "check")!;
  expect(q.type === "question" && q.question).toMatchObject({ id: expect.any(String), kind: "choice", options: ["3", "6", "9"], correctIndex: 1, explanation: "Vì đạo hàm là $2x$." });
  // Câu đang chờ trả lời là đúng câu đã sửa (cùng id), nên chấm theo đáp án đã sửa.
  expect(s.pending?.questions[0]).toEqual(q.type === "question" ? q.question : null);
});

test("a correction that would break the check question (answer out of range, kind changed) is refused: the step stays as written, marked unchecked", async () => {
  const bad = { ...fixedStep, check: { ...fixedStep.check, correctIndex: 7 } };
  const t = await setup(() => ({ ok: false, issues: [{ quote: "là $x$", problem: "sai" }], corrected: bad }));
  const { s, ex } = await toExplanation(t);
  expect(ex).toMatchObject({ markdown: "Đạo hàm của $x^2$ là $x$.", review: { status: "failed" } });
  const q = s.events.findLast((e) => e.type === "question" && e.role === "check")!;
  expect(q.type === "question" && q.question.correctIndex).toBe(0);
});

test("an illustration the teacher proposed is drawn from the reviewed idea, not the wrong one", async () => {
  const t = await setup(() => ({ ok: false, issues: [{ quote: "là $x$", problem: "sai" }], corrected: { ...fixedStep, illustrateIdea: "Vẽ $y = x^2$ và tiếp tuyến hệ số góc $2x$" } }), true, { kind: "svg", idea: "Vẽ $y = x^2$ và tiếp tuyến hệ số góc $x$" });
  await toExplanation(t);
  expect(t.engine.calls.find((c) => c.role === "reviewer" && c.expect === "review")!.prompt).toContain("tiếp tuyến hệ số góc $x$");
  await vi.waitFor(() => expect(t.engine.calls.some((c) => c.role === "illustrator")).toBe(true));
  const ill = t.engine.calls.find((c) => c.role === "illustrator")!;
  expect(ill.prompt).toContain("tiếp tuyến hệ số góc $2x$");
  expect(ill.prompt).not.toContain("hệ số góc $x$");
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

test("probe and predict questions are reviewed too: a wrong answer key is fixed before the learner sees it", async () => {
  const p1 = choiceQ({ id: "p1", prompt: "$2 + 2$ bằng mấy?", options: ["3", "4", "5"], correctIndex: 0, explanation: "Cộng hai số." });
  const t = await setup((req) => {
    if (req.expect === "review_questions" && req.prompt.includes("$2 + 2$")) {
      const id = /## Câu (\S+)/.exec(req.prompt)![1];
      return { ok: false, issues: [{ id, quote: "3", problem: "$2 + 2 = 4$." }], corrected: [{ id, prompt: p1.prompt, options: p1.options, correctIndex: 1, explanation: "$2 + 2 = 4$." }] };
    }
    return { ok: true, issues: [], corrected: null };
  }, true, null, { learnerModel: "m", action: { kind: "ask", questions: [p1] } });
  let s = await t.orch.createLearnSession({ goal: "Đạo hàm", context: "", goalType: "deep" });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  const rv = t.engine.calls.find((c) => c.expect === "review_questions")!;
  expect(rv.prompt).toContain("Câu dò đầu buổi");
  expect(rv.prompt).toContain("Đáp án đang coi là đúng: 0");
  // App đặt id mới cho câu hỏi: câu đang chờ là đúng câu đã sửa.
  expect(s.pending!.questions[0]).toMatchObject({ prompt: p1.prompt, correctIndex: 1 });
  const ev = s.events.find((e) => e.type === "question" && e.role === "probe")!;
  // Mặc định prober và reviewer cùng là Claude Sonnet: soát không độc lập, và huy hiệu phải nói vậy.
  expect(ev).toMatchObject({ question: { correctIndex: 1 }, review: { status: "fixed", by: "fake · sonnet", independent: false } });
  // Câu đoán của bước đầu cũng được soát.
  const ans = { questionId: s.pending!.questions[0].id, choiceIndex: 1, dontKnow: false, text: null, confidence: 50, thinking: "", readingNotes: null, myQuestions: [] };
  await t.orch.submit(s.id, { type: "answers", answers: [ans] });
  await t.orch.idle(s.id);
  await t.orch.submit(s.id, { type: "plan_accept" });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.events.find((e) => e.type === "question" && e.role === "predict")).toMatchObject({ review: { status: "ok", independent: true } });
  expect(t.engine.calls.some((c) => c.expect === "review_questions" && c.prompt.includes("Câu đoán"))).toBe(true);
});

test("a lecture reviewed by the same model that wrote it is marked as not independent", async () => {
  const same = { ...DEFAULT_SETTINGS, roles: { ...DEFAULT_SETTINGS.roles, reviewer: DEFAULT_SETTINGS.roles.teacher } };
  const t = await setup(() => ({ ok: true, issues: [], corrected: null }), true, null, null, same);
  const { ex } = await toExplanation(t);
  expect(ex).toMatchObject({ review: { status: "ok", by: `fake · ${DEFAULT_SETTINGS.roles.teacher.model}`, independent: false } });
});

const probeOf = (qs: ReturnType<typeof choiceQ>[]) => ({ learnerModel: "m", action: { kind: "ask", questions: qs } });
const qA = choiceQ({ id: "a", prompt: "$2 + 2$ bằng mấy?", options: ["3", "4", "5"], correctIndex: 0, explanation: "Cộng." });
const qB = choiceQ({ id: "b", prompt: "$5 + 6$ bằng mấy?", options: ["10", "11", "12"], correctIndex: 1, explanation: "Cộng." });
const idsIn = (prompt: string) => [...prompt.matchAll(/## Câu (\S+)/g)].map((m) => m[1]);
const fixA = (id: string, correctIndex = 1) => ({ id, prompt: qA.prompt, options: qA.options, correctIndex, explanation: "$2 + 2 = 4$." });
async function probed(review: (req: EngineRequest) => unknown, context = "", materials: MaterialInput[] = []) {
  const t = await setup((req) => (req.expect === "review_questions" ? review(req) : { ok: true, issues: [], corrected: null }), true, null, probeOf([qA, qB]));
  const s0 = await t.orch.createLearnSession({ goal: "Phép cộng", context, goalType: "deep", materials });
  await t.orch.idle(s0.id);
  const s = (await t.sessions.load(s0.id))!;
  return { t, s, probes: s.events.flatMap((e) => (e.type === "question" && e.role === "probe" ? [e] : [])) };
}

test("in a batch, only the question that was fixed shows the fix; the other is marked checked", async () => {
  const { probes } = await probed((req) => {
    const [a] = idsIn(req.prompt);
    return { ok: false, issues: [{ id: a, quote: "3", problem: "$2 + 2 = 4$." }], corrected: [fixA(a)] };
  });
  expect(probes[0]).toMatchObject({ question: { correctIndex: 1 }, review: { status: "fixed", issues: [{ quote: "3" }] } });
  expect(probes[1]).toMatchObject({ question: { correctIndex: 1 }, review: { status: "ok", issues: [] } });
});

test("a review that contradicts itself, fixes one question twice or changes the number of options is refused", async () => {
  const cases = [
    (a: string) => ({ ok: true, issues: [{ id: a, quote: "3", problem: "sai" }], corrected: [fixA(a)] }),
    (a: string) => ({ ok: false, issues: [{ id: a, quote: "3", problem: "sai" }], corrected: [fixA(a, 1), fixA(a, 2)] }),
    (a: string) => ({ ok: false, issues: [{ id: a, quote: "3", problem: "sai" }], corrected: [{ ...fixA(a), options: ["3", "4", "5", "6"] }] }),
  ];
  for (const make of cases) {
    const { probes } = await probed((req) => make(idsIn(req.prompt)[0]));
    expect(probes[0]).toMatchObject({ question: { correctIndex: 0, options: ["3", "4", "5"] }, review: { status: "failed" } });
  }
});

test("the reviewer sees the session's context, and knows a check is a transfer question", async () => {
  const { t } = await probed(() => ({ ok: true, issues: [], corrected: null }), "Viết bằng C17, không phải Python");
  expect(t.engine.calls.find((c) => c.expect === "review_questions")!.prompt).toContain("Viết bằng C17");
});

const material: MaterialInput = { name: "giao-trinh.md", kind: "text", text: "Giáo trình dùng ký hiệu $f'(x)$ cho đạo hàm của hàm $f$.", truncated: false };

test("probe questions and lessons are reviewed against the excerpts of the learner's material the writer saw", async () => {
  const { t } = await probed(() => ({ ok: true, issues: [], corrected: null }), "", [material]);
  expect(t.engine.calls.find((c) => c.expect === "review_questions")!.prompt).toContain("Giáo trình dùng ký hiệu");
  const t2 = await setup(() => ({ ok: true, issues: [], corrected: null }));
  await toExplanation(t2, [material]);
  expect(t2.engine.calls.find((c) => c.role === "reviewer" && c.expect === "review")!.prompt).toContain("Giáo trình dùng ký hiệu");
});

test("in a long material, the probe reviewer still gets the convention the prober read, not a shorter pick of its own", async () => {
  // Quy ước nằm ở đoạn không khớp từ nào của mục tiêu: người viết (24.000 ký tự) vẫn đọc được, bản chọn 8.000 ký tự thì không.
  const filler = Array.from({ length: 40 }, (_, i) => `Phép cộng ví dụ ${i}: ${"phép cộng hai số ".repeat(12)}`).join("\n\n");
  const long: MaterialInput = { ...material, text: `${filler}\n\nQuy ước: log là logarit cơ số 10.` };
  const { t } = await probed(() => ({ ok: true, issues: [], corrected: null }), "", [long]);
  expect(t.engine.calls.find((c) => c.role === "prober")!.prompt).toContain("logarit cơ số 10");
  expect(t.engine.calls.find((c) => c.expect === "review_questions")!.prompt).toContain("logarit cơ số 10");
});

test("a coach's full solution is reviewed against the learner's material", async () => {
  const engine = new FakeEngine(() => ({ ok: true, issues: [], corrected: null }));
  const deps = { settings: DEFAULT_SETTINGS, engineFor: () => engine, signal: new AbortController().signal, sessionId: "x", now: () => "t", author: { engine: "fake", model: null } };
  await reviewSolution({ goal: "g", exercise: "Tính $f'(2)$ với $f(x) = x^2$.", solution: "s", materials: "### giao-trinh.md\nGiáo trình dùng ký hiệu $f'(x)$." }, deps);
  expect(engine.calls[0].prompt).toContain("Giáo trình dùng ký hiệu");
});

test("reviewStep tells the reviewer a transfer question must stay a transfer question", async () => {
  const engine = new FakeEngine(() => ({ ok: true, issues: [], corrected: null }));
  const step = { markdown: "m", stepSummary: "s", check: openQ({ prompt: "Một xe đi $t^2$ mét sau $t$ giây…" }), illustrateIdea: null, goal: "g", step: "b" };
  const deps = { settings: DEFAULT_SETTINGS, engineFor: () => engine, signal: new AbortController().signal, sessionId: "x", now: () => "t", author: { engine: "fake", model: null } };
  await reviewStep({ ...step, transfer: true }, deps);
  await reviewStep(step, deps);
  expect(engine.calls[0].prompt).toContain("câu vận dụng");
  expect(engine.calls[1].prompt).not.toContain("câu vận dụng");
});

test("reviewStep shows the reviewer the quotes the teacher took from the material, and nothing when there are none", async () => {
  const engine = new FakeEngine(() => ({ ok: true, issues: [], corrected: null }));
  const step = { markdown: "m", stepSummary: "s", check: openQ(), illustrateIdea: null, goal: "g", step: "b" };
  const deps = { settings: DEFAULT_SETTINGS, engineFor: () => engine, signal: new AbortController().signal, sessionId: "x", now: () => "t", author: { engine: "fake", model: null } };
  await reviewStep({ ...step, quotes: [{ text: "Đạo hàm là giới hạn của tỉ số.", material: "giao-trinh.pdf" }] }, deps);
  await reviewStep(step, deps);
  expect(engine.calls[0].prompt).toContain('# Đoạn gia sư trích từ tài liệu');
  expect(engine.calls[0].prompt).toContain('- "Đạo hàm là giới hạn của tỉ số." (giao-trinh.pdf)');
  expect(engine.calls[1].prompt).not.toContain("Đoạn gia sư trích");
});
