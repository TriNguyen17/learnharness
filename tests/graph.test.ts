import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { LEVEL_LABEL, depths, inferencesOf, level, mastery, premisesOf, relatedClaims, removeClaims, wouldCycle, type Claim, type GraphData, recentOk } from "../shared/graph";
import { mergeExtraction, type Extraction } from "../server/graph";
import { extractor } from "../server/agents/extractor";
import { renderClaimNote, claimFileName } from "../server/obsidian";
import { DEFAULT_SETTINGS } from "../server/store/settings";
import { parseHash } from "../web/src/router";
import { answer, choiceQ, makeSession } from "./helpers";
import type { Session } from "../shared/schemas";

const claim = (id: string, text: string, subjectId: string | null = null, o: Partial<Claim> = {}): Claim => ({
  id, text, kind: "concept", subjectId, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", ...o,
});

test("depths gives the longest premise chain; wouldCycle detects a cycle through existing edges", () => {
  const edges = [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "a", to: "c" }];
  const d = depths(["a", "b", "c", "z"], edges);
  expect([d.get("a"), d.get("b"), d.get("c"), d.get("z")]).toEqual([0, 1, 2, 0]);
  expect(wouldCycle(edges, "c", "a")).toBe(true);
  expect(wouldCycle(edges, "a", "c")).toBe(false);
});

test("relatedClaims ranks by shared words without diacritics and prefers the same subject", () => {
  const g: GraphData = { version: 1, claims: [claim("1", "Đạo hàm là độ dốc tức thời", "m"), claim("2", "Đạo hàm của hằng số bằng 0", "x"), claim("3", "Nguyên hàm ngược với đạo hàm", "m"), claim("4", "Python có list comprehension", "p")], edges: [] };
  const r = relatedClaims(g, "dao ham va do doc", "m", 2);
  expect(r.map((c) => c.id)).toEqual(["1", "3"]);
  expect(relatedClaims(g, "lịch sử La Mã", null, 5)).toEqual([]);
});

const ex = (o: Partial<Extraction> = {}): Extraction => ({
  sessionId: "s1",
  claims: [
    { key: "k1", text: "Đạo hàm là giới hạn của tỉ số", kind: "concept", nodeId: "a", eventId: "e1", evidence: { correct: 1, total: 1 } },
    { key: "k2", text: "Đạo hàm là độ dốc tức thời", kind: "fact", nodeId: "b", eventId: "e2", evidence: { correct: 0, total: 1 } },
    { key: "k3", text: "Quy tắc lũy thừa", kind: "procedure", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 } },
  ],
  same: [{ key: "k1", id: "old1" }],
  inferences: [
    { premises: ["k1"], conclusion: "k3" }, { premises: ["k3"], conclusion: "k1" }, { premises: ["k3"], conclusion: "k3" },
    { premises: ["k1"], conclusion: "ghost" }, { premises: ["k1"], conclusion: "k3" }, { premises: ["old2"], conclusion: "k3" },
  ],
  ...o,
});

test("mergeExtraction: same-as links and duplicate text merge into existing claims; edges resolved without cycles, duplicates or unknown ids", () => {
  const g: GraphData = { version: 1, claims: [claim("old1", "Định nghĩa đạo hàm", "m", { evidence: { correct: 2, total: 3 } }), claim("old2", "Đạo hàm là độ dốc tức thời", "m")], edges: [] };
  let n = 0;
  const { graph, added, touched } = mergeExtraction(g, ex(), "m", "2026-12-10T00:00:00.000Z", () => `new${++n}`);
  expect(added).toBe(1);
  expect(touched.sort()).toEqual(["new1", "old1", "old2"]);
  const old1 = graph.claims.find((c) => c.id === "old1")!;
  expect(old1.sources).toEqual([{ sessionId: "s1", nodeId: "a", eventId: "e1", note: null }]);
  expect(old1.evidence).toMatchObject({ correct: 3, total: 4 });
  expect(Object.keys(old1.evidence).sort()).toEqual(["correct", "recent", "total"]);
  expect(old1.evidence.recent!.map(recentOk)).toEqual([true]);
  expect(graph.claims.find((c) => c.id === "old2")!.sources[0].nodeId).toBe("b");
  expect(graph.claims.find((c) => c.id === "new1")).toMatchObject({ text: "Quy tắc lũy thừa", kind: "procedure", subjectId: "m" });
  expect(graph.edges).toEqual([{ from: "old1", to: "new1" }, { from: "old2", to: "new1" }]);
});

test("a later session that checks an existing claim counts as one recent check, so a review can change its mastery", () => {
  const recent = [false, true, true];
  const g: GraphData = { version: 1, claims: [claim("old1", "Định nghĩa đạo hàm", "m", { evidence: { correct: 2, total: 3, recent } })], edges: [] };
  expect(mastery(g.claims[0])).toBe("shaky");
  const x: Extraction = { sessionId: "r1", claims: [{ key: "k", text: "Định nghĩa đạo hàm", kind: "concept", nodeId: "a", eventId: null, evidence: { correct: 2, total: 2 } }], same: [], inferences: [] };
  const { graph } = mergeExtraction(g, x, "m", "2026-12-10T00:00:00.000Z", () => "new");
  const c = graph.claims[0];
  expect(c.evidence).toMatchObject({ correct: 4, total: 5 });
  expect(c.evidence.recent!.map(recentOk)).toEqual([false, true, true, true]);
  expect(mastery(c)).toBe("solid");
  expect(recent).toEqual([false, true, true]);
  // Bước không có câu kiểm tra nào thì không thêm lần kiểm tra.
  const none = mergeExtraction(graph, { ...x, claims: [{ ...x.claims[0], evidence: { correct: 0, total: 0 } }] }, "m", "2026-12-11T00:00:00.000Z", () => "new");
  expect(none.graph.claims[0].evidence.recent!.map(recentOk)).toEqual([false, true, true, true]);
});

