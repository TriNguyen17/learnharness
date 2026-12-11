import { expect, test } from "vitest";
import type { Claim } from "../shared/graph";
import { chainGroups } from "../web/src/components/ChainList";
import { DEFAULT_PHYSICS, clusterOf, convexHull, hullPath, junction, layout, readPhysics } from "../web/src/graphView";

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

test("junction sits between the premises' centre and the conclusion; hull drops inner points", () => {
  expect(junction([{ x: 0, y: 0 }, { x: 0, y: 10 }], { x: 100, y: 5 })).toEqual({ x: 45, y: 5 });
  const h = convexHull([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 5, y: 5 }]);
  expect(h).toHaveLength(4);
  expect(hullPath([{ x: 1, y: 2 }])).toBe("M1.0 2.0 L1.0 2.0");
  expect(hullPath([])).toBe("");
});

test("depth layout puts a conclusion above its premises", () => {
  const cs = [claim("a", "s1"), claim("b", "s1"), claim("c", "s1")];
  const pos = layout(cs, [{ from: "a", to: "c", inf: "i" }, { from: "b", to: "c", inf: "i" }], "depth");
  expect(pos.get("c")!.y).toBeLessThan(pos.get("a")!.y);
  expect(pos.get("c")!.y).toBeLessThan(pos.get("b")!.y);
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
