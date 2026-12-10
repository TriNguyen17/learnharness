import { expect, test } from "vitest";
import { computeCalibration, gradeAnswer } from "../shared/grading";
import type { SessionEvent } from "../shared/schemas";
import { answer, choiceQ, makeSession, openQ } from "./helpers";

test("gradeAnswer: choice correct → true, wrong → false, dontKnow → false, open → null, choice with correctIndex null → null", () => {
  expect(gradeAnswer(choiceQ(), answer({ choiceIndex: 1 }))).toBe(true);
  expect(gradeAnswer(choiceQ(), answer({ choiceIndex: 0 }))).toBe(false);
  expect(gradeAnswer(choiceQ(), answer({ dontKnow: true }))).toBe(false);
  expect(gradeAnswer(openQ(), answer({ questionId: "q2", text: "abc" }))).toBe(null);
  expect(gradeAnswer(choiceQ({ correctIndex: null }), answer({ choiceIndex: 1 }))).toBe(null);
});

const ans = (i: number, confidence: number | null, correct: boolean | null): SessionEvent => ({
  id: `e${i}`, at: "2026-12-10T08:00:00.000Z", type: "answer", answer: answer({ questionId: `q${i}`, confidence }), correct,
});

test("computeCalibration: confidences 90,90,90 with 1/3 correct → avgConfidence 90, accuracy 33.3, gap 56.7; ignores answers with null confidence or null correct; no data → all null, answered 0", () => {
  const s1 = makeSession({ events: [ans(1, 90, true), ans(2, 90, false), ans(3, null, true)] });
  const s2 = makeSession({ id: "s2", events: [ans(4, 90, false), ans(5, 40, null)] });
  expect(computeCalibration([s1, s2])).toEqual({ answered: 3, avgConfidence: 90, accuracy: 33.3, gap: 56.7 });
  expect(computeCalibration([makeSession()])).toEqual({ answered: 0, avgConfidence: null, accuracy: null, gap: null });
});

test("computeCalibration skips guesses made before teaching (predict) and don't-know answers", () => {
  const predictQ: SessionEvent = { id: "p", at: "2026-12-10T08:00:00.000Z", type: "question", role: "predict", nodeId: "a", dimension: null, question: choiceQ({ id: "q1" }) };
  const dk: SessionEvent = { id: "e9", at: "2026-12-10T08:00:00.000Z", type: "answer", answer: answer({ questionId: "q9", confidence: 80, dontKnow: true }), correct: false };
  const s = makeSession({ events: [predictQ, ans(1, 90, false), ans(2, 60, true), dk] });
  expect(computeCalibration([s])).toEqual({ answered: 1, avgConfidence: 60, accuracy: 100, gap: -40 });
});