function learned(): Session {
  return makeSession({
    id: "s1", title: "Đạo hàm", goal: "Hiểu đạo hàm", phase: "done", currentNodeId: null, completedNodeIds: ["a"],
    plan: { message: "", bigPicture: "", metalearning: { why: "", concepts: [], facts: [], procedures: [], how: "" }, nodes: [{ id: "a", title: "Độ dốc", summary: "", dependsOn: [] }] },
    events: [
      { id: "ex1", at: "t", type: "explanation", nodeId: "a", markdown: "…", isRepair: false, stepSummary: "Độ dốc là tỉ số thay đổi", method: null },
      { id: "q1", at: "t", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "c1", prompt: "Độ dốc của y=2x?" }) },
      { id: "a1", at: "t", type: "answer", answer: answer({ questionId: "c1", choiceIndex: 0, confidence: 80 }), correct: true },
      { id: "f1", at: "t", type: "finish", feedback: "ok", gaps: ["giới hạn"], nextSteps: [] },
    ],
  });
}

const ctx = (session: Session, related: Claim[] = []) => ({
  session, profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 }, settings: DEFAULT_SETTINGS,
  expect: "extract" as const, now: "2026-12-10T00:00:00.000Z", newId: () => "n", materials: [], related,
});

test("extractor prompt lists learned steps and existing claim ids; check rejects unknown node, unknown same-as id and dangling edges", () => {
  const c = ctx(learned(), [claim("old1", "Định nghĩa đạo hàm")]);
  const p = extractor.prompt(c);
  expect(p).toContain("Độ dốc là tỉ số thay đổi");
  expect(p).toContain("[old1] Định nghĩa đạo hàm");
  expect(p).toContain("Độ dốc của y=2x? → đúng");
  const ok = { claims: [{ key: "k1", text: "Độ dốc", kind: "concept", nodeId: "a" }], same: [{ key: "k1", id: "old1" }], inferences: [] };
  expect(extractor.check(c, ok as never)).toEqual([]);
  expect(extractor.check(c, { ...ok, claims: [{ ...ok.claims[0], nodeId: "zz" }] } as never).join()).toContain("zz");
  expect(extractor.check(c, { ...ok, same: [{ key: "k1", id: "nope" }] } as never).join()).toContain("nope");
  expect(extractor.check(c, { ...ok, inferences: [{ premises: ["k1"], conclusion: "k9" }] } as never).join()).toContain("k9");
});

test("extractor apply stamps graphedAt and returns an extraction with the step's explanation event and check evidence", () => {
  const r = extractor.apply(ctx(learned()), { claims: [{ key: "k1", text: "Độ dốc", kind: "concept", nodeId: "a" }], same: [], inferences: [] });
  expect(r.session.graphedAt).toBe("2026-12-10T00:00:00.000Z");
  expect(r.next).toBeNull();
  expect(r.extraction?.claims[0]).toMatchObject({ eventId: "ex1", evidence: { correct: 1, total: 1 } });
});

test("claim notes link premises, conclusions and the source session note, and keep the learner's notes", () => {
  const g: GraphData = { version: 1, claims: [claim("aaaaaa1", "Giới hạn"), claim("bbbbbb2", "Đạo hàm", null, { sources: [{ sessionId: "s1", nodeId: "a", eventId: "e" }] }), claim("cccccc3", "Quy tắc lũy thừa")], edges: [{ from: "aaaaaa1", to: "bbbbbb2" }, { from: "bbbbbb2", to: "cccccc3" }] };
  const note = renderClaimNote(g.claims[1], g, new Map([["s1", { title: "Buổi đạo hàm", createdAt: "2026-12-10T00:00:00.000Z" }]]), "x\n## Ghi chú của tôi\nnhớ kỹ");
  expect(note).toContain("lh_managed: true");
  expect(note).toContain(`[[${claimFileName(g.claims[0]).slice(0, -3)}]]`);
  expect(note).toContain(`[[${claimFileName(g.claims[2]).slice(0, -3)}]]`);
  expect(note).toContain("[[2026-12-10 - Buổi đạo hàm (s1)]]");
  expect(note).toContain("## Ghi chú của tôi\nnhớ kỹ");
  expect(claimFileName(claim("abcdef99", 'Câu "khó"?'))).toBe("Câu -khó-- (abcdef).md");
});

test("parseHash reads the event anchor for sessions and the graph route with a selected claim", () => {
  expect(parseHash("#/s/abc?e=ev1")).toEqual({ name: "session", id: "abc", eventId: "ev1" });
  expect(parseHash("#/s/abc")).toEqual({ name: "session", id: "abc", eventId: null });
  expect(parseHash("#/graph")).toEqual({ name: "graph", claimId: null });
  expect(parseHash("#/graph?c=k1")).toEqual({ name: "graph", claimId: "k1" });
});

void mkdtemp; void readdir; void readFile; void tmpdir; void join;

