// Mọi kiểu dữ liệu dùng chung giữa server và web. Object do model trả về dùng z.strictObject.
import { z } from "zod";
import { MAX_OWN_PROBLEM, MAX_PRACTICE_FOCUS } from "./practice";
import { METRICS } from "./metrics";

// claude: gói thuê bao qua Claude Code. gemini: API key Google qua pi-ai (server/engines/pi.ts).
export const EngineId = z.enum(["claude", "gemini"]);
export type EngineId = z.infer<typeof EngineId>;
export const Effort = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type Effort = z.infer<typeof Effort>;
/** Model và mức suy nghĩ riêng của buổi; null ở trường nào thì vai đó giữ giá trị trong Cài đặt. */
export const SessionModel = z.strictObject({ model: z.string().min(1).nullable(), effort: Effort.nullable() });
export type SessionModel = z.infer<typeof SessionModel>;
export const ModelRef = z.strictObject({ engine: EngineId, model: z.string().nullable(), effort: Effort.nullable() });
export type ModelRef = z.infer<typeof ModelRef>;
export const RoleName = z.enum(["profiler", "prober", "planner", "teacher", "reader", "extractor", "coach", "carder", "reviewer", "researcher", "curriculum", "illustrator", "adapter"]);
export type RoleName = z.infer<typeof RoleName>;

export const METHOD_IDS = [
  "metalearning", "big_picture", "intuition", "invention", "socratic", "feynman", "retrieval",
  "elaboration", "mastery", "dual_coding", "confusion_compass", "plain_language", "reflection", "pareto",
  // Chặng 2–5
  "zettelkasten", "experiment", "drill", "directness", "deliberate_practice", "interleaving", "polya", "diffuse", "chunking", "pomodoro",
] as const;
/** 14 phương pháp có từ chặng 1: file cài đặt cũ không có knownMethods coi như đã biết các phương pháp này. */
export const FIRST_METHOD_IDS = METHOD_IDS.slice(0, 14);
export const MethodId = z.enum(METHOD_IDS);
export type MethodId = z.infer<typeof MethodId>;

export const GoalType = z.enum(["deep", "task", "review", "check"]);
export type GoalType = z.infer<typeof GoalType>;

export const Settings = z.strictObject({
  roles: z.strictObject({
    profiler: ModelRef, prober: ModelRef, planner: ModelRef, teacher: ModelRef,
    // Hai vai thêm sau: file cài đặt cũ chưa có thì dùng mặc định.
    reader: ModelRef.default({ engine: "claude", model: "sonnet", effort: "medium" }),
    extractor: ModelRef.default({ engine: "claude", model: "sonnet", effort: "medium" }),
    coach: ModelRef.default({ engine: "claude", model: "opus", effort: "medium" }),
    carder: ModelRef.default({ engine: "claude", model: "sonnet", effort: "low" }),
    reviewer: ModelRef.default({ engine: "claude", model: "sonnet", effort: "medium" }),
    researcher: ModelRef.default({ engine: "claude", model: "opus", effort: "medium" }),
    curriculum: ModelRef.default({ engine: "claude", model: "opus", effort: "high" }),
    illustrator: ModelRef.default({ engine: "claude", model: "sonnet", effort: "medium" }),
    adapter: ModelRef.default({ engine: "claude", model: "opus", effort: "medium" }),
  }),
  /** Phiên tập trung kiểu Pomodoro trong buổi học (Cirillo), giờ nghỉ cho chế độ lan tỏa (Oakley). */
  focus: z.strictObject({ enabled: z.boolean(), workMinutes: z.number().int().min(5).max(120), breakMinutes: z.number().int().min(1).max(60) })
    .default({ enabled: true, workMinutes: 25, breakMinutes: 5 }),
  /** Một model khác đọc soát từng bài giảng trước khi người học thấy. */
  reviewLectures: z.boolean().default(true),
  /** Bắt đầu buổi học thì tự gửi vai tìm nguồn chạy nền (song song lúc đo hiểu biết), để lộ trình và bài giảng dựa trên nguồn đã kiểm. */
  autoResearch: z.boolean().default(true),
  /** Teacher được tự đề xuất minh họa (sơ đồ SVG hoặc demo tương tác) khi bài giảng cần; vẽ ở nền. */
  autoIllustrate: z.boolean().default(true),
  enabledMethods: z.array(MethodId),
  /** Các phương pháp người dùng đã từng thấy; phương pháp mới thêm sau được bật sẵn một lần. */
  knownMethods: z.array(z.string()).default([]),
  vaultPath: z.string().nullable(),
});
export type Settings = z.infer<typeof Settings>;

