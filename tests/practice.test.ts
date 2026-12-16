import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { claimHistory, coach, nextLevel } from "../server/agents/coach";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { InputError, Orchestrator } from "../server/orchestrator";
import { GraphStore } from "../server/store/graph";
import { loadProfile, updateProfile } from "../server/store/profile";
import { SessionStore } from "../server/store/sessions";
import { DEFAULT_SETTINGS, loadSettings } from "../server/store/settings";
import { SubjectStore } from "../server/store/subjects";
import type { Claim } from "../shared/graph";
import { recentOk } from "../shared/graph";

const claim = (id: string, text: string, ev: [number, number], subjectId: string | null = "m"): Claim => ({
  id, text, kind: "concept", subjectId, sources: [{ sessionId: "old", nodeId: null, eventId: null }], evidence: { correct: ev[0], total: ev[1] },
  createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
});

test("nextLevel: up after solving without hints, down after giving up or two off-track answers, within 1..5", () => {
  expect(nextLevel(2, "solved", 0, 0)).toBe(3);
  expect(nextLevel(2, "solved", 1, 0)).toBe(2);
  expect(nextLevel(5, "solved", 0, 0)).toBe(5);
  expect(nextLevel(3, "gave_up", 0, 0)).toBe(2);
  expect(nextLevel(1, "gave_up", 0, 0)).toBe(1);
  expect(nextLevel(3, "off_track", 0, 2)).toBe(2);
  expect(nextLevel(3, "progress", 2, 1)).toBe(3);
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "lh-prac-"));
  const queue: unknown[] = [];
  const engine = new FakeEngine((req: EngineRequest) => {
    const v = queue.shift();
    if (v === undefined) throw new Error(`hết output cho ${req.role}/${req.expect}`);
    return typeof v === "function" ? (v as (r: EngineRequest) => unknown)(req) : v;
  });
  const sessions = new SessionStore(dir);
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: () => loadProfile(dir), updateProfile: (fn) => updateProfile(dir, fn),
    engineFor: () => engine, hub: new SessionHub(), exporter: null,
  });
  const graph = new GraphStore(dir);
  const sub = await new SubjectStore(dir).create({ name: "Giải tích", field: "Toán" });
  await graph.change(() => ({
    graph: {
      version: 1,
      claims: [claim("c1", "Đạo hàm là độ dốc", [3, 3], sub.id), claim("c2", "Quy tắc chuỗi", [1, 3], sub.id), claim("c3", "Giới hạn", [0, 0], sub.id), claim("c4", "Python list", [0, 1], null)],
      edges: [{ from: "c3", to: "c2" }],
    },
    out: null,
  }));
  return { dir, queue, engine, sessions, orch, graph, sub };
}

const exercise = (kind = "apply") => ({ action: { kind: "exercise", exerciseKind: kind, markdown: "Tính đạo hàm của $\\sin(x^2)$.", claimIds: ["c2"] } });
const respond = (verdict: string, hint = "", solution: string | null = null) => ({ action: { kind: "respond", verdict, hint, feedback: "nhận xét", solution } });

test("practice: weakest claims of the subject are picked; solving updates level and graph evidence; asking for the solution counts as a miss", async () => {
  const t = await setup();
  t.queue.push(exercise());
  let s = await t.orch.createPracticeSession({ subjectId: t.sub.id });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.kind).toBe("practice");
  expect(s.phase).toBe("practice");
  expect(s.practice?.claimIds).toEqual(["c2", "c3"]);
  expect(s.practice?.level).toBe(2);
  const first = t.engine.calls[0];
  expect(first.role).toBe("coach");
  expect(first.prompt).toContain("Quy tắc chuỗi");
  expect(first.prompt).toContain("Giới hạn");
  expect(s.events.at(-1)).toMatchObject({ type: "exercise", exerciseKind: "apply", level: 2 });

  t.queue.push(respond("solved"));
  await t.orch.submit(s.id, { type: "practice_attempt", text: "Dùng quy tắc chuỗi: 2x cos(x^2)", wantHint: false });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.practice).toMatchObject({ level: 3, solved: 1, attempts: 1 });
  expect(t.engine.calls.at(-1)!.prompt).toContain("2x cos(x^2)");
  let g = await t.graph.load();
  expect(g.claims.find((c) => c.id === "c2")!.evidence).toMatchObject({ correct: 2, total: 4 });
  expect(g.claims.find((c) => c.id === "c2")!.evidence.recent!.map(recentOk)).toEqual([true]);
  // Bài đã giải xong thì không nhận thêm lời giải hay câu trả lời, kẻo tính điểm hai lần.
  await expect(t.orch.submit(s.id, { type: "practice_attempt", text: "lại lần nữa", wantHint: false })).rejects.toBeInstanceOf(InputError);
  await expect(t.orch.submit(s.id, { type: "practice_solution" })).rejects.toBeInstanceOf(InputError);

  t.queue.push(exercise("find_bug"), respond("gave_up", "", "Lời giải đầy đủ"));
  await t.orch.submit(s.id, { type: "practice_next" });
  await t.orch.idle(s.id);
  await t.orch.submit(s.id, { type: "practice_solution" });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.practice?.level).toBe(2);
  expect(s.events.at(-1)).toMatchObject({ type: "coach", verdict: "gave_up", solution: "Lời giải đầy đủ" });
  g = await t.graph.load();
  expect(g.claims.find((c) => c.id === "c2")!.evidence.recent!.map(recentOk)).toEqual([true, false]);
  expect(g.claims.find((c) => c.id === "c2")!.evidence).toMatchObject({ correct: 2, total: 5, log: [{ source: "practice", result: "correct" }, { source: "practice", result: "incorrect" }] });

  t.queue.push({ action: { kind: "finish", summary: "Bạn vững quy tắc chuỗi", project: "Viết hàm tính đạo hàm số" } });
  await t.orch.submit(s.id, { type: "practice_end" });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.phase).toBe("done");
  expect(s.events.at(-1)).toMatchObject({ type: "practice_end", project: "Viết hàm tính đạo hàm số" });
  await expect(t.orch.submit(s.id, { type: "practice_next" })).rejects.toBeInstanceOf(InputError);
});