test("mastery uses the last 5 post-session checks once there are at least 3, otherwise all checks", () => {
  const ev = (correct: number, total: number, recent: boolean[] = []) => ({ evidence: { correct, total, recent } });
  expect(mastery(ev(0, 0))).toBe("untested");
  expect(mastery(ev(1, 4))).toBe("shaky");
  // Sai nhiều lúc mới học, nhưng 4/5 lần ôn gần nhất đúng: đã vững.
  expect(mastery(ev(5, 12, [false, true, true, true, true, false, true, true]))).toBe("solid");
  // Tổng thì cao, nhưng các lần ôn gần đây toàn quên: chưa chắc.
  expect(mastery(ev(20, 22, [true, false, false, false]))).toBe("shaky");
  // Mới 2 lần ôn: vẫn dùng tổng.
  expect(mastery(ev(8, 10, [false, false]))).toBe("solid");
});

test("inferencesOf groups edges sharing inf into one multi-premise step; premisesOf lists each premise once", () => {
  const edges = [{ from: "a", to: "c", inf: "i1" }, { from: "b", to: "c", inf: "i1" }, { from: "a", to: "c" }, { from: "c", to: "d" }];
  expect(inferencesOf(edges)).toEqual([
    { id: "i1", premises: ["a", "b"], conclusion: "c" },
    { id: "a>c", premises: ["a"], conclusion: "c" },
    { id: "c>d", premises: ["c"], conclusion: "d" },
  ]);
  expect(premisesOf(edges, "c")).toEqual(["a", "b"]);
});

test("mergeExtraction keeps A ∧ B ⟹ C as one step, skips a repeated step, and drops a whole step that has an unknown premise or would make a cycle", () => {
  const g: GraphData = { version: 1, claims: [claim("old1", "Ma trận trọng số tách các hàng")], edges: [] };
  let n = 0;
  const x: Extraction = {
    sessionId: "s1", same: [],
    claims: [
      { key: "k1", text: "Trộn token", kind: "concept", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 } },
      { key: "k2", text: "Chọn theo đầu vào", kind: "concept", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 } },
      { key: "k3", text: "Attention là định tuyến theo đầu vào", kind: "concept", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 } },
    ],
    inferences: [
      { premises: ["k1", "k2"], conclusion: "k3" },
      { premises: ["k2", "k1"], conclusion: "k3" },
      { premises: ["old1", "ghost"], conclusion: "k3" },
      { premises: ["k3", "old1"], conclusion: "k1" },
      { premises: ["old1"], conclusion: "k1" },
    ],
  };
  const { graph } = mergeExtraction(g, x, null, "t", () => `id${++n}`);
  const [k1, k2, k3] = ["id1", "id2", "id3"];
  expect(inferencesOf(graph.edges)).toEqual([
    { id: "id4", premises: [k1, k2], conclusion: k3 },
    { id: `old1>${k1}`, premises: ["old1"], conclusion: k1 },
  ]);
});

test("parseHash knows the overview page", () => {
  expect(parseHash("#/overview")).toEqual({ name: "overview" });
});

test("removeClaims drops a whole reasoning step when one of its premises goes, so A ∧ B ⟹ C never becomes B ⟹ C", () => {
  const mk = (id: string) => ({ id, text: id, kind: "concept" as const, subjectId: null, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" });
  const g: GraphData = {
    version: 1,
    claims: ["A", "B", "C", "D", "E", "F", "G", "H"].map(mk),
    edges: [
      { from: "A", to: "C", inf: "i1" }, { from: "B", to: "C", inf: "i1" },
      { from: "D", to: "C" },
      { from: "E", to: "H", inf: "i2" }, { from: "F", to: "H", inf: "i2" }, { from: "G", to: "H", inf: "i2" },
      { from: "B", to: "G" },
    ],
  };
  const r = removeClaims(g, new Set(["A", "F"]));
  expect(r.claims.map((c) => c.id)).toEqual(["B", "C", "D", "E", "G", "H"]);
  expect(r.edges).toEqual([{ from: "D", to: "C" }, { from: "B", to: "G" }]);
  expect(inferencesOf(r.edges).map((x) => `${x.premises.join("∧")}>${x.conclusion}`)).toEqual(["D>C", "B>G"]);
  expect([...r.touched].sort()).toEqual(["B", "C", "E", "G", "H"]);
});

const threeNodes = { message: "", bigPicture: "", metalearning: { why: "", concepts: [], facts: [], procedures: [], how: "" }, nodes: [
  { id: "a", title: "A", summary: "", dependsOn: [] }, { id: "b", title: "B", summary: "", dependsOn: ["a"] }, { id: "c", title: "C", summary: "", dependsOn: ["b"] },
] };
const ev = {
  ex: (id: string, nodeId: string) => ({ id, at: "t", type: "explanation" as const, nodeId, markdown: "…", isRepair: false, stepSummary: `Học ${nodeId}`, method: null }),
  q: (id: string, nodeId: string, qid: string, role: "check" | "predict" = "check") => ({ id, at: "t", type: "question" as const, role, nodeId, dimension: null, question: choiceQ({ id: qid }) }),
  a: (id: string, qid: string, correct: boolean) => ({ id, at: "t", type: "answer" as const, answer: answer({ questionId: qid, choiceIndex: 1, confidence: 80 }), correct }),
};

test("a mid-lesson extraction only accepts claims of the steps it covers, not of the step in progress or steps not yet taught", () => {
  const s = makeSession({
    id: "s1", phase: "teach", currentNodeId: "b", completedNodeIds: ["a"], plan: threeNodes,
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.q("pb", "b", "pb1", "predict"), ev.a("apb", "pb1", true), ev.ex("eb", "b"), ev.q("qb", "b", "cb")],
  });
  const out = (nodeId: string | null) => ({ claims: [{ key: "k1", text: "Mệnh đề", kind: "concept", nodeId }], same: [], inferences: [] });
  expect(extractor.check(ctx(s), out("a") as never)).toEqual([]);
  // Giữa buổi chưa có tổng kết: mệnh đề không thuộc bước nào cũng bị từ chối.
  expect(extractor.check(ctx(s), out(null) as never).join()).toContain("nodeId");
  expect(extractor.check(ctx(s), out("b") as never).join()).toContain("b");
  expect(extractor.check(ctx(s), out("c") as never).join()).toContain("c");
});

test("a step with graded check answers needs a claim of its own, or its results would reach no claim in the graph", () => {
  const s = makeSession({
    id: "s1", phase: "done", currentNodeId: null, completedNodeIds: ["a", "b"], plan: threeNodes,
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.ex("eb", "b"), ev.q("qb", "b", "cb"), ev.a("ab", "cb", false)],
  });
  const out = (...nodes: string[]) => ({ claims: nodes.map((nodeId, i) => ({ key: `k${i}`, text: `Mệnh đề ${nodeId}`, kind: "concept", nodeId })), same: [], inferences: [] });
  expect(extractor.check(ctx(s), out("a") as never).join()).toMatch(/Bước b có câu kiểm tra/);
  expect(extractor.check(ctx(s), out("a", "b") as never)).toEqual([]);
  // Mệnh đề của bước b đã ghi từ trước (cùng buổi, cùng bước): kết quả của b cộng vào đó, không cần mệnh đề mới.
  const written = claim("w1", "Mệnh đề b đã ghi", null, { sources: [{ sessionId: "s1", nodeId: "b", eventId: null }] });
  expect(extractor.check(ctx(s, [written]), out("a") as never)).toEqual([]);
});