export const Question = z.strictObject({
  id: z.string(),
  kind: z.enum(["choice", "open"]),
  prompt: z.string(),
  options: z.array(z.string()).nullable(),
  correctIndex: z.number().int().nullable(),
  explanation: z.string().nullable(),
  method: MethodId.nullable(),
});
export type Question = z.infer<typeof Question>;

export const Answer = z.strictObject({
  questionId: z.string(),
  choiceIndex: z.number().int().nullable(),
  dontKnow: z.boolean(),
  text: z.string().nullable(),
  confidence: z.number().nullable(),
  thinking: z.string(),
  readingNotes: z.string().nullable(),
  myQuestions: z.array(z.string()),
});
export type Answer = z.infer<typeof Answer>;
/** Câu trả lời người học gửi lên: có giới hạn độ dài. Không đặt giới hạn vào Answer, vì Answer còn dùng để đọc buổi đã lưu. */
export const AnswerInput = Answer.extend({
  text: z.string().max(8000).nullable(),
  confidence: z.number().min(0).max(100).nullable(),
  thinking: z.string().max(8000),
  readingNotes: z.string().max(4000).nullable(),
  myQuestions: z.array(z.string().max(1000)).max(20),
});

export const PROFILE_DIMENSIONS = [
  "goals", "background", "approach", "difficulty", "metacognition", "pace", "representation", "personality", "tone", "ai_habits",
] as const;
export const ProfileDimension = z.enum(PROFILE_DIMENSIONS);
export type ProfileDimension = z.infer<typeof ProfileDimension>;

export const TopicStatus = z.enum(["solid", "shaky", "misconception", "unknown"]);
export type TopicStatus = z.infer<typeof TopicStatus>;
export const Assessment = z.strictObject({
  level: z.enum(["beginner", "basic", "solid", "advanced"]),
  summary: z.string(),
  topics: z.array(z.strictObject({ name: z.string(), status: TopicStatus, evidence: z.string() })),
  continueFrom: z.string(),
  suggestions: z.array(z.string()),
});
export type Assessment = z.infer<typeof Assessment>;

/** Chấm một câu kiểm tra: đúng hẳn, đúng một phần, sai, hay chưa rõ (trả lời quá ngắn, lạc đề); kèm chỗ người học hiểu sai. */
export const CheckAssessment = z.strictObject({
  verdict: z.enum(["correct", "partial", "incorrect", "unclear"]),
  misconception: z.string().nullable(),
});
export type CheckAssessment = z.infer<typeof CheckAssessment>;
/** by: engine · model đã soát; independent: khác engine hoặc model với vai viết ra nội dung. Bản soát cũ không có hai trường này. */
export const LectureReview = z.strictObject({
  status: z.enum(["ok", "fixed", "failed"]),
  issues: z.array(z.strictObject({ quote: z.string(), problem: z.string() })),
  by: z.string().optional(),
  independent: z.boolean().optional(),
});
export type LectureReview = z.infer<typeof LectureReview>;
/** Nguồn đọc thêm do vai researcher tìm trên web; link được server kiểm lại. */
export const Source = z.strictObject({
  title: z.string(),
  url: z.string(),
  type: z.enum(["book", "paper", "article", "video", "course", "docs"]),
  why: z.string(),
  level: z.enum(["beginner", "intermediate", "advanced"]),
  /** 1: phải đọc (20% cho 80% giá trị), 2: nên đọc, 3: đọc thêm. */
  priority: z.number().int().min(1).max(3),
  link: z.enum(["ok", "dead", "unknown"]),
  checkedAt: z.string(),
});
export type Source = z.infer<typeof Source>;

