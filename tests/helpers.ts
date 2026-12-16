import type { Answer, Question, Session } from "../shared/schemas";

export function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: "s1",
    kind: "learn",
    title: "Đạo hàm",
    createdAt: "2026-12-10T08:00:00.000Z",
    updatedAt: "2026-12-10T08:00:00.000Z",
    goal: "Hiểu đạo hàm",
    context: "",
    goalType: "deep",
    modelOverride: null,
    reviewOf: null,
    gradeByProbe: false,
    completedAt: null,
    graphedAt: null,
    graphedThrough: null,
    researchStartedAt: null,
    practice: null,
    sources: [],
    roadmapItemId: null,
    phase: "probe",
    learnerModel: "",
    probeSummary: null,
    materials: [],
    assessment: null,
    plan: null,
    planAccepted: false,
    currentNodeId: null,
    completedNodeIds: [],
    pending: null,
    openQuestions: [],
    unreadMessages: [],
    events: [],
    turn: { status: "idle", role: null, expect: null, error: null, startedAt: null },
    usage: [],
    ...overrides,
  };
}

export function choiceQ(overrides: Partial<Question> = {}): Question {
  return {
    id: "q1",
    kind: "choice",
    prompt: "2 + 2 = ?",
    options: ["3", "4", "5"],
    correctIndex: 1,
    explanation: "Vì 2 + 2 = 4.",
    method: null,
    ...overrides,
  };
}

export function openQ(overrides: Partial<Question> = {}): Question {
  return {
    id: "q2",
    kind: "open",
    prompt: "Giải thích bằng lời của bạn.",
    options: null,
    correctIndex: null,
    explanation: null,
    method: null,
    ...overrides,
  };
}

export function answer(overrides: Partial<Answer> = {}): Answer {
  return {
    questionId: "q1",
    choiceIndex: null,
    dontKnow: false,
    text: null,
    confidence: null,
    thinking: "",
    readingNotes: null,
    myQuestions: [],
    ...overrides,
  };
}

/** Chạy bằng root (container của act, Docker): chmod không chặn được việc đọc file, nên các test "file không đọc được" bỏ qua. */
export const asRoot = process.getuid?.() === 0;
