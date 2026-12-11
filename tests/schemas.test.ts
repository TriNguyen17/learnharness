import { expect, test } from "vitest";
import { Answer, ProbeTurn, TeachTurn } from "../shared/schemas";
import { answer, choiceQ, openQ } from "./helpers";

test("TeachTurn parses each of the 5 action kinds and rejects kind 'lecture'", () => {
  const actions = [
    { kind: "predict", nodeId: "a", question: choiceQ() },
    { kind: "explain", nodeId: "a", markdown: "Giảng", isRepair: false, stepSummary: "a xong", method: "intuition" },
    { kind: "advance", completedNodeId: "a", feedback: "Tốt", nextNodeId: null, nextPredict: null },
    { kind: "explain_back", question: openQ() },
    { kind: "finish", feedback: "Xong", gaps: [], nextSteps: ["Làm bài tập"] },
  ];
  for (const action of actions) expect(TeachTurn.safeParse({ learnerModel: "m", questionUpdates: [{ id: "oq1", status: "answered" }], action, check: action.kind === "explain" ? openQ() : null }).success).toBe(true);
  expect(TeachTurn.safeParse({ learnerModel: "m", questionUpdates: [], action: { kind: "lecture", markdown: "x" }, check: null }).success).toBe(false);
  // Câu kiểm tra nằm ở gốc, cạnh action: model hay đóng action ngay sau bài giảng dài rồi viết check ra gốc.
  expect(TeachTurn.safeParse({ learnerModel: "m", questionUpdates: [], action: { ...actions[1], check: openQ() }, check: null }).success).toBe(false);
});

test("Answer requires myQuestions array and allows confidence null", () => {
  expect(Answer.safeParse(answer({ confidence: null })).success).toBe(true);
  const { myQuestions: _drop, ...noMy } = answer();
  expect(Answer.safeParse(noMy).success).toBe(false);
});

test("model-output objects reject unknown keys", () => {
  expect(ProbeTurn.safeParse({ learnerModel: "m", action: { kind: "done", summary: "s", assessment: null }, extra: 1 }).success).toBe(false);
  expect(ProbeTurn.safeParse({ learnerModel: "m", action: { kind: "ask", questions: [{ ...choiceQ(), hint: "x" }] } }).success).toBe(false);
});

test("ProbeTurn done accepts assessment null and a full Assessment; rejects level 'expert'", () => {
  const assessment = {
    level: "basic", summary: "Nắm định nghĩa, chưa vững quy tắc.",
    topics: [{ name: "Định nghĩa", status: "solid", evidence: "Câu 1 đúng, tự tin 80%" }, { name: "Quy tắc chuỗi", status: "misconception", evidence: "Câu 3 nhân sai thứ tự" }],
    continueFrom: "Quy tắc chuỗi", suggestions: ["Ôn quy tắc chuỗi"],
  };
  expect(ProbeTurn.safeParse({ learnerModel: "m", action: { kind: "done", summary: "s", assessment: null } }).success).toBe(true);
  expect(ProbeTurn.safeParse({ learnerModel: "m", action: { kind: "done", summary: "s", assessment } }).success).toBe(true);
  expect(ProbeTurn.safeParse({ learnerModel: "m", action: { kind: "done", summary: "s", assessment: { ...assessment, level: "expert" } } }).success).toBe(false);
});