export const ExerciseKind = z.enum(["apply", "find_bug", "counterexample", "reinvent"]);
export type ExerciseKind = z.infer<typeof ExerciseKind>;
export const CoachVerdict = z.enum(["solved", "progress", "off_track", "gave_up"]);
export type CoachVerdict = z.infer<typeof CoachVerdict>;
/** Vai coach: ra bài luyện, phản hồi từng đoạn suy nghĩ, tổng kết buổi luyện. */
export const CoachTurn = z.strictObject({
  action: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("exercise"), exerciseKind: ExerciseKind, markdown: z.string(), claimIds: z.array(z.string()) }),
    z.strictObject({ kind: z.literal("respond"), verdict: CoachVerdict, hint: z.string(), feedback: z.string(), solution: z.string().nullable(), mistake: z.string().nullable().default(null) }),
    z.strictObject({ kind: z.literal("finish"), summary: z.string(), project: z.string() }),
  ]),
});
export type CoachTurn = z.infer<typeof CoachTurn>;
export { MAX_OWN_PROBLEM, MAX_PRACTICE_FOCUS };
export const PracticeState = z.strictObject({
  claimIds: z.array(z.string()),
  level: z.number().int().min(1).max(5),
  solved: z.number().int(),
  attempts: z.number().int(),
  hintsUsed: z.number().int(),
  /** Gợi ý đã dùng và số lần lệch hướng liên tiếp trong bài hiện tại. */
  exHints: z.number().int(),
  exOffTrack: z.number().int(),
  /** Luyện xen kẽ nhiều môn/chủ đề (Rohrer). */
  interleave: z.boolean().default(false),
  /** Trọng tâm người học muốn cho buổi luyện ("thiên về toán", "chỉ bài code"…). */
  focus: z.string().max(MAX_PRACTICE_FOCUS).nullable().default(null),
  /** Đề bài người học tự đưa (dán hoặc chép từ file); bài đầu tiên của buổi là đúng đề này. */
  ownProblem: z.string().max(MAX_OWN_PROBLEM).nullable().default(null),
  /** Buổi "Luyện tiếp" của bài tự đưa: đề đã làm ở buổi trước, nên bài đầu là bài mới cùng mảng, không lặp lại đề. */
  ownShown: z.boolean().default(false),
});
export type PracticeState = z.infer<typeof PracticeState>;

/** Vai extractor: rút mệnh đề nguyên tử và chuỗi suy luận từ một buổi đã học xong. */
export const ExtractTurn = z.strictObject({
  claims: z.array(z.strictObject({
    key: z.string(),
    text: z.string(),
    kind: z.enum(["concept", "fact", "procedure"]),
    nodeId: z.string().nullable(),
  })),
  same: z.array(z.strictObject({ key: z.string(), id: z.string() })),
  /** Bước suy luận: các tiền đề cùng nhau dẫn tới kết luận (A ∧ B ⟹ C). */
  inferences: z.array(z.strictObject({ premises: z.array(z.string()), conclusion: z.string() })),
});
export type ExtractTurn = z.infer<typeof ExtractTurn>;

export const ProbeTurn = z.strictObject({
  learnerModel: z.string(),
  action: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("ask"), questions: z.array(Question) }),
    z.strictObject({ kind: z.literal("done"), summary: z.string(), assessment: Assessment.nullable() }),
  ]),
});
export type ProbeTurn = z.infer<typeof ProbeTurn>;

export const MaterialMeta = z.strictObject({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["text", "pdf", "docx", "document", "slides", "sheet", "ebook", "web", "code", "notebook", "image", "scan", "archive", "audio", "video"]),
  chars: z.number().int(),
  truncated: z.boolean(),
  addedAt: z.string(),
});
export type MaterialMeta = z.infer<typeof MaterialMeta>;

export const PlanNode = z.strictObject({ id: z.string(), title: z.string(), summary: z.string(), dependsOn: z.array(z.string()) });
export type PlanNode = z.infer<typeof PlanNode>;
export const Metalearning = z.strictObject({
  why: z.string(),
  concepts: z.array(z.string()),
  facts: z.array(z.string()),
  procedures: z.array(z.string()),
  how: z.string(),
});
export type Metalearning = z.infer<typeof Metalearning>;
export const PlanTurn = z.strictObject({
  learnerModel: z.string(),
  message: z.string(),
  bigPicture: z.string(),
  metalearning: Metalearning,
  nodes: z.array(PlanNode),
});
export type PlanTurn = z.infer<typeof PlanTurn>;