test("an old mark left in the middle of a step still counts that step's check, on the claims already written for it", () => {
  // Bản trước ghi giữa buổi lúc câu kiểm tra b đang chờ: mốc nằm ngay tại câu hỏi đó, câu trả lời nằm sau mốc.
  const s = makeSession({
    id: "s1", phase: "done", currentNodeId: null, completedNodeIds: ["a", "b", "c"], plan: threeNodes, graphedThrough: "qb",
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.ex("eb", "b"), ev.q("qb", "b", "cb"), ev.a("ab", "cb", true),
      ev.ex("ec", "c"), ev.q("qc", "c", "cc"), ev.a("ac", "cc", false)],
  });
  const r = extractor.apply(ctx(s), { claims: [{ key: "k1", text: "Mệnh đề C", kind: "fact", nodeId: "c" }], same: [], inferences: [] });
  expect(r.extraction?.claims[0]).toMatchObject({ nodeId: "c", eventId: "ec", evidence: { correct: 0, total: 1 } });
  expect(r.extraction?.nodeEvidence).toMatchObject([{ nodeId: "b", correct: 1, total: 1 }, { nodeId: "c", correct: 0, total: 1 }]);
  const g: GraphData = { version: 1, claims: [claim("x", "Mệnh đề B đã ghi", null, { sources: [{ sessionId: "s1", nodeId: "b", eventId: "eb", note: null }] })], edges: [] };
  const m = mergeExtraction(g, r.extraction!, null, "now", () => "new");
  expect(m.graph.claims.find((c) => c.id === "x")!.evidence).toMatchObject({ correct: 1, total: 1 });
  expect(m.touched).toContain("x");
});

test("an old mark in the middle of a step with no claim yet: the extractor must and may write that step's claim (Codex P9)", () => {
  // Mốc của bản cũ nằm tại câu kiểm tra b; lần ghi trước chưa tạo mệnh đề nào cho b; người học trả lời sai b rồi học c.
  const s = makeSession({
    id: "s1", phase: "done", currentNodeId: null, completedNodeIds: ["a", "b", "c"], plan: threeNodes, graphedThrough: "qb",
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.ex("eb", "b"), ev.q("qb", "b", "cb"), ev.a("ab", "cb", false),
      ev.ex("ec", "c"), ev.q("qc", "c", "cc"), ev.a("ac", "cc", true)],
  });
  const writtenA = claim("wa", "Mệnh đề a đã ghi", null, { sources: [{ sessionId: "s1", nodeId: "a", eventId: "ea" }] });
  const c = ctx(s, [writtenA]);
  const onlyC = { claims: [{ key: "k1", text: "Mệnh đề C", kind: "fact" as const, nodeId: "c" }], same: [], inferences: [] };
  expect(extractor.check(c, onlyC as never).join()).toContain("Bước b");
  const withB = { ...onlyC, claims: [...onlyC.claims, { key: "k2", text: "Mệnh đề B", kind: "fact" as const, nodeId: "b" }] };
  expect(extractor.check(c, withB as never)).toEqual([]);
  expect(extractor.prompt(c)).toMatch(/- b: /);
  expect(extractor.apply(c, withB as never).extraction?.claims[1]).toMatchObject({ nodeId: "b", eventId: "eb", evidence: { correct: 0, total: 1 } });
});

