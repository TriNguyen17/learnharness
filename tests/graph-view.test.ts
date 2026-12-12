import { expect, test } from "vitest";
import type { Claim } from "../shared/graph";
import { chainGroups, pickRow } from "../web/src/components/ChainList";
import { DEFAULT_PHYSICS, anchorRadius, clusterAnchors, clusterGlows, scopeGraph, clusterKey, clusterLabel, clusterOf, glowColor, junction, readPhysics } from "../web/src/graphView";

const claim = (id: string, sessionId: string | null, note: string | null = null): Claim => ({
  id, text: `Mệnh đề ${id}`, kind: "concept", subjectId: null, sources: sessionId || note ? [{ sessionId, nodeId: null, eventId: null, note }] : [],
  evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t",
});

test("readPhysics keeps known numbers inside their range and falls back to the defaults", () => {
  expect(readPhysics(null)).toEqual(DEFAULT_PHYSICS);
  const p = readPhysics({ repulsion: 99999, friction: 0.5, labels: false, junk: 1, length: "x" });
  expect(p.repulsion).toBe(600);
  expect(p.friction).toBe(0.5);
  expect(p.labels).toBe(false);
  expect(p.length).toBe(DEFAULT_PHYSICS.length);
});

test("clusterOf uses the first session or note that produced the claim", () => {
  expect(clusterOf(claim("a", "s1"))).toBe("s:s1");
  expect(clusterOf(claim("b", null, "Toán/ghi chú.md"))).toBe("n:Toán/ghi chú.md");
  expect(clusterOf(claim("c", null))).toBeNull();
});

test("junction sits between the premises' centre and the conclusion", () => {
  expect(junction([{ x: 0, y: 0 }, { x: 0, y: 10 }], { x: 100, y: 5 })).toEqual({ x: 45, y: 5 });
});

test("clusterAnchors spreads clusters on a circle, starting at the top", () => {
  expect(clusterAnchors([], 200).size).toBe(0);
  expect(clusterAnchors(["a"], 200).get("a")).toEqual({ x: 0, y: 0 });
  const m = clusterAnchors(["a", "b", "c", "d"], 100);
  expect(m.get("a")!.x).toBeCloseTo(0);
  expect(m.get("a")!.y).toBeCloseTo(-100);
  expect(m.get("b")!.x).toBeCloseTo(100);
  expect(m.get("b")!.y).toBeCloseTo(0);
});

test("anchorRadius grows with the graph but never below 160", () => {
  expect(anchorRadius(1)).toBe(160);
  expect(anchorRadius(400)).toBe(1200);
});

test("clusterKey groups by first session or note, or by subject", () => {
  expect(clusterKey(claim("a", "s1"), "session")).toBe("s:s1");
  expect(clusterKey(claim("b", null, "n.md"), "session")).toBe("n:n.md");
  expect(clusterKey({ ...claim("c", "s1"), subjectId: "m1" }, "subject")).toBe("m:m1");
  expect(clusterKey(claim("d", "s1"), "subject")).toBeNull();
  expect(clusterKey(claim("e", null), "session")).toBeNull();
});

test("glowColor adds alpha to a subject's hex colour and to the hashed hue of a session", () => {
  const subjects = new Map([["m1", { color: "#5bbf9a" }]]);
  expect(glowColor("m:m1", 0.5, subjects)).toBe("#5bbf9a80");
  expect(glowColor("s:abc", 0, subjects)).toMatch(/^hsl\(.+ \/ 0\)$/);
  expect(glowColor("m:gone", 0.2, subjects)).toBe("rgba(139,147,163,0.2)");
});

test("clusterLabel names a subject cluster, or says the subject was deleted", () => {
  expect(clusterLabel("m:m1", new Map(), new Map([["m1", "Giải tích"]]))).toBe("Giải tích");
  expect(clusterLabel("m:gone", new Map(), new Map())).toBe("Môn đã xóa");
  expect(clusterLabel("s:s1", new Map([["s1", "Buổi một"]]))).toBe("Buổi một");
});

test("chainGroups lists each step under its conclusion's sessions, and claims in no step on their own", () => {
  const c = { ...claim("c", "s1"), sources: [{ sessionId: "s1", nodeId: null, eventId: null }, { sessionId: "s2", nodeId: null, eventId: null }] };
  const groups = chainGroups([claim("a", "s1"), claim("b", "s1"), c, claim("z", null, "n.md")], [{ from: "a", to: "c", inf: "i" }, { from: "b", to: "c", inf: "i" }], new Map([["s1", "Buổi một"], ["s2", "Buổi hai"]]));
  expect(groups.map((g) => g.label)).toEqual(["Buổi hai", "Buổi một", "n.md"]);
  const one = groups.find((g) => g.label === "Buổi một")!;
  expect(one.rows).toHaveLength(1);
  expect(one.rows[0].premises.map((p) => p.id)).toEqual(["a", "b"]);
  expect(groups.find((g) => g.label === "n.md")!.rows[0]).toMatchObject({ premises: [], conclusion: { id: "z" } });
});