/** returnNodeId: khi để sau, id bước trong kế hoạch mà gia sư sẽ quay lại trả lời (null nếu chưa biết). */
export const QuestionUpdate = z.strictObject({ id: z.string(), status: z.enum(["answered", "parked"]), returnNodeId: z.string().nullable().default(null) });
export type QuestionUpdate = z.infer<typeof QuestionUpdate>;

export const IllustrateRequest = z.strictObject({ kind: z.enum(["svg", "demo"]), idea: z.string() });
export type IllustrateRequest = z.infer<typeof IllustrateRequest>;

/** Từng loại hành động của teacher, theo kind: mỗi lượt chỉ gửi cho engine các loại lượt đó được dùng. */
export const TEACH_ACTIONS = {
  predict: z.strictObject({ kind: z.literal("predict"), nodeId: z.string(), question: Question }),
  explain: z.strictObject({
    kind: z.literal("explain"), nodeId: z.string(), markdown: z.string(), isRepair: z.boolean(), stepSummary: z.string(),
    method: MethodId.nullable(),
    /** Teacher đề xuất vẽ minh họa cho bài giảng này (vẽ ở nền, không chặn người học); null khi chữ là đủ. */
    illustrate: IllustrateRequest.nullable().default(null),
    /** Đoạn chép nguyên văn từ tài liệu người học mà bài giảng dựa vào; app kiểm từng đoạn có thật trong tài liệu. */
    quotes: z.array(z.string()).default([]),
  }),
  advance: z.strictObject({
    kind: z.literal("advance"), completedNodeId: z.string(), feedback: z.string(), nextNodeId: z.string().nullable(),
    nextPredict: Question.nullable(),
  }),
  explain_back: z.strictObject({ kind: z.literal("explain_back"), question: Question }),
  finish: z.strictObject({ kind: z.literal("finish"), feedback: z.string(), gaps: z.array(z.string()), nextSteps: z.array(z.string()) }),
  reply: z.strictObject({ kind: z.literal("reply"), markdown: z.string(), illustrate: IllustrateRequest.nullable().default(null) }),
};
export const TeachAction = z.discriminatedUnion("kind", [
  TEACH_ACTIONS.predict, TEACH_ACTIONS.explain, TEACH_ACTIONS.advance, TEACH_ACTIONS.explain_back, TEACH_ACTIONS.finish, TEACH_ACTIONS.reply,
]);
export type TeachAction = z.infer<typeof TeachAction>;
// questionUpdates nói về cả lượt nên nằm ở gốc, cạnh learnerModel: để trong action thì model hay đặt nhầm ra gốc, SDK bắt viết lại cả lượt.
// check (câu kiểm tra sau bài giảng) cũng ở gốc vì cùng lý do: model hay đóng action ngay sau bài giảng dài rồi viết check ra ngoài.
// Có giá trị khi action là explain, còn lại null.
/**
 * checkAssessment: gia sư chấm câu kiểm tra người học vừa trả lời, theo câu trả lời, độc lập với việc giảng lại hay sang bước
 * (sang bước dù vẫn sai thì vẫn là sai). Câu mở: verdict là điểm. Câu trắc nghiệm: app đã chấm, gia sư chỉ ghi misconception
 * khi người học chọn sai. Các lượt khác để null.
 */
export const TeachTurn = z.strictObject({
  learnerModel: z.string(), questionUpdates: z.array(QuestionUpdate), action: TeachAction, check: Question.nullable(),
  checkAssessment: CheckAssessment.nullable().default(null),
});
export type TeachTurn = z.infer<typeof TeachTurn>;

export const Trait = z.strictObject({
  dimension: ProfileDimension,
  label: z.string(),
  value: z.string(),
  evidence: z.string(),
  confidence: z.enum(["low", "medium", "high"]),
});
export type Trait = z.infer<typeof Trait>;
export const ProfileSynthesis = z.strictObject({ summary: z.string(), traits: z.array(Trait), teachingAdjustments: z.array(z.string()) });
export type ProfileSynthesis = z.infer<typeof ProfileSynthesis>;
export const ProfileTurn = z.strictObject({
  notes: z.string(),
  action: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("ask"), dimension: ProfileDimension, questions: z.array(Question) }),
    z.strictObject({ kind: z.literal("done"), profile: ProfileSynthesis }),
  ]),
});
export type ProfileTurn = z.infer<typeof ProfileTurn>;

