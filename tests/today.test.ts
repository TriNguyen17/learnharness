import { expect, test } from "vitest";
import type { Claim, EvidenceEntry } from "../shared/graph";
import type { ReviewItem } from "../shared/review";
import { todayPlan } from "../shared/today";

const now = "2026-12-13T09:00:00.000Z";
const day = (d: number) => `2026-12-${String(d).padStart(2, "0")}T09:00:00.000Z`;
const e = (d: number, source: EvidenceEntry["source"], result: EvidenceEntry["result"], hintsUsed = 0, mistake?: string): EvidenceEntry =>
  ({ source, result, hintsUsed, at: day(d), ...(mistake ? { mistake } : {}) });
const claim = (id: string, log: EvidenceEntry[]): Claim => ({
  id, text: `Ý ${id}`, kind: "concept", subjectId: "m", sources: [], evidence: { correct: 0, total: log.length, log }, createdAt: day(1), updatedAt: day(1),
});
const card = (id: string, due: string, claimId: string | null = null) => ({ id, claimId, srs: { due } });
const review = (sessionId: string, dueAt: string): ReviewItem => ({ sessionId, title: `Buổi ${sessionId}`, step: 0, reviewsDone: 0, lastAt: day(1), dueAt, overdue: dueAt < now, activeReviewId: null });

test("today's plan: due cards, one due session review, claims to solve again and one misunderstanding to explain, with minutes", () => {
  const p = todayPlan({
    now,
    cards: [card("k1", day(12)), card("k2", day(13)), card("k3", day(20))],
    reviews: [review("s2", day(14)), review("s1", day(11)), review("s0", day(12))],
    claims: [
      claim("a", [e(10, "practice", "correct", 2)]),
      claim("b", [e(11, "practice", "incorrect")]),
      claim("c", [e(12, "check", "incorrect", 0, "nhầm đạo hàm với tích phân")]),
      claim("d", [e(9, "practice", "incorrect"), e(12, "practice", "correct")]), // đã tự giải lại được
      claim("old", [e(1, "practice", "incorrect")]), // quá 14 ngày
    ],
  });
  expect(p.items).toEqual([
    { kind: "cards", count: 2, minutes: 2 },
    { kind: "session_review", sessionId: "s1", title: "Buổi s1", activeReviewId: null, minutes: 10 },
    { kind: "resolve", claimIds: ["b", "a"], texts: ["Ý b", "Ý a"], minutes: 10 },
    { kind: "explain", claimId: "c", text: "Ý c", mistake: "nhầm đạo hàm với tích phân", minutes: 5 },
  ]);
  expect(p.minutes).toBe(27);
});

test("a claim appears once: a due card covers it, and a misunderstanding is not also a claim to solve again", () => {
  const p = todayPlan({
    now, reviews: [],
    cards: [card("k1", day(12), "a")],
    claims: [claim("a", [e(12, "practice", "incorrect", 0, "sai dấu")]), claim("b", [e(12, "practice", "correct", 1, "quên điều kiện")])],
  });
  expect(p.items).toEqual([
    { kind: "cards", count: 1, minutes: 1 },
    { kind: "explain", claimId: "b", text: "Ý b", mistake: "quên điều kiện", minutes: 5 },
  ]);
});

test("nothing due: empty plan; many cards are capped at 10 minutes", () => {
  expect(todayPlan({ now, cards: [], reviews: [], claims: [claim("x", [])] })).toEqual({ minutes: 0, items: [] });
  const many = todayPlan({ now, reviews: [], claims: [], cards: Array.from({ length: 30 }, (_, i) => card(`k${i}`, day(12))) });
  expect(many.items).toEqual([{ kind: "cards", count: 30, minutes: 10 }]);
});

test("a misunderstanding stays until solved alone, however old; a card review does not stand in for solving again", () => {
  const p = todayPlan({
    now, reviews: [], cards: [],
    claims: [
      claim("old", [e(1, "practice", "incorrect", 0, "nhầm dấu")]),
      // Lần luyện gần nhất sai; ôn thẻ đúng sau đó không thay cho tự giải lại bài.
      claim("r", [e(11, "practice", "incorrect"), e(12, "review", "correct")]),
    ],
  });
  expect(p.items).toEqual([
    { kind: "resolve", claimIds: ["r"], texts: ["Ý r"], minutes: 5 },
    { kind: "explain", claimId: "old", text: "Ý old", mistake: "nhầm dấu", minutes: 5 },
  ]);
});