test("a claim for an answer-only step does not stand in for a new lecture: the new lecture still needs its own claim", () => {
  // Mốc bản cũ tại câu kiểm tra b (chưa có mệnh đề b); trong phần ghi có câu trả lời của b và bài giảng mới của c.
  const s = makeSession({
    id: "s1", phase: "done", currentNodeId: null, completedNodeIds: ["a", "b", "c"], plan: threeNodes, graphedThrough: "qb",
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.ex("eb", "b"), ev.q("qb", "b", "cb"), ev.a("ab", "cb", false),
      ev.ex("ec", "c"), ev.q("qc", "c", "cc"), ev.a("ac", "cc", true)],
  });
  const c = ctx(s, [claim("wa", "Mệnh đề a đã ghi", null, { sources: [{ sessionId: "s1", nodeId: "a", eventId: "ea" }] })]);
  const onlyB = { claims: [{ key: "k2", text: "Mệnh đề B", kind: "fact" as const, nodeId: "b" }], same: [], inferences: [] };
  expect(extractor.check(c, onlyB as never).join()).toContain("bước có bài giảng");
  const both = { ...onlyB, claims: [...onlyB.claims, { key: "k3", text: "Mệnh đề C", kind: "fact" as const, nodeId: "c" }] };
  expect(extractor.check(c, both as never)).toEqual([]);
});

test("after everything was written mid-lesson, the closing extraction may add no new claim", () => {
  const s = makeSession({ id: "s1", phase: "done", currentNodeId: null, completedNodeIds: ["a"], plan: threeNodes, graphedThrough: "aa",
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), { id: "f1", at: "t", type: "finish", feedback: "Làm tốt", gaps: [], nextSteps: [] }] });
  expect(extractor.check(ctx(s), { claims: [], same: [], inferences: [] } as never)).toEqual([]);
  expect(extractor.check(ctx(learned()), { claims: [], same: [], inferences: [] } as never).length).toBeGreaterThan(0);
});

test("the demo extractor only returns claims of the steps listed in its prompt", async () => {
  const { demoResponder } = await import("../server/engines/demo");
  const req = (prompt: string) => ({ role: "extractor", expect: "extract", prompt, system: "", schema: {}, model: null, effort: null, signal: new AbortController().signal, meta: { sessionId: "s", goalType: "deep", currentNodeId: null, nextNodeId: null } });
  const out = demoResponder(req("# Các bước đã học (id: tiêu đề — tóm tắt bài giảng)\n- n1: Độ dốc — Học n1\n") as never) as { claims: { key: string; nodeId: string | null }[]; inferences: { premises: string[]; conclusion: string }[] };
  expect(out.claims.map((c) => c.nodeId)).toEqual(["n1"]);
  expect(out.inferences).toEqual([]);
  const all = demoResponder(req("# Các bước đã học\n- n1: A — a\n- n2: B — b\n- n3: C — c\n") as never) as { claims: unknown[] };
  expect(all.claims).toHaveLength(4);
});

test("the closing extraction must still return claims while new lessons are left, even after a mid-lesson write", () => {
  const s = makeSession({ id: "s1", phase: "done", currentNodeId: null, completedNodeIds: ["a", "b"], plan: threeNodes, graphedThrough: "aa",
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.ex("eb", "b"), ev.q("qb", "b", "cb"), ev.a("ab", "cb", true)] });
  expect(extractor.check(ctx(s), { claims: [], same: [], inferences: [] } as never).length).toBeGreaterThan(0);
});

test("a claim with no step (nodeId null) is only accepted when the part being written has the closing summary", () => {
  const mid = makeSession({ id: "s1", phase: "teach", currentNodeId: "b", completedNodeIds: ["a"], plan: threeNodes,
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.q("pb", "b", "pb1", "predict")] });
  const out = { claims: [{ key: "k1", text: "Đạo hàm của x² là 2x", kind: "fact", nodeId: null }], same: [], inferences: [] };
  expect(extractor.check(ctx(mid), out as never).join()).toContain("nodeId");
  // Có tổng kết: mệnh đề không thuộc bước nào được nhận, đi kèm mệnh đề của bước đã học.
  const both = { ...out, claims: [...out.claims, { key: "k2", text: "Độ dốc là tỉ số thay đổi", kind: "concept", nodeId: "a" }] };
  expect(extractor.check(ctx(learned()), both as never)).toEqual([]);
});

test("an old step's claims also get the check result when the step was taught again and new claims were written for it", () => {
  const s = makeSession({
    id: "s1", phase: "done", currentNodeId: null, completedNodeIds: ["a", "b"], plan: threeNodes, graphedThrough: "qb",
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.ex("eb", "b"), ev.q("qb", "b", "cb"), ev.a("ab", "cb", false),
      { ...ev.ex("eb2", "b"), isRepair: true }, ev.q("qb2", "b", "cb2"), ev.a("ab2", "cb2", true)],
  });
  const r = extractor.apply(ctx(s), { claims: [{ key: "k1", text: "Mệnh đề B mới", kind: "fact", nodeId: "b" }], same: [], inferences: [] });
  const g: GraphData = { version: 1, claims: [claim("x", "Mệnh đề B đã ghi", null, { sources: [{ sessionId: "s1", nodeId: "b", eventId: "eb", note: null }] })], edges: [] };
  const m = mergeExtraction(g, r.extraction!, null, "now", () => "new");
  expect(m.graph.claims.find((c) => c.id === "x")!.evidence).toMatchObject({ correct: 1, total: 2 });
  expect(m.graph.claims.find((c) => c.id === "new")!.evidence).toMatchObject({ correct: 1, total: 2 });
});