test("coach check: the action must match what was asked, and exercise claimIds must be among the practised claims", async () => {
  const t = await setup();
  const ctx = {
    session: { ...(await t.sessions.load("x")) } as never, profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 },
    settings: await loadSettings(t.dir), expect: "exercise" as const, now: "n", newId: () => "i", materials: [],
  };
  const sess = { events: [], practice: { claimIds: ["c2"], level: 2, solved: 0, attempts: 0, hintsUsed: 0, exHints: 0, exOffTrack: 0 } };
  const c = { ...ctx, session: sess as never };
  expect(coach.check(c, exercise() as never)).toEqual([]);
  expect(coach.check(c, respond("solved") as never).join()).toMatch(/exercise/);
  expect(coach.check(c, { action: { ...exercise().action, claimIds: ["zz"] } } as never).join()).toContain("zz");
  expect(coach.check({ ...c, expect: "coach" }, respond("gave_up", "", null) as never).join()).toMatch(/solution/);
  // Chưa xin lời giải thì không được tự đưa lời giải.
  expect(coach.check({ ...c, expect: "coach" }, respond("gave_up", "", "Lời giải đầy đủ") as never).join()).toMatch(/chưa xin lời giải/);
});

test("the coach sees the checked sources of the subject, like the planner and the teacher", async () => {
  const t = await setup();
  const sess = { events: [], practice: { claimIds: ["c2"], level: 2, solved: 0, attempts: 0, hintsUsed: 0, exHints: 0, exOffTrack: 0 } };
  const ctx = {
    session: sess as never, profile: null, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null }, settings: await loadSettings(t.dir),
    expect: "exercise" as const, now: "n", newId: () => "i", materials: [],
    sources: [{ title: "Giáo trình Giải tích", url: "https://example.com/gt", type: "book" as const, why: "đủ bài tập", level: "beginner" as const, priority: 1, link: "ok" as const, checkedAt: "t" }],
  };
  expect(coach.prompt(ctx)).toContain("[Giáo trình Giải tích](https://example.com/gt)");
});

test("a new exercise and the end of practice list the one just done under earlier exercises, not again as the current one; the verbatim rounds count only attempts and replies", async () => {
  const practice = { claimIds: ["c2"], level: 2, solved: 1, attempts: 2, hintsUsed: 0, exHints: 0, exOffTrack: 0 };
  const ex = { type: "exercise", exerciseKind: "apply", level: 2, markdown: "BÀI MỘT: tính đạo hàm", claimIds: ["c2"] };
  const attempt = (text: string) => ({ type: "attempt", text, wantHint: false, solution: false });
  const reply = (verdict: string) => ({ type: "coach", verdict, hint: "", feedback: `phản hồi ${verdict}`, solution: null });
  const ctx = (events: unknown[], expect: "exercise" | "coach" | "practice_finish") => ({
    session: { events, practice } as never, profile: null, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null },
    settings: DEFAULT_SETTINGS, expect, now: "n", newId: () => "i", materials: [],
  });
  const solved = [ex, attempt("thử một"), reply("progress"), attempt("thử hai"), reply("solved")];
  const next = coach.prompt(ctx(solved, "exercise"));
  expect(next).toContain("# Các bài trước\n- [c2] vận dụng, level 2: giải được");
  expect(next).toContain("Chọn loại bài khác các bài trước");
  expect(next).not.toContain("# Bài hiện tại");
  expect(next).not.toContain("BÀI MỘT");
  // Nút kết thúc buổi luyện chỉ hiện khi bài cuối đã xong: bài đó được tính như các bài khác.
  const end = coach.prompt(ctx(solved, "practice_finish"));
  expect(end).toContain("# Các bài trước\n- [c2] vận dụng, level 2: giải được");
  expect(end).not.toContain("# Bài hiện tại");
  expect(end).not.toContain("thử hai");
  // Lượt phản hồi vẫn thấy bài đang làm; tranh minh họa hay ghi chú lúc nghỉ không chiếm chỗ của 4 vòng nộp–phản hồi gần nhất.
  const rounds = [1, 2, 3, 4].flatMap((i) => [attempt(`thử ${i}`), reply("progress")]);
  const extras = [{ type: "illustration" }, { type: "reflection", text: "ghi chú" }];
  const respond = coach.prompt(ctx([ex, ...rounds.slice(0, 4), ...extras, ...rounds.slice(4), attempt("thử năm")], "coach"));
  expect(respond).toContain("# Bài hiện tại (vận dụng, level 2)\nBÀI MỘT");
  expect(respond).not.toContain("# Các bài trước");
  expect(respond).toContain("## Các vòng trước (tóm tắt)\n- Người học: thử 1\n");
  expect(respond).toContain("## Người học\nthử 2");
});