export const Phase = z.enum(["interview", "probe", "report", "plan", "teach", "wrapup", "practice", "done"]);
export type Phase = z.infer<typeof Phase>;
export const QuestionRole = z.enum(["profile", "probe", "predict", "check", "explain_back"]);
export type QuestionRole = z.infer<typeof QuestionRole>;
export const Expect = z.enum(["ask_or_done", "done", "plan", "predict", "explain", "explain_or_advance", "explain_back", "finish", "reply", "read", "extract", "exercise", "coach", "practice_finish", "card", "review", "review_questions", "review_solution", "research", "roadmap", "notes", "illustrate", "adapt"]);
export type Expect = z.infer<typeof Expect>;

export const OpenQuestion = z.strictObject({
  id: z.string(),
  text: z.string(),
  status: z.enum(["open", "answered", "parked"]),
  askedAt: z.string(),
  /** Bước gia sư hẹn quay lại trả lời câu để sau; buổi cũ không có. */
  returnNodeId: z.string().nullable().default(null),
});
export type OpenQuestion = z.infer<typeof OpenQuestion>;

const ev = <T extends z.ZodRawShape>(shape: T) => z.strictObject({ id: z.string(), at: z.string(), ...shape });
export const SessionEvent = z.discriminatedUnion("type", [
  ev({ type: z.literal("goal"), goal: z.string(), context: z.string(), goalType: GoalType }),
  // review: kết quả soát câu dò, câu đoán (câu kiểm tra được soát cùng bài giảng, kết quả nằm ở bài giảng).
  // transfer: câu vận dụng trong tình huống mới (app đặt, ở câu kiểm tra của nút thứ 2, 4, 6…).
  ev({ type: z.literal("question"), role: QuestionRole, nodeId: z.string().nullable(), dimension: ProfileDimension.nullable(), question: Question, review: LectureReview.nullable().optional(), transfer: z.boolean().optional() }),
  // assessment: mức gia sư chấm và chỗ hiểu sai, ở câu kiểm tra chưa đúng hẳn (câu cũ không có). correct vẫn là đúng hẳn hay không.
  ev({ type: z.literal("answer"), answer: Answer, correct: z.boolean().nullable(), assessment: CheckAssessment.nullable().optional() }),
  ev({ type: z.literal("learner_questions"), questionIds: z.array(z.string()) }),
  ev({ type: z.literal("learner_message"), text: z.string() }),
  ev({ type: z.literal("teacher_reply"), markdown: z.string() }),
  ev({ type: z.literal("agent_note"), role: RoleName, text: z.string() }),
  ev({
    type: z.literal("explanation"), nodeId: z.string(), markdown: z.string(), isRepair: z.boolean(), stepSummary: z.string(),
    method: MethodId.nullable(),
    /** Kết quả AI soát bài giảng; null nếu không soát (tắt trong Cài đặt, hoặc bài cũ). */
    review: LectureReview.nullable().optional(),
    /** Đoạn trích từ tài liệu đã được app kiểm là có thật, kèm tên tài liệu chứa nó. */
    quotes: z.array(z.strictObject({ text: z.string(), material: z.string() })).optional(),
  }),
  ev({ type: z.literal("feedback"), nodeId: z.string().nullable(), text: z.string() }),
  ev({ type: z.literal("plan"), message: z.string(), bigPicture: z.string(), metalearning: Metalearning, nodes: z.array(PlanNode) }),
  ev({ type: z.literal("plan_feedback"), text: z.string() }),
  ev({ type: z.literal("plan_accepted") }),
  ev({ type: z.literal("probe_done"), summary: z.string().nullable(), stoppedByLearner: z.boolean() }),
  ev({ type: z.literal("node_done"), nodeId: z.string() }),
  ev({ type: z.literal("finish"), feedback: z.string(), gaps: z.array(z.string()), nextSteps: z.array(z.string()) }),
  ev({ type: z.literal("profile_done"), stoppedByLearner: z.boolean() }),
  ev({ type: z.literal("assessment"), assessment: Assessment }),
  ev({ type: z.literal("material_added"), material: MaterialMeta }),
  // Luyện tập
  ev({ type: z.literal("exercise"), exerciseKind: ExerciseKind, level: z.number().int(), markdown: z.string(), claimIds: z.array(z.string()) }),
  ev({ type: z.literal("attempt"), text: z.string(), wantHint: z.boolean(), solution: z.boolean() }),
  ev({ type: z.literal("coach"), verdict: CoachVerdict, hint: z.string(), feedback: z.string(), solution: z.string().nullable(), review: LectureReview.nullable().optional() }),
  ev({ type: z.literal("practice_end"), summary: z.string(), project: z.string() }),
  // Minh họa cho một bài giảng hoặc bài luyện: SVG đã lọc, hoặc HTML chạy trong iframe sandbox.
  // Ý người học tự viết lại sau giờ nghỉ (chế độ lan tỏa).
  ev({ type: z.literal("reflection"), text: z.string() }),
  ev({ type: z.literal("illustration"), forEventId: z.string(), kind: z.enum(["svg", "interactive"]), title: z.string(), caption: z.string(), content: z.string() }),
]);
export type SessionEvent = z.infer<typeof SessionEvent>;
/** Một event chưa gắn id/at, dùng khi tạo event mới. */
export type NewEvent = SessionEvent extends infer E ? (E extends SessionEvent ? Omit<E, "id" | "at"> : never) : never;

