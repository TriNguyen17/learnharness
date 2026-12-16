import { expect, test } from "vitest";
import { newSrs, rateSrs, isDue, previewIntervals } from "../server/srs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app";
import { FakeEngine, scripted } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { Orchestrator } from "../server/orchestrator";
import { GraphStore } from "../server/store/graph";
import { SessionStore } from "../server/store/sessions";
import { loadSettings } from "../server/store/settings";
import { recentOk } from "../shared/graph";

const T0 = new Date("2026-12-10T00:00:00.000Z");
const day = 86_400_000;

test("FSRS: a new card is due now; Good several times spaces reviews out; Again brings it back within minutes", () => {
  let s = newSrs(T0);
  expect(isDue(s, T0)).toBe(true);
  let now = T0;
  const gaps: number[] = [];
  for (let i = 0; i < 4; i++) {
    s = rateSrs(s, 3, now);
    gaps.push(Date.parse(s.due) - now.getTime());
    now = new Date(s.due);
  }
  expect(gaps[3]).toBeGreaterThan(gaps[1]);
  expect(gaps[3]).toBeGreaterThan(2 * day);
  const lapse = rateSrs(s, 1, now);
  expect(Date.parse(lapse.due) - now.getTime()).toBeLessThan(day);
  expect(lapse.lapses).toBe(1);
  const p = previewIntervals(s, now);
  expect(p[1] < p[4]).toBe(true);
});

async function setup(engine = new FakeEngine((req: EngineRequest) => (req.role === "carder" ? { ok: false, issues: ["Mặt trước lộ đáp án"], front: "Vì sao độ dốc tiếp tuyến là đạo hàm?", back: "Vì…" } : {}))) {
  const dir = await mkdtemp(join(tmpdir(), "lh-cards-"));
  const hub = new SessionHub();
  const orch = new Orchestrator({ dir, sessions: new SessionStore(dir), loadSettings: () => loadSettings(dir), loadProfile: async () => null, updateProfile: async (fn) => fn(null), engineFor: () => engine, hub, exporter: null });
  const app = createApp({ orch, dir, hub, staticDir: null, status: async () => ({ claude: { ok: true, version: "x", error: null } }) });
  const json = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sub = await orch.subjects.create({ name: "Giải tích", field: "Toán" });
  await new GraphStore(dir).change(() => ({ graph: { version: 1, edges: [], claims: [{ id: "c1", text: "Đạo hàm là độ dốc", kind: "concept", subjectId: sub.id, sources: [], evidence: { correct: 0, total: 0 }, createdAt: "t", updatedAt: "t" }] }, out: null }));
  return { dir, json, engine, sub };
}

test("cards API: create from a claim (subject comes from the claim), edit, review updates schedule and claim evidence, delete", async () => {
  const t = await setup();
  expect((await t.json("POST", "/api/cards", { front: " ", back: "x", kind: "basic" })).status).toBe(400);
  const r = await t.json("POST", "/api/cards", { front: "Đạo hàm là gì?", back: "Độ dốc tức thời", kind: "basic", claimId: "c1" });
  expect(r.status).toBe(201);
  const card = await r.json();
  expect(card).toMatchObject({ subjectId: t.sub.id, claimId: "c1", kind: "basic" });
  const edited = await t.json("PUT", `/api/cards/${card.id}`, { front: "Đạo hàm tại một điểm là gì?", back: "Độ dốc tiếp tuyến", kind: "basic" });
  expect(edited.status).toBe(200);
  // Chấm theo nội dung đang hiện (bản đã sửa).
  Object.assign(card, await edited.json());
  const rev = await (await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: card.front, back: card.back })).json();
  expect(rev.srs.reps).toBe(1);
  expect(Date.parse(rev.srs.due)).toBeGreaterThan(Date.now());
  await t.json("POST", `/api/cards/${card.id}/review`, { rating: 1, reps: 1, front: card.front, back: card.back });
  const g = await new GraphStore(t.dir).load();
  expect(g.claims[0].evidence).toMatchObject({ correct: 1, total: 2 });
  expect(g.claims[0].evidence.recent!.map(recentOk)).toEqual([true, false]);
  const list = await (await t.json("GET", "/api/cards")).json();
  expect(list).toHaveLength(1);
  expect(list[0].front).toBe("Đạo hàm tại một điểm là gì?");
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 7, reps: 2, front: card.front, back: card.back })).status).toBe(400);
  expect((await t.json("DELETE", `/api/cards/${card.id}`)).status).toBe(200);
  expect((await t.json("DELETE", `/api/cards/${card.id}`)).status).toBe(404);
});