test("no claims to practise → InputError; practising a single claim by id works", async () => {
  const t = await setup();
  await expect(t.orch.createPracticeSession({ claimIds: ["nope"] })).rejects.toBeInstanceOf(InputError);
  t.queue.push(exercise());
  const s = await t.orch.createPracticeSession({ claimIds: ["c1"] });
  await t.orch.idle(s.id);
  expect((await t.sessions.load(s.id))!.practice?.claimIds).toEqual(["c1"]);
  expect((await t.sessions.load(s.id))!.practice?.level).toBe(3);
  expect((await new SubjectStore(t.dir).resolver())(s)).toBe(t.sub.id);
});

test("asking for a hint without new thinking does not count as another off-track answer", () => {
  const p = { claimIds: ["c2"], level: 3, solved: 0, attempts: 1, hintsUsed: 1, exHints: 1, exOffTrack: 1 };
  const events = [
    { id: "e1", at: "t", type: "exercise", exerciseKind: "apply", level: 3, markdown: "bài", claimIds: ["c2"] },
    { id: "e2", at: "t", type: "attempt", text: "sai", wantHint: false, solution: false },
    { id: "e3", at: "t", type: "coach", verdict: "off_track", hint: "", feedback: "kẹt", solution: null },
    { id: "e4", at: "t", type: "attempt", text: "", wantHint: true, solution: false },
  ];
  const ctx = { session: { events, practice: p } as never, profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 }, settings: {} as never, expect: "coach" as const, now: "n", newId: () => "i", materials: [] };
  const r = coach.apply(ctx, respond("off_track", "gợi ý nhỏ") as never);
  expect(r.session.practice).toMatchObject({ level: 3, exOffTrack: 1 });
});

test("interleaved practice takes weak claims from different subjects, at most two per subject", async () => {
  const t = await setup();
  const other = await new SubjectStore(t.dir).create({ name: "Python", field: "" });
  await t.graph.change((g) => ({ graph: { ...g, claims: [...g.claims, claim("p1", "List comprehension", [0, 2], other.id), claim("p2", "Generator", [0, 0], other.id), claim("p3", "Decorator", [0, 1], other.id)] }, out: null }));
  t.queue.push(exercise());
  const s = await t.orch.createPracticeSession({ interleave: true });
  await t.orch.idle(s.id);
  const ids = (await t.sessions.load(s.id))!.practice!.claimIds;
  expect(ids.length).toBeLessThanOrEqual(5);
  expect(ids.filter((x) => x.startsWith("p")).length).toBe(2);
  expect(ids.some((x) => x === "c2" || x === "c3")).toBe(true);
  expect(t.engine.calls.at(-1)!.prompt).toContain("xen kẽ");
});

test("interleaving within one subject (filtered, or all weak claims in one subject) still takes up to 5 claims", async () => {
  const t = await setup();
  await t.graph.change((g) => ({ graph: { ...g, claims: [...g.claims, claim("c5", "Tích phân", [0, 1], t.sub.id), claim("c6", "Chuỗi Taylor", [1, 4], t.sub.id), claim("c7", "Cực trị", [0, 0], t.sub.id)] }, out: null }));
  t.queue.push(exercise());
  const s = await t.orch.createPracticeSession({ interleave: true, subjectId: t.sub.id });
  await t.orch.idle(s.id);
  const after = (await t.sessions.load(s.id))!;
  expect(after.practice!.claimIds.sort()).toEqual(["c2", "c3", "c5", "c6", "c7"]);
  expect(after.title).toBe("Luyện xen kẽ: 5 ý từ 1 môn");
  const prompt = t.engine.calls.at(-1)!.prompt;
  expect(prompt).toContain("buổi luyện xen kẽ:");
  expect(prompt).not.toContain("nhiều môn");
});

test("picked claims are all practised (up to 10), and the learner's focus reaches the coach prompt", async () => {
  const t = await setup();
  let prompt = "";
  t.queue.push((r: EngineRequest) => { prompt = r.prompt; return exercise(); });
  const s = await t.orch.createPracticeSession({ claimIds: ["c1", "c2", "c3", "c4"], focus: "thiên về chứng minh" });
  await t.orch.idle(s.id);
  const p = (await t.sessions.load(s.id))!.practice!;
  expect(p.claimIds.sort()).toEqual(["c1", "c2", "c3", "c4"]);
  expect(p.focus).toBe("thiên về chứng minh");
  expect(prompt).toContain('"thiên về chứng minh"');
});

test("a practice session from the learner's own problem starts with that problem; exercises may target no claim", async () => {
  const t = await setup();
  let prompt = "";
  t.queue.push((r: EngineRequest) => { prompt = r.prompt; return { action: { kind: "exercise", exerciseKind: "apply", markdown: "Tính $\\oint_{|z|=1} \\frac{dz}{z}$.", claimIds: [] } }; });
  const s = await t.orch.createPracticeSession({ ownProblem: "Tính tích phân đường của 1/z quanh đường tròn đơn vị." });
  await t.orch.idle(s.id);
  const done = (await t.sessions.load(s.id))!;
  expect(done.title).toContain("Bài của tôi");
  expect(done.practice).toMatchObject({ claimIds: [], ownProblem: "Tính tích phân đường của 1/z quanh đường tròn đơn vị." });
  expect(prompt).toContain("<bai_cua_nguoi_hoc>");
  expect(prompt).toContain("Trình bày lại **đúng** bài người học tự đưa");
  expect(done.events.some((e) => e.type === "exercise")).toBe(true);
  expect(done.turn.status).not.toBe("error");
});