test("clusterGlows gives each cluster's centre and a radius 90 past its farthest node; skips nodes without a cluster or a position", () => {
  const glows = clusterGlows([
    { cluster: "a", x: 0, y: 0 }, { cluster: "a", x: 6, y: 8 }, { cluster: "b", x: 100, y: 100 },
    { cluster: null, x: 5, y: 5 }, { cluster: "a" }, { cluster: "c", x: undefined, y: 3 },
  ]);
  expect(glows).toEqual([{ key: "a", x: 3, y: 4, r: 95 }, { key: "b", x: 100, y: 100, r: 90 }]);
});

test("scopeGraph keeps every premise of a step whose conclusion is in the subject, marking premises from other subjects as outside", () => {
  const mk = (id: string, subjectId: string): Claim => ({ id, text: `Mệnh đề ${id}`, kind: "concept", subjectId, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" });
  const claims = [mk("A", "dai-so"), mk("B", "giai-tich"), mk("C", "giai-tich"), mk("D", "dai-so"), mk("E", "dai-so")];
  const edges = [{ from: "A", to: "C", inf: "i1" }, { from: "B", to: "C", inf: "i1" }, { from: "C", to: "D" }, { from: "D", to: "E" }];
  const r = scopeGraph(claims, edges, (c) => c.subjectId === "giai-tich");
  expect(r.claims.map((c) => c.id)).toEqual(["A", "B", "C"]);
  expect([...r.outside]).toEqual(["A"]);
  expect(r.edges).toEqual([{ from: "A", to: "C", inf: "i1" }, { from: "B", to: "C", inf: "i1" }]);
  const row = chainGroups(r.claims, r.edges, new Map()).flatMap((g) => g.rows).find((x) => x.conclusion.id === "C")!;
  expect(row.premises.map((p) => p.id)).toEqual(["A", "B"]);
});

test("searching the chain list keeps whole steps: a step shows with all its premises when any of its claims matches", () => {
  const mk = (id: string, subjectId: string): Claim => ({ id, text: `Mệnh đề ${id}`, kind: "concept", subjectId, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" });
  const claims = [mk("A", "dai-so"), mk("B", "giai-tich"), mk("C", "giai-tich"), mk("D", "giai-tich")];
  const edges = [{ from: "A", to: "C", inf: "i1" }, { from: "B", to: "C", inf: "i1" }];
  const rows = (m: Set<string> | null) => chainGroups(claims, edges, new Map(), m).flatMap((g) => g.rows);
  const onlyB = rows(new Set(["B"]));
  expect(onlyB).toHaveLength(1);
  expect(onlyB[0].premises.map((p) => p.id)).toEqual(["A", "B"]);
  expect(onlyB[0].conclusion.id).toBe("C");
  expect(rows(new Set(["D"])).map((r) => r.conclusion.id)).toEqual(["D"]);
  expect(rows(null)).toHaveLength(2);
});

test("picking a whole step that would go past the 10-claim limit is refused instead of cutting the step later", () => {
  const eight = new Set(["1", "2", "3", "4", "5", "6", "7", "8"]);
  const r = pickRow(eight, ["A", "B", "C"]);
  expect(r.refused).toBe(true);
  expect([...r.next]).toEqual([...eight]);
  const ok = pickRow(new Set(["1"]), ["A", "B", "C"]);
  expect(ok.refused).toBe(false);
  expect([...ok.next]).toEqual(["1", "A", "B", "C"]);
  // Bỏ chọn cả bước thì luôn được.
  expect([...pickRow(new Set(["A", "B", "C"]), ["A", "B", "C"]).next]).toEqual([]);
});

test("Enter or Space opens a chain row only when the row itself has focus, so Space on its checkbox ticks the box", async () => {
  const { opensRow } = await import("../web/src/components/ChainList");
  const row = {}, box = {};
  expect(opensRow({ key: " ", target: row, currentTarget: row })).toBe(true);
  expect(opensRow({ key: "Enter", target: row, currentTarget: row })).toBe(true);
  expect(opensRow({ key: " ", target: box, currentTarget: row })).toBe(false);
  expect(opensRow({ key: "a", target: row, currentTarget: row })).toBe(false);
});

test("the hover card sits beside the pointer and flips to the other side instead of running off the frame", async () => {
  const { placeCard } = await import("../web/src/components/graph/HoverCard");
  // Khung 1000×600, thẻ 288×120.
  expect(placeCard(100, 100, 288, 120, 1000, 600)).toEqual({ left: 114, top: 114 });
  expect(placeCard(900, 100, 288, 120, 1000, 600)).toEqual({ left: 900 - 14 - 288, top: 114 });
  expect(placeCard(100, 550, 288, 120, 1000, 600)).toEqual({ left: 114, top: 550 - 14 - 120 });
  // Không phía nào vừa: đẩy vào trong khung (cao 150: 22 + 120 chạm lề dưới 8); rộng hơn khung thì dính mép trái.
  expect(placeCard(150, 80, 288, 120, 300, 150)).toEqual({ left: 8, top: 22 });
});