export const TurnState = z.strictObject({
  status: z.enum(["idle", "running", "error"]),
  role: RoleName.nullable(),
  expect: Expect.nullable(),
  error: z.string().nullable(),
  startedAt: z.string().nullable(),
});
export type TurnState = z.infer<typeof TurnState>;

export const UsageEntry = z.strictObject({
  at: z.string(),
  role: RoleName,
  engine: z.union([EngineId, z.literal("fake")]),
  model: z.string().nullable(),
  effort: Effort.nullable(),
  input: z.number(),
  output: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  durationMs: z.number(),
});
export type UsageEntry = z.infer<typeof UsageEntry>;

export const SessionPlan = z.strictObject({ message: z.string(), bigPicture: z.string(), metalearning: Metalearning, nodes: z.array(PlanNode) });
export type SessionPlan = z.infer<typeof SessionPlan>;

export const Session = z.strictObject({
  id: z.string(),
  kind: z.enum(["learn", "profile", "practice"]),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  goal: z.string(),
  context: z.string(),
  goalType: GoalType,
  /** Model và mức suy nghĩ riêng của buổi; file cũ dùng Cài đặt. */
  modelOverride: SessionModel.nullable().default(null),
  /** Buổi gốc của chuỗi ôn tập; null nếu đây không phải buổi ôn. File cũ không có trường này → null. */
  reviewOf: z.string().nullable().default(null),
  /**
   * Buổi ôn chấm theo câu dò (xem reviewAccuracy). Chỉ buổi ôn tạo từ bản có cách chấm này mới có; buổi cũ (false) chấm như trước,
   * vì lịch ôn được tính lại từ lịch sử mỗi lần mở app: đổi cách chấm buổi đã xong sẽ làm xô lệch lịch đang có.
   */
  gradeByProbe: z.boolean().default(false),
  /** Lúc buổi chuyển sang "xong", ghi một lần. Lịch ôn tính từ đây, không trôi theo các thao tác sau đó (ghi đồ thị, minh họa…). */
  completedAt: z.string().nullable().default(null),
  /** Lúc đã ghi buổi này vào đồ thị tri thức; null nếu chưa. */
  graphedAt: z.string().nullable().default(null),
  /** Rút mệnh đề giữa buổi: id của event cuối đã được ghi vào đồ thị. Lần rút sau (kể cả cuối buổi) chỉ lấy phần sau nó. */
  graphedThrough: z.string().nullable().default(null),
  /** Lúc vai tìm nguồn bắt đầu chạy nền cho buổi này; null khi không chạy. */
  researchStartedAt: z.string().nullable().default(null),
  /** Trạng thái buổi luyện tập; null với buổi học và phỏng vấn. */
  practice: PracticeState.nullable().default(null),
  /** Nguồn đọc thêm đã tìm cho buổi này. */
  sources: z.array(Source).default([]),
  /** Buổi này là một mục trong lộ trình dài hạn của môn. */
  roadmapItemId: z.string().nullable().default(null),
  phase: Phase,
  learnerModel: z.string(),
  probeSummary: z.string().nullable(),
  materials: z.array(MaterialMeta),
  assessment: Assessment.nullable(),
  plan: SessionPlan.nullable(),
  planAccepted: z.boolean(),
  currentNodeId: z.string().nullable(),
  completedNodeIds: z.array(z.string()),
  pending: z.strictObject({ role: QuestionRole, nodeId: z.string().nullable(), questions: z.array(Question) }).nullable(),
  openQuestions: z.array(OpenQuestion),
  /** Id các tin nhắn người học chưa được đưa vào một lượt thành công. */
  unreadMessages: z.array(z.string()).default([]),
  events: z.array(SessionEvent),
  turn: TurnState,
  usage: z.array(UsageEntry),
});
export type Session = z.infer<typeof Session>;