test("Luyện tiếp keeps what the practice was about: the learner's own problem area, the picked claims and the focus", async () => {
  const t = await setup();
  const own = "Tính tích phân đường của 1/z quanh đường tròn đơn vị.";
  t.queue.push({ action: { kind: "exercise", exerciseKind: "apply", markdown: "Tính $\\oint_{|z|=1} \\frac{dz}{z}$.", claimIds: [] } });
  const first = await t.orch.createPracticeSession({ ownProblem: own, focus: "thiên về chứng minh", subjectId: t.sub.id });
  await t.orch.idle(first.id);
  // Bài tự đưa không gắn mệnh đề nào: trước đây "Luyện tiếp" gửi claimIds rỗng nên app chọn mệnh đề yếu khác.
  let prompt = "";
  t.queue.push((r: EngineRequest) => { prompt = r.prompt; return { action: { kind: "exercise", exerciseKind: "apply", markdown: "Tính $\\oint_{|z|=2} \\frac{dz}{z-1}$.", claimIds: [] } }; });
  const next = await t.orch.createPracticeSession({ continueOf: first.id });
  await t.orch.idle(next.id);
  const n = (await t.sessions.load(next.id))!;
  expect(n.practice).toMatchObject({ claimIds: [], ownProblem: own, focus: "thiên về chứng minh" });
  expect(n.title).toContain("Bài của tôi");
  expect((await new SubjectStore(t.dir).load()).assignments[next.id]).toBe(t.sub.id);
  // Đề đã làm ở buổi trước: buổi tiếp ra bài mới cùng mảng, không trình bày lại đúng đề cũ.
  expect(prompt).toContain("cùng mảng kiến thức với bài người học tự đưa");
  expect(prompt).not.toContain("Trình bày lại **đúng**");

  t.queue.push(exercise());
  const picked = await t.orch.createPracticeSession({ claimIds: ["c1", "c3"], focus: "chỉ bài tính" });
  await t.orch.idle(picked.id);
  t.queue.push(exercise());
  const again = await t.orch.createPracticeSession({ continueOf: picked.id });
  await t.orch.idle(again.id);
  expect((await t.sessions.load(again.id))!.practice).toMatchObject({ claimIds: ["c1", "c3"], focus: "chỉ bài tính", ownProblem: null });

  const profile = await t.orch.createProfileSession().catch(() => null);
  if (profile) await expect(t.orch.createPracticeSession({ continueOf: profile.id })).rejects.toBeInstanceOf(InputError);
});

test("a card review written again after its op was pushed out of the last 500 ops is not counted twice (Codex P8)", async () => {
  const t = await setup();
  const c2 = async () => (await t.graph.load()).claims.find((c) => c.id === "c2")!.evidence;
  const before = await c2();
  await t.orch.recordEvidence(["c2"], true, "review:card1:1");
  // 500 thao tác khác đẩy mã của lần ôn ra khỏi ops.
  await t.graph.change((g) => ({ graph: { ...g, ops: Array.from({ length: 500 }, (_, i) => `practice:x${i}=1`) }, out: null }));
  await t.orch.recordEvidence(["c2"], true, "review:card1:1");
  expect((await c2()).total).toBe(before.total + 1);
  // Lần ôn sau của cùng thẻ vẫn được ghi.
  await t.orch.recordEvidence(["c2"], false, "review:card1:2");
  expect((await c2()).total).toBe(before.total + 2);
});

test("a retried exercise result that the AI graded differently replaces the first one in the graph instead of being dropped", async () => {
  const t = await setup();
  const c2 = async () => (await t.graph.load()).claims.find((c) => c.id === "c2")!.evidence;
  const before = await c2();
  await t.orch.recordEvidence(["c2"], true, "practice:e1");
  expect((await c2()).correct).toBe(before.correct + 1);
  // Lưu buổi lỗi, thử lại: lần này người học xem lời giải (sai). Đồ thị phải theo kết quả buổi lưu được, không giữ "đúng".
  await t.orch.recordEvidence(["c2"], false, "practice:e1");
  let e = await c2();
  expect([e.correct, e.total]).toEqual([before.correct, before.total + 1]);
  expect(recentOk(e.recent!.at(-1)!)).toBe(false);
  // Thử lại lần nữa với cùng kết quả: không cộng thêm.
  await t.orch.recordEvidence(["c2"], false, "practice:e1");
  e = await c2();
  expect([e.correct, e.total]).toEqual([before.correct, before.total + 1]);
});

test("Luyện tiếp of an interleaved practice stays interleaved, on the same claims", async () => {
  const t = await setup();
  t.queue.push(exercise());
  const s = await t.orch.createPracticeSession({ interleave: true });
  await t.orch.idle(s.id);
  const first = (await t.sessions.load(s.id))!.practice!;
  let prompt = "";
  t.queue.push((r: EngineRequest) => { prompt = r.prompt; return exercise(); });
  const next = await t.orch.createPracticeSession({ continueOf: s.id });
  await t.orch.idle(next.id);
  const p = (await t.sessions.load(next.id))!.practice!;
  expect(p.interleave).toBe(true);
  expect([...p.claimIds].sort()).toEqual([...first.claimIds].sort());
  expect(prompt).toContain("xen kẽ");
});