test("claims are merged by text only when they say the same thing: letter case and Vietnamese accents count, spacing does not", () => {
  const ex = (texts: string[]): Extraction => ({ sessionId: "s1", claims: texts.map((text, i) => ({ key: `k${i}`, text, kind: "concept", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 } })), same: [], inferences: [] });
  let n = 0;
  const id = () => `n${++n}`;
  const g0: GraphData = { version: 1, claims: [claim("A1", "$A$ là ma trận khả nghịch"), claim("M1", "Tốc độ của ma sát")], edges: [] };
  const r = mergeExtraction(g0, ex(["$a$ là ma trận khả nghịch", "Tốc độ của má sát", "$A$  là ma trận khả nghịch", "Tốc độ  của ma sát "]), null, "now", id);
  expect(r.graph.claims.map((c) => c.text)).toEqual(["$A$ là ma trận khả nghịch", "Tốc độ của ma sát", "$a$ là ma trận khả nghịch", "Tốc độ của má sát"]);
  expect(r.added).toBe(2);
  // Ký hiệu viết thẳng không qua LaTeX: khác hoa/thường là khác ý (trùng ý thật thì AI đánh dấu qua same).
  const g1: GraphData = { version: 1, claims: [claim("B1", "Ký hiệu của bit là b"), claim("A2", "A là ma trận vuông")], edges: [] };
  expect(mergeExtraction(g1, ex(["Ký hiệu của bit là B", "a là ma trận vuông"]), null, "now", id).added).toBe(2);
});

test("the demo extractor reads steps only from its steps section and links new claims to claims written before", async () => {
  const { demoResponder } = await import("../server/engines/demo");
  const req = (prompt: string) => ({ role: "extractor", expect: "extract", prompt, system: "", schema: {}, model: null, effort: null, signal: new AbortController().signal, meta: { sessionId: "s", goalType: "deep", currentNodeId: null, nextNodeId: null } });
  const prompt = [
    "# Buổi học\nMục tiêu: học đạo hàm\n- n3: dòng này nằm trong mục tiêu, không phải bước",
    "# Các bước đã học (id: tiêu đề — tóm tắt bài giảng)\n- n2: Độ dốc tại một điểm — Học n2",
    "# Mệnh đề đã có trong đồ thị (id trong ngoặc vuông)\n- [x1] Độ dốc của đường thẳng là tỉ số giữa độ thay đổi của y và độ thay đổi của x. (chưa kiểm)",
  ].join("\n\n");
  const out = demoResponder(req(prompt) as never) as { claims: { key: string; nodeId: string }[]; inferences: { premises: string[]; conclusion: string }[] };
  expect(out.claims.map((c) => c.nodeId)).toEqual(["n2"]);
  expect(out.inferences).toEqual([{ premises: ["x1"], conclusion: "k2" }]);
  // Mục tiêu người học viết có một dòng tiêu đề trùng tên mục: vẫn đọc đúng mục do extractor dựng (nằm sau mục tiêu).
  const goal = "# Buổi học\nMục tiêu: ôn\n# Các bước đã học\n- n9: ghi chú riêng của tôi";
  const g2 = demoResponder(req([goal, ...prompt.split("\n\n").slice(1)].join("\n\n")) as never) as { claims: { nodeId: string }[] };
  expect(g2.claims.map((c) => c.nodeId)).toEqual(["n2"]);
});

test("mergeExtraction keeps the graph's record of applied writes (importing a note used to drop it, so a retried session write counted twice)", () => {
  const g: GraphData = { version: 1, claims: [], edges: [], notes: {}, ops: ["s1:e1-e9"] };
  const ex: Extraction = { sessionId: null, claims: [{ key: "k1", text: "Mệnh đề mới", kind: "concept", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 } }], same: [], inferences: [] };
  expect(mergeExtraction(g, ex, null, "2026-12-10T00:00:00.000Z", () => "c1").graph.ops).toEqual(["s1:e1-e9"]);
});

test("while new lessons are left to write, a result with only summary claims (no claim of a written step) is refused", () => {
  // Đã ghi bước a giữa buổi; học b, c rồi kết thúc: phần ghi lần này có bài giảng b, c.
  const s = makeSession({ id: "s1", phase: "done", currentNodeId: null, completedNodeIds: ["a", "b", "c"], plan: threeNodes, graphedThrough: "aa",
    events: [ev.ex("ea", "a"), ev.q("qa", "a", "ca"), ev.a("aa", "ca", true), ev.ex("eb", "b"), ev.ex("ec", "c"), { id: "f1", at: "t", type: "finish", feedback: "Làm tốt", gaps: [], nextSteps: [] }] });
  const out = (nodeId: string | null) => ({ claims: [{ key: "k1", text: "Mệnh đề", kind: "concept", nodeId }], same: [], inferences: [] });
  expect(extractor.check(ctx(s), out(null) as never).join()).toContain("bước");
  expect(extractor.check(ctx(s), out("b") as never)).toEqual([]);
  // Buổi không có lộ trình và chưa có tổng kết: không có chỗ cho mệnh đề không thuộc bước nào.
  const noPlan = makeSession({ id: "s2", phase: "teach", plan: null, events: [ev.ex("ex", "a")] });
  expect(extractor.check(ctx(noPlan), out(null) as never).join()).toContain("nodeId: null");
});