test("AI feedback on a card returns issues and a suggested rewrite without saving anything", async () => {
  const t = await setup();
  const r = await (await t.json("POST", "/api/cards/feedback", { front: "Đạo hàm là độ dốc tiếp tuyến, đúng không?", back: "Đúng", kind: "basic", claimId: "c1" })).json();
  expect(r).toMatchObject({ ok: false, issues: ["Mặt trước lộ đáp án"], front: "Vì sao độ dốc tiếp tuyến là đạo hàm?" });
  const req = t.engine.calls[0];
  expect(req.role).toBe("carder");
  expect(req.prompt).toContain("Đạo hàm là độ dốc");
  expect(await (await t.json("GET", "/api/cards")).json()).toEqual([]);
});

test("AI feedback that finds a problem names it and suggests a whole card: an empty side would wipe what the learner wrote", async () => {
  const good = { ok: false, issues: ["Mặt trước lộ đáp án"], front: "Vì sao độ dốc tiếp tuyến là đạo hàm?", back: "Vì…" };
  for (const bad of [{ ...good, front: "" }, { ...good, back: "  " }, { ...good, issues: [] }]) {
    const t = await setup(scripted([bad, good]));
    const r = await t.json("POST", "/api/cards/feedback", { front: "Đạo hàm là độ dốc tiếp tuyến, đúng không?", back: "Đúng", kind: "basic" });
    expect(await r.json()).toEqual(good);
    expect(t.engine.calls).toHaveLength(2);
  }
});

test("GET /api/cards/due lists only due cards with interval previews and the claim's premises", async () => {
  const t = await setup();
  const card = await (await t.json("POST", "/api/cards", { front: "Q", back: "A", kind: "reinvent", claimId: "c1" })).json();
  const due = await (await t.json("GET", "/api/cards/due")).json();
  expect(due).toHaveLength(1);
  expect(due[0]).toMatchObject({ id: card.id, claim: "Đạo hàm là độ dốc", premises: [] });
  expect(Object.keys(due[0].preview)).toEqual(["1", "2", "3", "4"]);
  await t.json("POST", `/api/cards/${card.id}/review`, { rating: 4, reps: 0, front: card.front, back: card.back });
  expect(await (await t.json("GET", "/api/cards/due")).json()).toEqual([]);
});

test("R40-32: a review graded on a card's old question is refused after another tab edited the card", async () => {
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { CardStore, ReviewConflict } = await import("../server/store/cards");
  const st = new CardStore(await mkdtemp(join(tmpdir(), "lh-card40-")));
  const c = await st.create({ front: "Đạo hàm của x²?", back: "2x", kind: "basic", claimId: null }, null);
  await st.update(c.id, { front: "Đạo hàm của x³?", back: "3x²", kind: "basic" });
  await expect(st.review(c.id, 4, new Date(), 0, { front: c.front, back: c.back })).rejects.toBeInstanceOf(ReviewConflict);
  expect((await st.all())[0].srs.reps).toBe(0);
  await st.review(c.id, 4, new Date(), 0, { front: "Đạo hàm của x³?", back: "3x²" });
  expect((await st.all())[0].srs.reps).toBe(1);
});

test("R40b-32: the review API refuses a grade that does not say which question and answer the learner saw", async () => {
  const t = await setup();
  const card = await (await t.json("POST", "/api/cards", { front: "f", back: "b", kind: "basic" })).json();
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0 })).status).toBe(409);
  expect((await t.json("POST", `/api/cards/${card.id}/review`, { rating: 3, reps: 0, front: "f", back: "b" })).status).toBe(200);
});