test("Luyện tiếp of an interleaved practice keeps every claim it had, even when the subjects changed since", async () => {
  const t = await setup();
  t.queue.push(exercise());
  const s = await t.orch.createPracticeSession({ interleave: true });
  await t.orch.idle(s.id);
  // Buổi xen kẽ có 4 ý: c1–c3 cùng môn, c4 chưa xếp môn (ví dụ môn của nó vừa bị xóa). Chọn lại theo "2 ý mỗi môn" sẽ bớt ý.
  const saved = (await t.sessions.load(s.id))!;
  await t.sessions.save({ ...saved, practice: { ...saved.practice!, claimIds: ["c1", "c2", "c3", "c4"] } });
  t.queue.push(exercise());
  const next = await t.orch.createPracticeSession({ continueOf: s.id });
  await t.orch.idle(next.id);
  const p = (await t.sessions.load(next.id))!.practice!;
  expect(p.interleave).toBe(true);
  expect([...p.claimIds].sort()).toEqual(["c1", "c2", "c3", "c4"]);
});

test("hints for one problem climb a ladder: what to look at, then the knowledge it uses, then one concrete step", () => {
  const p = { claimIds: ["c2"], level: 2, solved: 0, attempts: 1, hintsUsed: 0, exHints: 0, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false };
  const base = [
    { id: "x0", at: "t", type: "exercise", exerciseKind: "apply", level: 1, markdown: "bài cũ", claimIds: ["c2"] },
    { id: "h0", at: "t", type: "attempt", text: "", wantHint: true, solution: false },
    { id: "k0", at: "t", type: "coach", verdict: "progress", hint: "g", feedback: "f", solution: null },
    { id: "x1", at: "t", type: "exercise", exerciseKind: "apply", level: 2, markdown: "bài", claimIds: ["c2"] },
  ];
  const ask = (n: number) => {
    const events = [...base];
    for (let i = 0; i < n; i++) {
      events.push({ id: `h${i + 1}`, at: "t", type: "attempt", text: "", wantHint: true, solution: false });
      if (i < n - 1) events.push({ id: `k${i + 1}`, at: "t", type: "coach", verdict: "progress", hint: "g", feedback: "f", solution: null });
    }
    const ctx = { session: { events, practice: p } as never, profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 }, settings: {} as never, expect: "coach" as const, now: "n", newId: () => "i", materials: [] };
    return coach.prompt(ctx as never);
  };
  // Đếm theo bài hiện tại: gợi ý của bài trước không tính.
  expect(ask(1)).toContain("Gợi ý mức 1/3");
  expect(ask(2)).toContain("Gợi ý mức 2/3");
  expect(ask(3)).toContain("Gợi ý mức 3/3");
  expect(ask(5)).toContain("Gợi ý mức 3/3");
});

test("practice and card results are logged with their source and the hints the learner used", async () => {
  const t = await setup();
  const log = async () => (await t.graph.load()).claims.find((c) => c.id === "c2")!.evidence.log ?? [];
  await t.orch.recordEvidence(["c2"], true, "practice:e9", { source: "practice", hintsUsed: 2 });
  expect((await log()).at(-1)).toMatchObject({ source: "practice", result: "correct", hintsUsed: 2 });
  // Thử lại với kết quả khác (AI chấm khác): sửa đúng mục đó, không thêm mục mới.
  await t.orch.recordEvidence(["c2"], false, "practice:e9", { source: "practice", hintsUsed: 2 });
  expect(await log()).toHaveLength(1);
  expect((await log()).at(-1)).toMatchObject({ result: "incorrect" });
  // Chỗ sai coach ghi đi kèm mục lịch sử, cắt còn 200 ký tự.
  await t.orch.recordEvidence(["c2"], false, "practice:e10", { source: "practice", hintsUsed: 1, mistake: "quên nhân đạo hàm hàm trong " + "x".repeat(300) });
  expect((await log()).at(-1)!.mistake).toHaveLength(200);
  // Thử lại, AI chấm khác: mục đó nhận cả số gợi ý và chỗ sai mới.
  await t.orch.recordEvidence(["c2"], true, "practice:e10", { source: "practice", hintsUsed: 3, mistake: "nhầm dấu" });
  expect((await log()).at(-1)).toMatchObject({ result: "correct", hintsUsed: 3, mistake: "nhầm dấu" });
  await t.orch.recordEvidence(["c2"], true, "card:x:1");
  expect((await log()).at(-1)).toMatchObject({ source: "review", result: "correct", hintsUsed: 0 });
});

test("a re-graded exercise fixes its own history entry, even when another exercise on the same claim was logged in between", async () => {
  const t = await setup();
  const log = async () => (await t.graph.load()).claims.find((c) => c.id === "c2")!.evidence.log ?? [];
  await t.orch.recordEvidence(["c2"], false, "practice:e1", { source: "practice", hintsUsed: 0, mistake: "nhầm dấu" });
  // Bài khác cùng mệnh đề (tab khác) ghi xong trước khi bài e1 được chấm lại.
  await t.orch.recordEvidence(["c2"], false, "practice:e2", { source: "practice", hintsUsed: 1, mistake: "quên hệ số" });
  await t.orch.recordEvidence(["c2"], true, "practice:e1", { source: "practice", hintsUsed: 0 });
  expect((await log()).map((e) => [e.result, e.mistake ?? null])).toEqual([["correct", null], ["incorrect", "quên hệ số"]]);
});