test("one extraction counts each step's check once per claim: a new claim of another step marked same as an old claim keeps both, two keys with one text count once", () => {
  const src = (nodeId: string) => ({ sessionId: "s1", nodeId, eventId: null, note: null });
  // X là mệnh đề cũ của bước b; lần này câu kiểm tra b sai, câu kiểm tra c đúng, và mệnh đề mới của c được đánh dấu trùng X.
  const g: GraphData = { version: 1, claims: [claim("X", "Mệnh đề X", null, { sources: [src("b")] })], edges: [] };
  const sameX: Extraction = {
    sessionId: "s1", same: [{ key: "k1", id: "X" }], inferences: [],
    claims: [{ key: "k1", text: "Mệnh đề X nói cách khác", kind: "concept", nodeId: "c", eventId: null, evidence: { correct: 1, total: 1 } }],
    nodeEvidence: [{ nodeId: "b", correct: 0, total: 1 }, { nodeId: "c", correct: 1, total: 1 }],
  };
  expect(mergeExtraction(g, sameX, null, "now", () => "new").graph.claims.find((c) => c.id === "X")!.evidence).toMatchObject({ correct: 1, total: 2 });
  // Hai key khác nhau, cùng câu, cùng bước: một câu kiểm tra chỉ tính một lần, một nguồn.
  const twice: Extraction = {
    sessionId: "s1", same: [], inferences: [],
    claims: ["k1", "k2"].map((key) => ({ key, text: "Mệnh đề Y", kind: "concept" as const, nodeId: "n2", eventId: null, evidence: { correct: 1, total: 1 } })),
  };
  const y = mergeExtraction({ version: 1, claims: [], edges: [] }, twice, null, "now", () => "Y").graph.claims;
  expect(y).toHaveLength(1);
  expect(y[0].evidence).toMatchObject({ correct: 1, total: 1 });
  expect(y[0].sources).toHaveLength(1);
});

test("importing two notes that both state a claim keeps both notes as sources", () => {
  const ex: Extraction = {
    sessionId: null, same: [], inferences: [],
    claims: [
      { key: "k1", text: "Vận tốc là đạo hàm của vị trí", kind: "concept", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 }, note: "Lý.md" },
      { key: "k2", text: "Vận tốc là đạo hàm của vị trí", kind: "concept", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 }, note: "Ôn tập.md" },
    ],
  };
  const c = mergeExtraction({ version: 1, claims: [], edges: [] }, ex, null, "now", () => "v").graph.claims;
  expect(c).toHaveLength(1);
  expect(c[0].sources.map((s) => s.note)).toEqual(["Lý.md", "Ôn tập.md"]);
});

test("a new reasoning step between two existing claims marks both as touched, so their notes are rewritten", () => {
  const g: GraphData = { version: 1, claims: [claim("A", "Mệnh đề A"), claim("B", "Mệnh đề B")], edges: [] };
  const r = mergeExtraction(g, { sessionId: null, claims: [], same: [], inferences: [{ premises: ["A"], conclusion: "B" }] }, null, "now", () => "x");
  expect(r.graph.edges).toEqual([{ from: "A", to: "B" }]);
  expect([...r.touched].sort()).toEqual(["A", "B"]);
});

test("claim keys keep letter case everywhere: MW and mW are different units", () => {
  const ex = (text: string): Extraction => ({ sessionId: null, same: [], inferences: [], claims: [{ key: "k", text, kind: "concept", nodeId: null, eventId: null, evidence: { correct: 0, total: 0 } }] });
  const g: GraphData = { version: 1, claims: [claim("M", "MW là đơn vị công suất")], edges: [] };
  expect(mergeExtraction(g, ex("mW là đơn vị công suất"), null, "now", () => "n").added).toBe(1);
  expect(mergeExtraction(g, ex("MW  là đơn vị công suất "), null, "now", () => "n").added).toBe(0);
});

test("level tells how the learner showed a claim: right after learning, on their own, or still after days", () => {
  const made = "2026-12-01T00:00:00.000Z";
  const e = (source: "check" | "practice" | "review", result: "correct" | "partial" | "incorrect", day: number, hintsUsed = 0) =>
    ({ source, result, hintsUsed, at: `2026-12-${String(day).padStart(2, "0")}T09:00:00.000Z` });
  const c = (log: ReturnType<typeof e>[], correct = log.filter((x) => x.result === "correct").length, total = log.length) =>
    claim("x", "X", null, { createdAt: made, evidence: { correct, total, log } });
  expect(level(claim("x", "X"))).toBe("untested");
  expect(level(c([e("check", "correct", 1)]))).toBe("right_after");
  // Giải được nhưng có dùng gợi ý: chưa tính là tự giải.
  expect(level(c([e("check", "correct", 1), e("practice", "correct", 1, 2)]))).toBe("right_after");
  expect(level(c([e("check", "correct", 1), e("practice", "correct", 1)]))).toBe("on_own");
  // Đúng không cần gợi ý sau ít nhất 3 ngày kể từ lần học đầu: nhớ lâu.
  expect(level(c([e("check", "correct", 1), e("review", "correct", 3)]))).toBe("right_after");
  expect(level(c([e("check", "correct", 1), e("review", "correct", 4)]))).toBe("lasting");
  expect(level(c([e("check", "correct", 1), e("practice", "correct", 5)]))).toBe("lasting");
  // Sai nhiều thì vẫn là chưa chắc, dù từng tự giải được.
  expect(level(c([e("practice", "correct", 1), e("check", "incorrect", 2), e("check", "partial", 2)]))).toBe("shaky");
  // Dữ liệu cũ không có lịch sử: giữ nhãn cũ.
  expect(level(claim("x", "X", null, { evidence: { correct: 3, total: 3 } }))).toBe("solid");
  expect(LEVEL_LABEL.lasting).toBe("nhớ lâu");
});

