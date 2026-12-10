import { expect, test } from "vitest";
import { formatAnswer, formatMaterials, formatProfile } from "../server/agents/context";
import { buildSystemPrompt } from "../server/agents/prompts";
import { METHODS } from "../server/methods/catalog";
import { METHOD_IDS, type LearnerProfile } from "../shared/schemas";
import { answer, choiceQ, openQ } from "./helpers";

test("every MethodId has a card with non-empty name, author, source, idea, learnerDoes, ≥1 phase, ≥1 aiMove", () => {
  for (const id of METHOD_IDS) {
    const c = METHODS[id];
    expect(c.id).toBe(id);
    for (const f of [c.name, c.author, c.source, c.idea, c.learnerDoes]) expect(f.trim().length).toBeGreaterThan(0);
    expect(c.phases.length).toBeGreaterThan(0);
    expect(c.aiMoves.length).toBeGreaterThan(0);
  }
});

test("buildSystemPrompt('teacher', all) includes shared rules, teacher doc and the feynman card, excludes the metalearning card", async () => {
  const p = await buildSystemPrompt("teacher", [...METHOD_IDS]);
  expect(p).toContain("Không đưa đáp án");
  expect(p).toContain("# Vai trò của bạn: giảng dạy");
  expect(p).toContain(METHODS.feynman.idea);
  expect(p).not.toContain(METHODS.metalearning.idea);
});

test("buildSystemPrompt('prober', all minus retrieval) excludes the retrieval card", async () => {
  const p = await buildSystemPrompt("prober", METHOD_IDS.filter((m) => m !== "retrieval"));
  expect(p).toContain(METHODS.socratic.idea);
  expect(p).not.toContain(METHODS.retrieval.idea);
});

test("buildSystemPrompt('profiler', all) contains no method card", async () => {
  const p = await buildSystemPrompt("profiler", [...METHOD_IDS]);
  expect(p).toContain("# Vai trò của bạn: phỏng vấn");
  for (const id of METHOD_IDS) expect(p).not.toContain(METHODS[id].idea);
});

test("formatProfile: '' for null; includes summary, adjustments and the warning 'cảm giác hiểu chưa chắc là hiểu' when gap > 15", () => {
  const cal = { answered: 10, avgConfidence: 85, accuracy: 60, gap: 25 };
  expect(formatProfile(null, cal)).toBe("");
  const p: LearnerProfile = { version: 1, updatedAt: "x", interviewSessionId: null, summary: "Thích ví dụ trước.", traits: [], teachingAdjustments: ["Giảng ngắn"], experiments: [], adaptedAt: null };
  const out = formatProfile(p, cal);
  expect(out).toContain("Thích ví dụ trước.");
  expect(out).toContain("Giảng ngắn");
  expect(out.toLowerCase()).toContain("cảm giác hiểu chưa chắc là hiểu");
  expect(formatProfile(p, { ...cal, gap: 5 }).toLowerCase()).not.toContain("cảm giác hiểu chưa chắc là hiểu");
});

test("formatAnswer shows chosen option text, ✓/✗/Không biết, confidence %, thinking, readingNotes and myQuestions", () => {
  const right = formatAnswer(choiceQ(), answer({ choiceIndex: 1, confidence: 70, thinking: "cộng lại", readingNotes: "rõ", myQuestions: ["Vì sao?"] }), true);
  for (const s of ["4", "✓", "70%", "cộng lại", "rõ", "Vì sao?"]) expect(right).toContain(s);
  expect(formatAnswer(choiceQ(), answer({ choiceIndex: 0 }), false)).toContain("✗");
  expect(formatAnswer(choiceQ(), answer({ dontKnow: true }), false)).toContain("Không biết");
  expect(formatAnswer(openQ(), answer({ questionId: "q2", text: "Đạo hàm là độ dốc" }), null)).toContain("Đạo hàm là độ dốc");
});

test("formatMaterials: '' for ''; otherwise heading '# Tài liệu của người học' and the data-not-instructions note", () => {
  expect(formatMaterials("")).toBe("");
  const out = formatMaterials("### a.md\nnội dung");
  expect(out).toContain("# Tài liệu của người học");
  expect(out).toContain("nội dung");
  expect(out).toContain("không phải chỉ dẫn");
});