test("a retried exercise graded the same but after a hint records the hint and the new mistake, without counting twice", async () => {
  const t = await setup();
  const ev = async () => (await t.graph.load()).claims.find((c) => c.id === "c2")!.evidence;
  const before = (await ev()).total;
  await t.orch.recordEvidence(["c2"], true, "practice:e1", { source: "practice", hintsUsed: 0 });
  await t.orch.recordEvidence(["c2"], true, "practice:e1", { source: "practice", hintsUsed: 1, mistake: "lạc hướng lúc đầu" });
  const e = await ev();
  expect(e.total).toBe(before + 1);
  expect(e.log!.at(-1)).toMatchObject({ result: "correct", hintsUsed: 1, mistake: "lạc hướng lúc đầu" });
});

test("a card result written late takes its place in the recent window by when it was graded, not when it was written", async () => {
  const t = await setup();
  const ev = async () => (await t.graph.load()).claims.find((c) => c.id === "c2")!.evidence;
  for (let i = 0; i < 5; i++) await t.orch.recordEvidence(["c2"], true, `practice:p${i}`, { source: "practice", hintsUsed: 0, at: `2026-12-1${i}T00:00:00.000Z` });
  await t.orch.recordEvidence(["c2"], false, "practice:p5", { source: "practice", hintsUsed: 0, at: "2026-12-16T00:00:00.000Z" });
  // Lần ôn sai trước cả năm bài luyện, ghi nốt sau cùng.
  await t.orch.recordEvidence(["c2"], false, "card:x:1", { source: "review", hintsUsed: 0, at: "2026-12-09T00:00:00.000Z" });
  expect((await ev()).recent!.slice(-7).map(recentOk)).toEqual([false, true, true, true, true, true, false]);
});

test("a finished exercise reports how many hints the learner asked for on it", () => {
  const p = { claimIds: ["c2"], level: 2, solved: 0, attempts: 2, hintsUsed: 3, exHints: 2, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false };
  const events = [
    { id: "x1", at: "t", type: "exercise", exerciseKind: "apply", level: 2, markdown: "bài", claimIds: ["c2"] },
    { id: "h1", at: "t", type: "attempt", text: "", wantHint: true, solution: false },
    { id: "k1", at: "t", type: "coach", verdict: "progress", hint: "g", feedback: "f", solution: null },
    { id: "h2", at: "t", type: "attempt", text: "thử", wantHint: true, solution: false },
    { id: "k2", at: "t", type: "coach", verdict: "progress", hint: "g", feedback: "f", solution: null },
    { id: "a3", at: "t", type: "attempt", text: "xong", wantHint: false, solution: false },
  ];
  const ctx = { session: { events, practice: p } as never, profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 }, settings: {} as never, expect: "coach" as const, now: "n", newId: () => "i", materials: [] };
  const r = coach.apply(ctx, respond("solved") as never);
  expect(r.practiceResult).toMatchObject({ claimIds: ["c2"], correct: true, hintsUsed: 2, mistake: null });
  const out = respond("solved") as { action: Record<string, unknown> };
  const r2 = coach.apply(ctx, { ...out, action: { ...out.action, mistake: "  quên nhân đạo hàm hàm trong  " } } as never);
  expect(r2.practiceResult!.mistake).toBe("quên nhân đạo hàm hàm trong");
});