test("check results reach the graph with their source and level, and the log keeps only the latest entries", () => {
  const entry = (i: number) => ({ source: "check" as const, result: "partial" as const, hintsUsed: 0, at: `2026-12-10T00:00:${String(i % 60).padStart(2, "0")}.000Z` });
  const old = Array.from({ length: 50 }, (_, i) => entry(i));
  const g: GraphData = { version: 1, claims: [claim("old1", "Định nghĩa đạo hàm", "m", { sources: [{ sessionId: "s1", nodeId: "a", eventId: null }], evidence: { correct: 0, total: 50, log: old } })], edges: [] };
  const review = { source: "review" as const, result: "correct" as const, hintsUsed: 0, at: "2026-12-11T00:00:00.000Z" };
  const x: Extraction = { sessionId: "r1", claims: [{ key: "k", text: "Định nghĩa đạo hàm", kind: "concept", nodeId: "a", eventId: null, evidence: { correct: 1, total: 1, log: [review] } }], same: [], inferences: [] };
  const merged = mergeExtraction(g, x, "m", "2026-12-11T00:00:00.000Z", () => "new").graph.claims[0].evidence.log!;
  expect(merged).toHaveLength(50);
  expect(merged.at(-1)).toEqual(review);
  expect(old).toHaveLength(50);
  // Bước đã ghi từ trước: kết quả câu kiểm tra của bước đó (nodeEvidence) cũng vào lịch sử.
  const again = mergeExtraction(g, { sessionId: "s1", claims: [], same: [], inferences: [], nodeEvidence: [{ nodeId: "a", correct: 1, total: 1, log: [review] }] }, "m", "2026-12-11T00:00:00.000Z", () => "new");
  expect(again.graph.claims[0].evidence.log!.at(-1)).toEqual(review);
});

test("the extractor logs each check answer: partial stays partial, and a check right after re-teaching in a review session is still a check, so it never makes a claim lasting", () => {
  const s = (reviewOf: string | null): Session => makeSession({
    phase: "teach", currentNodeId: "b", reviewOf,
    plan: { message: "m", bigPicture: "b", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes: [{ id: "a", title: "A", summary: "a", dependsOn: [] }, { id: "b", title: "B", summary: "b", dependsOn: ["a"] }] },
    events: [
      { id: "e1", at: "2026-12-10T08:00:00.000Z", type: "explanation", nodeId: "a", markdown: "m", isRepair: false, stepSummary: "s", method: null, review: null },
      { id: "q1", at: "2026-12-10T08:00:00.000Z", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "c1" }) },
      { id: "a1", at: "2026-12-10T08:01:00.000Z", type: "answer", answer: answer({ questionId: "c1", choiceIndex: 1 }), correct: false, assessment: { verdict: "partial", misconception: "m" } },
      { id: "q2", at: "2026-12-10T08:02:00.000Z", type: "question", role: "check", nodeId: "a", dimension: null, question: choiceQ({ id: "c2" }) },
      { id: "a2", at: "2026-12-10T08:03:00.000Z", type: "answer", answer: answer({ questionId: "c2", choiceIndex: 0 }), correct: true },
      { id: "x", at: "2026-12-10T08:04:00.000Z", type: "advance", completedNodeId: "a", feedback: "f", nextNodeId: "b" },
    ] as Session["events"],
  });
  const out = { claims: [{ key: "k", text: "Ý A", kind: "concept" as const, nodeId: "a" }], same: [], inferences: [] };
  const ctx = (reviewOf: string | null) => ({ session: s(reviewOf), profile: null, calibration: { answered: 0, avgConfidence: 0, accuracy: 0, gap: 0 }, settings: DEFAULT_SETTINGS, expect: "extract" as const, now: "n", newId: () => "i", materials: [] });
  const logOf = (reviewOf: string | null) => extractor.apply(ctx(reviewOf) as never, out as never).extraction!.claims[0].evidence.log;
  expect(logOf(null)).toEqual([
    { source: "check", result: "partial", hintsUsed: 0, at: "2026-12-10T08:01:00.000Z", mistake: "m" },
    { source: "check", result: "correct", hintsUsed: 0, at: "2026-12-10T08:03:00.000Z" },
  ]);
  const inReview = logOf("old")!;
  expect(inReview.map((e) => e.source)).toEqual(["check", "check"]);
  // Học từ 5 ngày trước: câu kiểm tra vừa được giảng lại trong buổi ôn không phải lần nhớ lại, nên chưa là "nhớ lâu".
  expect(level({ createdAt: "2026-12-05T00:00:00.000Z", evidence: { correct: 1, total: 1, log: inReview.filter((e) => e.result === "correct") } })).toBe("right_after");
});

test("R40b-06: re-grading an op that has left the recent window changes nothing, even among session results without an op", async () => {
  const { regradeRecent, recentOk: ok } = await import("../shared/graph");
  const sessions = Array.from({ length: 10 }, (_, i) => ({ ok: false, at: `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00.000Z` }));
  expect(regradeRecent(sessions, "practice:da-troi", true).map(ok)).toEqual(sessions.map(() => false));
  // Đồ thị cũ (true/false) vẫn được đoán như trước; kết quả có giờ bên cạnh không bị đụng.
  const mixed = [false, { ok: false, at: "2026-12-10T00:00:00.000Z" }];
  expect(regradeRecent(mixed, "practice:x", true).map(ok)).toEqual([true, false]);
});