export const LearnerInput = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("message"), text: z.string().max(4000) }),
  z.strictObject({ type: z.literal("answers"), answers: z.array(AnswerInput).max(10) }),
  z.strictObject({ type: z.literal("stop_probe") }),
  z.strictObject({ type: z.literal("stop_interview") }),
  z.strictObject({ type: z.literal("plan_accept") }),
  z.strictObject({ type: z.literal("plan_revise"), feedback: z.string().max(4000) }),
  z.strictObject({ type: z.literal("retry") }),
  z.strictObject({ type: z.literal("continue_learning") }),
  z.strictObject({ type: z.literal("end_session") }),
  // exerciseId: bài người học đang thấy lúc bấm; tab khác đã sang bài khác thì server từ chối, không tính nhầm sang bài mới.
  z.strictObject({ type: z.literal("practice_attempt"), text: z.string().max(8000), wantHint: z.boolean(), exerciseId: z.string().optional() }),
  z.strictObject({ type: z.literal("practice_solution"), exerciseId: z.string().optional() }),
  z.strictObject({ type: z.literal("practice_next"), exerciseId: z.string().optional() }),
  z.strictObject({ type: z.literal("practice_end"), exerciseId: z.string().optional() }),
  z.strictObject({ type: z.literal("reflection"), text: z.string().max(4000) }),
]);
export type LearnerInput = z.infer<typeof LearnerInput>;

export const MetricId = z.enum(Object.keys(METRICS) as (keyof typeof METRICS)[]);
export type MetricId = z.infer<typeof MetricId>;
export const MetricSample = z.strictObject({ value: z.number().nullable(), n: z.number().int().nonnegative() });
export type MetricSample = z.infer<typeof MetricSample>;

/** Thử nghiệm cách học (Scott Young): đổi một điều, đo trong vài buổi, giữ cái hiệu quả. */
export const Experiment = z.strictObject({
  id: z.string(),
  hypothesis: z.string(),
  try: z.string(),
  measure: z.string(),
  metric: MetricId.optional(),
  baseline: MetricSample.optional(),
  sessions: z.number().int(),
  startedAt: z.string(),
  /** Số buổi học đã xong lúc bắt đầu, để biết đã thử được bao nhiêu buổi. */
  sessionsAtStart: z.number().int(),
  status: z.enum(["running", "kept", "adjusted", "dropped"]),
  verdict: z.string().nullable(),
});
export type Experiment = z.infer<typeof Experiment>;

export const LearnerProfile = z.strictObject({
  version: z.literal(1),
  updatedAt: z.string(),
  interviewSessionId: z.string().nullable(),
  summary: z.string(),
  traits: z.array(Trait),
  teachingAdjustments: z.array(z.string()),
  experiments: z.array(Experiment).default([]),
  /** Lần cuối chỉnh hồ sơ theo hành vi thật. */
  adaptedAt: z.string().nullable().default(null),
});
export type LearnerProfile = z.infer<typeof LearnerProfile>;

export type CalibrationBin = { from: number; to: number; answered: number; avgConfidence: number | null; accuracy: number | null };
export type Calibration = { answered: number; avgConfidence: number | null; accuracy: number | null; gap: number | null; bins?: CalibrationBin[] };