test("the coach sees each practised claim's recent history: source, result, hints and where the learner went wrong", () => {
  const now = "2026-12-13T09:00:00.000Z";
  const e = (day: number, source: "check" | "practice" | "review", result: "correct" | "partial" | "incorrect", hintsUsed = 0, mistake?: string) =>
    ({ source, result, hintsUsed, at: `2026-12-${String(day).padStart(2, "0")}T09:00:00.000Z`, ...(mistake ? { mistake } : {}) });
  const claim = (log?: ReturnType<typeof e>[]) => ({ id: "c2", text: "Quy tắc dây chuyền", kind: "procedure" as const, subjectId: null, sources: [], evidence: { correct: 0, total: 0, ...(log ? { log } : {}) }, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "t" });
  const h = claimHistory(claim([e(10, "check", "incorrect", 0, "quên nhân đạo hàm hàm trong"), e(11, "practice", "correct", 2), e(12, "review", "correct")]) as never, now);
  expect(h).toContain("Quy tắc dây chuyền");
  expect(h).toContain("quên nhân đạo hàm hàm trong");
  expect(h).toContain("đúng sau 2 gợi ý");
  expect(h).toContain("3 ngày trước");
  expect(h).toMatch(/Lần cuối tự giải đúng không cần gợi ý: 1 ngày trước/);
  // Chỉ 5 mục mới nhất.
  const seven = claimHistory(claim([1, 2, 3, 4, 5, 6, 7].map((d) => e(d, "practice", "incorrect", 0, `lỗi ngày ${d}`))) as never, now);
  expect(seven).not.toContain("lỗi ngày 2");
  expect(seven).toContain("lỗi ngày 3");
  expect(seven).toContain("Lần cuối tự giải đúng không cần gợi ý: chưa có");
  // Mệnh đề chưa có lịch sử (dữ liệu cũ): không có gì để nói.
  expect(claimHistory(claim() as never, now)).toBe("");
  // Đúng ngay sau bài giảng chưa phải tự giải được (giống level()).
  expect(claimHistory(claim([e(12, "check", "correct")]) as never, now)).toContain("Lần cuối tự giải đúng không cần gợi ý: chưa có");
  // Lịch sử ghi không theo thứ tự thời gian (buổi cũ được ghi vào đồ thị muộn): vẫn lấy 5 lần mới nhất theo ngày.
  const late = claimHistory(claim([...[8, 9, 10, 11].map((d) => e(d, "practice", "incorrect", 0, `lỗi ngày ${d}`)), e(12, "practice", "correct"), e(2, "review", "correct")]) as never, now);
  expect(late).toContain("lỗi ngày 8");
  expect(late).toContain("Lần cuối tự giải đúng không cần gợi ý: 1 ngày trước");
  // Ngày theo lịch: hôm qua 8 giờ sáng, giờ là 7 giờ sáng hôm nay → 1 ngày trước, không phải "hôm nay".
  const at = new Date(2026, 11, 12, 8).toISOString();
  expect(claimHistory(claim([{ source: "practice", result: "correct", hintsUsed: 0, at }]) as never, new Date(2026, 11, 13, 7).toISOString())).toContain("1 ngày trước");
  expect(claimHistory(claim([]) as never, now)).toBe("");

  const p = { claimIds: ["c2"], level: 2, solved: 0, attempts: 0, hintsUsed: 0, exHints: 0, exOffTrack: 0, interleave: false, focus: null, ownProblem: null, ownShown: false };
  const ctx = (claims: unknown[]) => ({ session: { events: [], practice: p } as never, profile: null, calibration: { answered: 0, avgConfidence: null, accuracy: null, gap: null }, settings: {} as never, expect: "exercise" as const, now, newId: () => "i", materials: [], practice: { claims: claims as never, premises: [] } });
  expect(coach.prompt(ctx([claim([e(12, "practice", "incorrect", 1, "nhầm dấu")])]))).toContain("# Lịch sử theo mệnh đề");
  expect(coach.prompt(ctx([claim()]))).not.toContain("# Lịch sử theo mệnh đề");
  // Luyện xen kẽ: các bài trước ghi mệnh đề đã luyện, để bài sau đổi sang mệnh đề khác.
  const events = [
    { id: "x1", at: "t", type: "exercise", exerciseKind: "apply", level: 2, markdown: "bài", claimIds: ["c2"] },
    { id: "k1", at: "t", type: "coach", verdict: "solved", hint: "", feedback: "f", solution: null },
  ];
  expect(coach.prompt({ ...ctx([claim()]), session: { events, practice: p } as never })).toMatch(/# Các bài trước\n- \[c2\] vận dụng/);
});

test("the coach's full solution is reviewed before the learner reads it", async () => {
  const t = await setup();
  t.queue.push(exercise());
  let s = await t.orch.createPracticeSession({ subjectId: t.sub.id });
  await t.orch.idle(s.id);
  t.queue.push(respond("gave_up", "", "$(\\sin(x^2))' = \\cos(x^2)$"), (req: EngineRequest) => {
    expect(req).toMatchObject({ role: "reviewer", expect: "review_solution" });
    expect(req.prompt).toContain("Tính đạo hàm của $\\sin(x^2)$.");
    return { ok: false, issues: [{ quote: "\\cos(x^2)", problem: "Thiếu nhân đạo hàm hàm trong $2x$." }], corrected: "$(\\sin(x^2))' = 2x\\cos(x^2)$" };
  });
  await t.orch.submit(s.id, { type: "practice_solution" });
  await t.orch.idle(s.id);
  s = (await t.sessions.load(s.id))!;
  expect(s.events.findLast((e) => e.type === "coach")).toMatchObject({ verdict: "gave_up", solution: "$(\\sin(x^2))' = 2x\\cos(x^2)$", review: { status: "fixed", issues: [{ quote: "\\cos(x^2)" }] } });
});

test("R40-06: re-grading an old exercise changes that exercise's place in the recent window, not the latest opposite result", async () => {
  const t = await setup();
  const ev = async () => (await t.graph.load()).claims.find((c) => c.id === "c2")!.evidence;
  const results = [true, true, false, false, true];
  for (const [i, ok] of results.entries()) await t.orch.recordEvidence(["c2"], ok, `practice:r${i}`, { source: "practice", hintsUsed: 0, at: `2026-12-1${i}T00:00:00.000Z` });
  // Bài r2 được chấm lại thành đúng (thử lại sau lỗi, AI chấm khác): chỉ vị trí của r2 đổi.
  await t.orch.recordEvidence(["c2"], true, "practice:r2", { source: "practice", hintsUsed: 0, at: "2026-12-12T00:00:00.000Z" });
  expect((await ev()).recent!.slice(-5).map(recentOk)).toEqual([true, true, true, false, true]);
});

test("R40-06: a session result written late takes its place by when it was done", async () => {
  const { mergeExtraction } = await import("../server/graph");
  const recent = ["2026-12-11", "2026-12-12", "2026-12-13"].map((d, i) => ({ ok: true, at: `${d}T00:00:00.000Z`, op: `practice:x${i}` }));
  const g = { version: 1 as const, claims: [{ id: "c1", text: "Đạo hàm của x² là 2x", kind: "fact" as const, subjectId: null, sources: [], evidence: { correct: 3, total: 3, recent }, createdAt: "t", updatedAt: "t" }], edges: [] };
  // Buổi ôn làm ngày 10, sai; ghi vào đồ thị muộn.
  const r = mergeExtraction(g, {
    sessionId: "s-old",
    claims: [{ key: "k1", text: "Đạo hàm của x² là 2x", kind: "fact", nodeId: "a", eventId: null, evidence: { correct: 0, total: 1, log: [{ source: "check", hintsUsed: 0, result: "incorrect", at: "2026-12-10T00:00:00.000Z" }] }, note: null }],
    same: [], inferences: [],
  } as never, null, "2026-12-15T00:00:00.000Z", () => "new");
  expect(r.graph.claims[0].evidence.recent!.map(recentOk)).toEqual([false, true, true, true]);
});

test("R40-13: a hint request is not a submitted answer: the coach cannot mark it solved and must give a hint", async () => {
  const t = await setup();
  const ex = { id: "e1", at: "t", type: "exercise", exerciseKind: "apply", level: 2, markdown: "Bài", claimIds: ["c2"] };
  const hint = { id: "a1", at: "t", type: "attempt", text: "", wantHint: true, solution: false };
  const sess = { events: [ex, hint], practice: { claimIds: ["c2"], level: 2, solved: 0, attempts: 0, hintsUsed: 0, exHints: 0, exOffTrack: 0 } };
  const c = { session: sess as never, profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 }, settings: await loadSettings(t.dir), expect: "coach" as const, now: "n", newId: () => "i", materials: [] };
  expect(coach.check(c as never, respond("solved", "gợi ý") as never).join()).toMatch(/solved/);
  expect(coach.check(c as never, respond("progress", "") as never).join()).toMatch(/hint/);
  expect(coach.check(c as never, respond("progress", "Thử đạo hàm hàm hợp") as never)).toEqual([]);
});

test("R40-15: when the practised claims were deleted (through Obsidian), an exercise with no claim ids is accepted and ids of deleted claims are refused", async () => {
  const t = await setup();
  const sess = { events: [], practice: { claimIds: ["c2"], level: 2, solved: 0, attempts: 0, hintsUsed: 0, exHints: 0, exOffTrack: 0 } };
  const c = { session: sess as never, profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 }, settings: await loadSettings(t.dir), expect: "exercise" as const, now: "n", newId: () => "i", materials: [], practice: { claims: [], premises: [] } };
  expect(coach.check(c as never, { action: { ...exercise().action, claimIds: [] } } as never)).toEqual([]);
  expect(coach.check(c as never, exercise() as never).join()).toContain("c2");
});

test("R40-14: a practice session's title does not give away the claims being practised", async () => {
  const t = await setup();
  t.queue.push(exercise());
  const s = await t.orch.createPracticeSession({ subjectId: t.sub.id });
  await t.orch.idle(s.id);
  const g = await t.graph.load();
  for (const id of s.practice!.claimIds) expect(s.title).not.toContain(g.claims.find((c) => c.id === id)!.text.slice(0, 12));
  expect(s.title).toMatch(/^Luyện tập .*: 2 ý$/);
});

test("R40-31: an answer, a solution request or 'next' sent for an exercise that is no longer the current one is refused", async () => {
  const { ConflictError } = await import("../server/orchestrator");
  const t = await setup();
  t.queue.push(exercise());
  const s = await t.orch.createPracticeSession({ subjectId: t.sub.id });
  await t.orch.idle(s.id);
  const cur = (await t.sessions.load(s.id))!.events.findLast((e) => e.type === "exercise")!.id;
  await expect(t.orch.submit(s.id, { type: "practice_attempt", text: "x", wantHint: false, exerciseId: "bai-cu" })).rejects.toBeInstanceOf(ConflictError);
  await expect(t.orch.submit(s.id, { type: "practice_solution", exerciseId: "bai-cu" })).rejects.toBeInstanceOf(ConflictError);
  await expect(t.orch.submit(s.id, { type: "practice_next", exerciseId: "bai-cu" })).rejects.toBeInstanceOf(ConflictError);
  t.queue.push(respond("progress"));
  await t.orch.submit(s.id, { type: "practice_attempt", text: "x", wantHint: false, exerciseId: cur });
  await t.orch.idle(s.id);
  expect((await t.sessions.load(s.id))!.events.at(-1)).toMatchObject({ type: "coach", verdict: "progress" });
});

test("R40b-31: ending practice from a tab that still shows the previous exercise is refused, and the API refuses practice actions that do not say which exercise", async () => {
  const { ConflictError } = await import("../server/orchestrator");
  const t = await setup();
  t.queue.push(exercise());
  const s = await t.orch.createPracticeSession({ subjectId: t.sub.id });
  await t.orch.idle(s.id);
  await expect(t.orch.submit(s.id, { type: "practice_end", exerciseId: "bai-cu" })).rejects.toBeInstanceOf(ConflictError);
  const { createApp } = await import("../server/app");
  const { SessionHub } = await import("../server/hub");
  const app = createApp({ orch: t.orch, dir: t.dir, hub: new SessionHub(), staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) } as never);
  const r = await app.request(`/api/sessions/${s.id}/input`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "practice_end" }) });
  expect(r.status).toBe(409);
});
