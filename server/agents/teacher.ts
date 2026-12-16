import { topoOrder } from "../../shared/plan";
import { claimLine } from "../../shared/graph";
import { z } from "zod";
import { Question, TEACH_ACTIONS, TeachTurn, type CheckAssessment, type Expect, type NewEvent, type OpenQuestion, type QuestionUpdate, type Session } from "../../shared/schemas";
import { wrapupParts } from "../../shared/wrapup";
import { selectExcerpts } from "../materials";
import { formatAnswer, formatCalibration, formatMaterials, formatMessages, formatOpenQuestions, formatPlanStatus, formatProfile, formatQuestion, formatSources } from "./context";
import { checkGradedChoice, checkOpen, goalSection, join, withEvents, type Role, type RoleContext } from "./role";

export const MAX_MARKDOWN = 4000;
/** Đoạn trích ngắn hơn chừng này không chứng minh được gì (một cụm từ có trong mọi tài liệu). */
export const MIN_QUOTE = 15;
export const MAX_QUOTES = 3;

/** Chữ ghép hay gặp trong chữ đọc từ PDF. Không dùng NFKC: nó đổi cả chữ số mũ (10² thành 102), trích sai một số vẫn khớp. */
const LIGATURES: Record<string, string> = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };

/**
 * Chuẩn hóa để so đoạn trích với tài liệu: chữ ghép, gạch nối mềm, dấu nháy cong, các loại gạch ngang, dấu "…", khoảng trắng.
 * Chữ bị ngắt dòng bằng gạch nối ("deriva-" xuống dòng "tive") được nối lại ở cả hai phía, chỉ khi hai bên gạch là chữ cái:
 * dấu trừ ở cuối dòng ("f(a+h) -") vẫn giữ. Không bỏ dấu tiếng Việt hay chữ số: đổi một chữ số là trích sai.
 */
const quoteNorm = (t: string) =>
  t.normalize("NFC").replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c).replace(/\u00ad/g, "").replace(/[‐‑‒–—―−]/g, "-").replace(/…/g, "...")
    .replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ").replace(/(\p{L})- (\p{L})/gu, "$1$2").trim().toLowerCase();

/** Tài liệu chứa nguyên văn đoạn trích (đã chuẩn hóa); null nếu không tài liệu nào có. */
export function findQuote(materials: RoleContext["materials"], quote: string): string | null {
  const q = quoteNorm(quote);
  return materials.find((m) => quoteNorm(m.text).includes(q))?.meta.name ?? null;
}

/**
 * Đoạn trích giữ lại: đủ dài và có nguyên văn trong tài liệu, tối đa MAX_QUOTES. Đoạn không kiểm được thì bỏ, không trả lượt
 * về: trích dẫn là phần phụ, model chỉ có hai lần thử, trích lệch vài chữ hai lần không được làm mất cả bài giảng.
 */
function verifiedQuotes(materials: RoleContext["materials"], quotes: string[]): { text: string; material: string }[] {
  return quotes.flatMap((q) => {
    const material = q.trim().length >= MIN_QUOTE ? findQuote(materials, q) : null;
    return material ? [{ text: q.trim(), material }] : [];
  }).slice(0, MAX_QUOTES);
}
export const MATERIAL_BUDGET = 8000;
/** Đoạn tài liệu gia sư đọc ở lượt này (theo bước đang dạy); reviewer đối chiếu với đúng các đoạn đó. */
export function teacherExcerpts(ctx: Pick<RoleContext, "session" | "materials">): string {
  const s = ctx.session;
  const node = s.plan?.nodes.find((n) => n.id === s.currentNodeId) ?? null;
  return selectExcerpts(ctx.materials, node ? `${node.title} ${node.summary}` : s.goal, MATERIAL_BUDGET);
}

/** Nút kế tiếp: nút đầu tiên theo topoOrder chưa xong và khác nút hiện tại. */
export function nextNodeId(s: Session): string | null {
  if (!s.plan) return null;
  return topoOrder(s.plan.nodes).find((id) => id !== s.currentNodeId && !s.completedNodeIds.includes(id)) ?? null;
}

export function transferDue(s: Session): boolean {
  return s.completedNodeIds.length % 2 === 1;
}

export function checkQuestion(q: Parameters<typeof checkGradedChoice>[0], label: string): string[] {
  return q.kind === "choice" ? checkGradedChoice(q, label) : checkOpen(q, label);
}

/**
 * Id đầy đủ của câu hỏi người học (đang mở hoặc để sau) mà update nhắc tới, hoặc null.
 * Model đôi khi chỉ chép 8 ký tự đầu của id: nhận phần đầu ấy nếu nó dài từ 6 ký tự và chỉ khớp một câu,
 * thay vì bắt chạy lại cả lượt.
 */
function resolveQuestionId(list: OpenQuestion[], id: string): string | null {
  const live = list.filter((q) => q.status !== "answered");
  if (live.some((q) => q.id === id)) return id;
  const hits = id.length >= 6 ? live.filter((q) => q.id.startsWith(id)) : [];
  return hits.length === 1 ? hits[0].id : null;
}

function checkUpdates(s: Session, updates: QuestionUpdate[]): string[] {
  const nodes = new Set(s.plan?.nodes.map((n) => n.id));
  return [
    ...updates.filter((u) => resolveQuestionId(s.openQuestions, u.id) === null)
      .map((u) => `questionUpdates: id "${u.id}" không phải câu hỏi đang mở hay để sau.`),
    ...updates.filter((u) => u.status === "parked" && u.returnNodeId !== null && !nodes.has(u.returnNodeId))
      .map((u) => `questionUpdates: returnNodeId "${u.returnNodeId}" không phải id bước trong kế hoạch (để null nếu chưa biết).`),
  ];
}

function applyUpdates(list: OpenQuestion[], updates: QuestionUpdate[]): OpenQuestion[] {
  const m = new Map(updates.map((u) => [resolveQuestionId(list, u.id), u]));
  return list.map((q) => {
    const u = m.get(q.id);
    return u ? { ...q, status: u.status, returnNodeId: u.status === "parked" ? u.returnNodeId : q.returnNodeId } : q;
  });
}

/** Các loại hành động mỗi loại lượt được dùng. */
const ALLOWED: Partial<Record<Expect, (keyof typeof TEACH_ACTIONS)[]>> = {
  predict: ["predict"], explain: ["explain"], explain_or_advance: ["explain", "advance"], explain_back: ["explain_back"], finish: ["finish"], reply: ["reply"],
};

type AnswerEvent = Extract<Session["events"][number], { type: "answer" }>;

/** Câu trả lời mới nhất của câu kiểm tra mới nhất ở nút hiện tại. */
function latestCheck(s: Session): { index: number; answer: AnswerEvent; kind: "choice" | "open"; transfer?: boolean } | null {
  const q = s.events.findLast((e) => e.type === "question" && e.role === "check" && e.nodeId === s.currentNodeId);
  if (q?.type !== "question") return null;
  const index = s.events.findLastIndex((e) => e.type === "answer" && e.answer.questionId === q.question.id);
  if (index < 0) return null;
  return { index, answer: s.events[index] as AnswerEvent, kind: q.question.kind, transfer: q.transfer };
}

/** Câu trả lời chưa có điểm của câu kiểm tra mở mới nhất ở nút hiện tại (null nếu câu mới nhất là trắc nghiệm hay đã chấm). */
function ungradedOpenCheck(s: Session) {
  const c = latestCheck(s);
  return c && c.kind === "open" && c.answer.correct === null ? c : null;
}

/** Câu kiểm tra trắc nghiệm vừa chọn sai (không phải "Không biết"): gia sư ghi người học đang hiểu sai gì. */
function wrongChoiceCheck(s: Session) {
  const c = latestCheck(s);
  return c && c.kind === "choice" && c.answer.correct === false && !c.answer.answer.dontKnow && !c.answer.assessment ? c : null;
}

/** Lượt ngay sau một câu kiểm tra mở (người học có trả lời, không chọn "Không biết"): gia sư phải chấm trong checkAssessment. */
const openToGrade = (s: Session) => {
  const open = ungradedOpenCheck(s);
  return open && !open.answer.answer.dontKnow ? open : null;
};

/**
 * Ghi kết quả câu kiểm tra vừa trả lời. Câu mở: điểm của gia sư ("Không biết" luôn là sai); chưa đúng hẳn thì giữ mức chấm và
 * chỗ hiểu sai trên câu trả lời. Câu trắc nghiệm: app đã chấm, chỉ thêm chỗ hiểu sai khi chọn sai.
 */
function recordCheck(s: Session, given: CheckAssessment | null, a: TeachTurn["action"]): Session {
  const put = (index: number, ev: AnswerEvent): Session => ({ ...s, events: s.events.map((e, i) => (i === index ? ev : e)) });
  const open = ungradedOpenCheck(s);
  if (open) {
    if (open.answer.answer.dontKnow) return put(open.index, { ...open.answer, correct: false });
    // Không có điểm (kết quả cũ, trước khi có checkAssessment) thì suy từ quyết định: sang bước mới = đã nắm, giảng lại = chưa.
    const got = given ?? (a.kind === "advance" ? { verdict: "correct" as const, misconception: null } : a.kind === "explain" && a.isRepair ? { verdict: "incorrect" as const, misconception: null } : null);
    if (!got) return s;
    const correct = got.verdict === "correct";
    return put(open.index, { ...open.answer, correct, ...(correct ? {} : { assessment: { verdict: got.verdict, misconception: got.misconception?.trim() || null } }) });
  }
  const wrong = wrongChoiceCheck(s);
  const m = given?.misconception?.trim();
  return wrong && m ? put(wrong.index, { ...wrong.answer, assessment: { verdict: "incorrect", misconception: m } }) : s;
}

const VERDICT_VI = { correct: "đúng", partial: "đúng một phần", incorrect: "sai", unclear: "chưa rõ" } as const;

/** Nút mà câu kiểm tra cuối cùng chưa trả lời đúng hẳn (kể cả khi gia sư đã cho sang bước), kèm chỗ hiểu sai nếu có. */
function checkGaps(s: Session): string {
  const last = new Map<string, { prompt: string; a: AnswerEvent }>();
  const qs = new Map(s.events.flatMap((e) => (e.type === "question" && e.role === "check" && e.nodeId ? [[e.question.id, { nodeId: e.nodeId, prompt: e.question.prompt }] as const] : [])));
  for (const e of s.events) {
    const q = e.type === "answer" ? qs.get(e.answer.questionId) : undefined;
    if (q && e.type === "answer") last.set(q.nodeId, { prompt: q.prompt, a: e });
  }
  const lines = [...last].filter(([, x]) => x.a.correct === false).map(([nodeId, { prompt, a }]) => {
    const title = s.plan?.nodes.find((n) => n.id === nodeId)?.title ?? nodeId;
    const verdict = a.answer.dontKnow ? "không biết" : VERDICT_VI[a.assessment?.verdict ?? "incorrect"];
    return `- ${title}: "${prompt.slice(0, 160)}" → ${verdict}${a.assessment?.misconception ? `; hiểu sai: ${a.assessment.misconception}` : ""}`;
  });
  return lines.length ? `\n\n# Chỗ hổng câu kiểm tra đã ghi\nCâu kiểm tra cuối của các bước này chưa đúng hẳn (có bước đã sang dù chưa nắm). Đưa những chỗ này vào gaps, nói rõ điều cần sửa.\n${lines.join("\n")}` : "";
}

/** Số lần đã giảng lại (isRepair) ở nút hiện tại. */
const repairs = (s: Session) => s.events.filter((e) => e.type === "explanation" && e.nodeId === s.currentNodeId && e.isRepair).length;

const TASKS: Record<string, (ctx: RoleContext) => string> = {
  reply: () => "Trả lời ngắn, không quá 200 từ (kind 'reply'), các tin nhắn ở mục 'Tin nhắn của người học'. Làm theo yêu cầu đổi hướng nếu hợp mục tiêu; không lộ đáp án câu đang chờ. Muốn có hình thì điền illustrate; không cần thì để null. Giữ check: null.",
  predict: (ctx) => `Đưa câu đoán (kind 'predict') cho nút hiện tại "${ctx.session.currentNodeId}", trước khi giảng.`,
  explain: ({ session }) => "Giảng một bước (kind 'explain', isRepair: false) dựa trên câu đoán và suy nghĩ của người học nếu có. "
    + (transferDue(session) ? "Đặt câu vận dụng cho `check` (câu mở, kind 'open') trong tình huống khác hẳn bài giảng và các bước trước." : "Kèm câu kiểm tra."),
  explain_or_advance: (ctx) => {
    const next = nextNodeId(ctx.session);
    const open = openToGrade(ctx.session);
    return [
      "Người học vừa trả lời câu kiểm tra.",
      ...(open
        ? ["- Đó là câu mở: chấm câu trả lời vào `checkAssessment`, độc lập với việc giảng lại hay sang bước dưới đây. `verdict`: \"correct\" (đúng ý chính), \"partial\" (đúng một phần, thiếu ý quan trọng), \"incorrect\" (sai), \"unclear\" (quá ngắn hay lạc đề, không chấm được). `misconception`: một câu nói người học đang hiểu sai điều gì; null nếu đúng hay không đoán được."]
        : wrongChoiceCheck(ctx.session)
          ? ["- Họ chọn sai (app đã chấm). Nếu lựa chọn và suy nghĩ của họ cho thấy họ đang hiểu sai điều gì, ghi vào `checkAssessment` (`verdict: \"incorrect\"`, `misconception`: một câu); không đoán được thì để `checkAssessment: null`."]
          : []),
      ...(open?.transfer ? ["- Với câu vận dụng vừa rồi, chấm cả việc chọn đúng ý và lý do chọn ý đó."] : []),
      "- Nếu họ chưa nắm (sai, hoặc đúng mà suy nghĩ cho thấy hiểu sai): kind 'explain' với isRepair: true, giảng một bước nhỏ hơn từ góc khác, kèm câu kiểm tra mới.",
      `- Nếu họ đã nắm: kind 'advance' với completedNodeId: ${ctx.session.currentNodeId}, nextNodeId: ${next ?? "null"}${next ? ", kèm nextPredict là câu đoán cho nút đó" : ", nextPredict: null (đây là nút cuối)"}.`,
      ...(repairs(ctx.session) >= 3
        ? [`- Đã giảng lại ${repairs(ctx.session)} lần ở nút này. Đừng lặp lại cách cũ: nếu vẫn chưa nắm, giảng một tiền đề nhỏ hơn mà họ còn thiếu; hoặc 'advance' kèm feedback ghi rõ chỗ còn hổng để ôn sau, tránh để người học kẹt và nản.`]
        : []),
    ].join("\n");
  },
  explain_back: (ctx) => {
    const { explain, reflect } = wrapupParts(ctx.settings.enabledMethods);
    const ask = explain && reflect ? "giải thích lại toàn bộ, rồi viết 3 điều rút ra và 3 bước tiếp theo"
      : explain ? "giải thích lại toàn bộ" : "viết 3 điều rút ra và 3 bước tiếp theo";
    return `Đã học xong mọi nút. Đưa câu mở (kind 'explain_back', method '${explain ? "feynman" : "reflection"}') xin người học ${ask}.`;
  },
  // Buổi có thể không có bước tự tổng kết (người học tắt cả hai phương pháp): khi đó không có lời giải thích lại nào để chấm.
  finish: (ctx) => (ctx.session.events.some((e) => e.type === "question" && e.role === "explain_back")
    ? "Tổng kết (kind 'finish') dựa trên phần tổng kết người học vừa viết: lời giải thích lại (nếu có) thì đóng vai người nghe chưa biết gì, chỉ ra bước bị bỏ qua hoặc nói mơ hồ (gaps); 3 bước tiếp theo (nếu có) thì góp ý cho cụ thể, làm được (nextSteps); ghi nhận điều làm tốt (feedback). Phần nào người học không viết thì tự rút từ các bước đã học và mô hình người học."
    : "Tổng kết (kind 'finish'): buổi này không có bước người học tự tổng kết (đã tắt trong Cài đặt). Dựa trên các bước đã học và mô hình người học, ghi nhận điều họ làm tốt (feedback), chỉ ra chỗ còn hổng hoặc lung lay (gaps) và gợi ý bước tiếp cụ thể (nextSteps).") + checkGaps(ctx.session),
};

/** Diễn biến nguyên văn của nút hiện tại (hoặc phần tổng kết khi đã hết nút). */
function currentNodeLog(s: Session): string {
  const answers = new Map<string, Extract<Session["events"][number], { type: "answer" }>>();
  for (const e of s.events) if (e.type === "answer") answers.set(e.answer.questionId, e);
  const nodeId = s.currentNodeId;
  const mine = s.events.filter((e) => (nodeId ? "nodeId" in e && e.nodeId === nodeId : e.type === "question" && e.role === "explain_back"));
  // Giảng lại nhiều lần thì prompt phình ra: chỉ giữ nguyên văn từ bài giảng gần thứ nhì trở đi, phần cũ hơn rút gọn.
  const explIdx = mine.flatMap((e, i) => (e.type === "explanation" ? [i] : []));
  const cutoff = explIdx.length >= 2 ? explIdx[explIdx.length - 2] : 0;
  const lines: string[] = [];
  mine.forEach((e, i) => {
    const old = i < cutoff;
    if (e.type === "question") {
      const a = answers.get(e.question.id);
      const label = { predict: "Câu đoán", check: "Câu kiểm tra", explain_back: "Câu tổng kết", probe: "Câu dò", profile: "Câu hồ sơ" }[e.role];
      if (old) {
        const verdict = !a ? "chưa trả lời" : a.answer.dontKnow ? "không biết" : a.correct === true ? "đúng" : a.correct === false ? "sai" : "đã trả lời";
        lines.push(`## ${label} (trước, rút gọn)\n${e.question.prompt.slice(0, 200)} → ${verdict}`);
      } else {
        const secs = a ? (Date.parse(a.at) - Date.parse(e.at)) / 1000 : null;
        lines.push(`## ${label}\n${a ? formatAnswer(e.question, a.answer, a.correct, Number.isFinite(secs) ? secs : null) : `${formatQuestion(e.question, false)}\n(chưa trả lời)`}`);
      }
    } else if (e.type === "explanation") {
      lines.push(old ? `## Bài giảng trước (tóm tắt)\n${e.stepSummary}` : `## Bài giảng${e.isRepair ? " (sửa hiểu sai)" : ""}\n${e.markdown}`);
    } else if (e.type === "feedback") {
      lines.push(`## Nhận xét\n${e.text}`);
    }
  });
  return lines.length ? `# Diễn biến ở ${nodeId ? `nút hiện tại (${nodeId})` : "phần tổng kết"}\n${lines.join("\n\n")}` : "";
}

/** Các nút trước chỉ giữ tóm tắt 1 dòng (stepSummary cuối cùng của mỗi nút). */
function earlierSteps(s: Session): string {
  const last = new Map<string, string>();
  for (const e of s.events) if (e.type === "explanation" && e.nodeId !== s.currentNodeId) last.set(e.nodeId, e.stepSummary);
  if (!last.size) return "";
  return `# Các bước đã học\n${[...last].map(([id, sum]) => `- ${id}: ${sum}`).join("\n")}`;
}

export const teacher: Role<TeachTurn> = {
  name: "teacher",
  schema: TeachTurn,

  // Schema gồm mọi loại hành động khiến model hay trộn trường của loại này vào loại khác, và SDK bắt viết lại.
  schemaFor(expect) {
    const kinds = (ALLOWED[expect] ?? []).map((k) => TEACH_ACTIONS[k]);
    if (!kinds.length) return TeachTurn;
    const action = kinds.length === 1 ? kinds[0] : z.discriminatedUnion("kind", kinds as [typeof kinds[number], ...typeof kinds]);
    // Lượt chỉ giảng thì bắt buộc có câu kiểm tra; lượt có thể sang bước mới thì null khi sang bước.
    return TeachTurn.extend({ action, ...(expect === "explain" ? { check: Question } : {}) }) as unknown as z.ZodType<TeachTurn>;
  },

  prompt(ctx) {
    const s = ctx.session;
    const node = s.plan?.nodes.find((n) => n.id === s.currentNodeId) ?? null;
    // Phần ít đổi đứng trước, phần đổi theo từng lượt đứng sau: Gemini tự dùng lại cache theo tiền tố của prompt, nên tài
    // liệu (dài nhất, giữ nguyên suốt một bước) không bị tính lại chỉ vì độ lệch tự tin hay mô hình người học vừa đổi.
    return join([
      goalSection(s),
      formatMaterials(teacherExcerpts(ctx)),
      formatSources(ctx.sources),
      node ? `# Nút hiện tại: ${node.id} — ${node.title}\n${node.summary}` : "",
      ctx.priorClaims?.length
        ? `# Kiến thức cũ liên quan tới bước này\nMệnh đề người học đã học ở buổi khác, kèm mức hiểu. Nối bài giảng vào đây khi hợp; mệnh đề "chưa chắc" có thể là chỗ cần sửa trước.\n${ctx.priorClaims.map((c) => claimLine(c)).join("\n")}`
        : "",
      ctx.profile ? formatProfile(ctx.profile, ctx.calibration) : formatCalibration(ctx.calibration),
      s.learnerModel ? `# Mô hình người học hiện tại\n${s.learnerModel}` : "",
      formatPlanStatus(s),
      earlierSteps(s),
      currentNodeLog(s),
      formatOpenQuestions(s),
      formatMessages(s),
      `# Việc cần làm lượt này\n${(TASKS[ctx.expect] ?? TASKS.finish)(ctx)}`,
    ]);
  },

  check(ctx, out) {
    const s = ctx.session;
    const a = out.action;
    const allowed = ALLOWED[ctx.expect] ?? [];
    if (!allowed.includes(a.kind)) {
      return [`Lượt này chỉ được dùng kind: ${allowed.join(" hoặc ")} (đang là '${a.kind}').`];
    }
    const errs: string[] = [];
    switch (a.kind) {
      case "reply":
        if (!a.markdown.trim()) errs.push("markdown không được rỗng.");
        if (a.markdown.length > MAX_MARKDOWN) errs.push(`Lời trả lời quá dài (${a.markdown.length} ký tự, tối đa ${MAX_MARKDOWN}). Hãy trả lời ngắn hơn.`);
        break;
      case "predict":
        if (a.nodeId !== s.currentNodeId) errs.push(`nodeId phải là nút hiện tại "${s.currentNodeId}".`);
        errs.push(...checkQuestion(a.question, "question"));
        break;
      case "explain":
        if (a.nodeId !== s.currentNodeId) errs.push(`nodeId phải là nút hiện tại "${s.currentNodeId}".`);
        if (ctx.expect === "explain" && a.isRepair) errs.push("Bài giảng đầu tiên của nút phải có isRepair: false.");
        // Giảng lại sau câu kiểm tra là sửa hiểu sai: chấm câu kiểm tra mở và đếm số lần giảng lại đều dựa vào cờ này.
        if (ctx.expect === "explain_or_advance" && !a.isRepair) errs.push("Giảng lại sau câu kiểm tra phải có isRepair: true.");
        if (!a.markdown.trim()) errs.push("markdown không được rỗng.");
        if (a.markdown.length > MAX_MARKDOWN) errs.push(`Bài giảng quá dài (${a.markdown.length} ký tự, tối đa ${MAX_MARKDOWN}). Hãy giảng một bước ngắn hơn.`);
        if (!a.stepSummary.trim()) errs.push("stepSummary không được rỗng.");
        if (!out.check) errs.push("Lượt giảng cần check (ở gốc JSON, cạnh action) là câu kiểm tra.");
        else if (!a.isRepair && transferDue(s) && out.check.kind !== "open") errs.push("Câu vận dụng phải là câu mở (kind 'open').");
        else errs.push(...checkQuestion(out.check, "check"));
        break;
      case "advance": {
        const next = nextNodeId(s);
        if (a.completedNodeId !== s.currentNodeId) errs.push(`completedNodeId phải là nút hiện tại "${s.currentNodeId}".`);
        if (a.nextNodeId !== next) errs.push(`nextNodeId phải là ${next === null ? "null (đây là nút cuối)" : `"${next}"`}.`);
        if (next && !a.nextPredict) errs.push("Cần nextPredict là câu đoán cho nút kế tiếp.");
        if (!next && a.nextPredict) errs.push("Nút cuối: nextPredict phải là null.");
        if (a.nextPredict) errs.push(...checkQuestion(a.nextPredict, "nextPredict"));
        if (!a.feedback.trim()) errs.push("feedback không được rỗng.");
        break;
      }
      case "explain_back":
        if (a.question.kind !== "open") errs.push("Câu tổng kết phải là câu mở (kind 'open').");
        else errs.push(...checkOpen(a.question, "question"));
        break;
      case "finish":
        if (!a.feedback.trim()) errs.push("feedback không được rỗng.");
        break;
    }
    // Câu hỏi người học tự đặt có thể được trả lời ở bất kỳ lượt nào, kể cả lúc tổng kết.
    if (ctx.expect === "explain_or_advance" && out.checkAssessment === null && openToGrade(s)) {
      errs.push("Câu kiểm tra vừa rồi là câu mở: điền checkAssessment (verdict: correct, partial, incorrect hay unclear; misconception: người học hiểu sai gì, hay null). Chấm theo câu trả lời, độc lập với việc giảng lại hay sang bước.");
    }
    errs.push(...checkUpdates(s, out.questionUpdates));
    return errs;
  },

  apply(ctx, out) {
    const a = out.action;
    const s = ctx.expect === "explain_or_advance" ? recordCheck(ctx.session, out.checkAssessment, a) : ctx.session;
    const lm = { learnerModel: out.learnerModel, openQuestions: applyUpdates(s.openQuestions, out.questionUpdates) };
    switch (a.kind) {
      case "reply":
        return {
          session: withEvents(ctx, s, [{ type: "teacher_reply", markdown: a.markdown }], lm),
          next: null,
        };
      case "predict": {
        const question = { ...a.question, id: ctx.newId() };
        return {
          session: withEvents(ctx, s, [{ type: "question", role: "predict", nodeId: a.nodeId, dimension: null, question }], {
            ...lm, pending: { role: "predict", nodeId: a.nodeId, questions: [question] },
          }),
          next: null,
        };
      }
      case "explain": {
        const check = { ...out.check!, id: ctx.newId() };
        return {
          session: withEvents(ctx, s, [
            {
              type: "explanation", nodeId: a.nodeId, markdown: a.markdown, isRepair: a.isRepair, stepSummary: a.stepSummary, method: a.method, review: null,
              // Trích dẫn kiểm bằng code, không nhờ AI: chỉ đoạn có nguyên văn trong tài liệu mới tới người học.
              ...(() => { const quotes = verifiedQuotes(ctx.materials, a.quotes); return quotes.length ? { quotes } : {}; })(),
            },
            { type: "question", role: "check", nodeId: a.nodeId, dimension: null, question: check, ...(!a.isRepair && transferDue(s) ? { transfer: true } : {}) },
          ], { ...lm, pending: { role: "check", nodeId: a.nodeId, questions: [check] } }),
          next: null,
        };
      }
      case "advance": {
        const completed = [...s.completedNodeIds, a.completedNodeId];
        const events: NewEvent[] = [
          { type: "feedback", nodeId: a.completedNodeId, text: a.feedback },
          { type: "node_done", nodeId: a.completedNodeId },
        ];
        if (a.nextNodeId && a.nextPredict) {
          const question = { ...a.nextPredict, id: ctx.newId() };
          events.push({ type: "question", role: "predict", nodeId: a.nextNodeId, dimension: null, question });
          return {
            session: withEvents(ctx, s, events, {
              ...lm, completedNodeIds: completed, currentNodeId: a.nextNodeId,
              pending: { role: "predict", nodeId: a.nextNodeId, questions: [question] },
            }),
            next: null,
          };
        }
        const { explain, reflect } = wrapupParts(ctx.settings.enabledMethods);
        return {
          session: withEvents(ctx, s, events, { ...lm, completedNodeIds: completed, currentNodeId: null, phase: "wrapup", pending: null }),
          next: { role: "teacher", expect: explain || reflect ? "explain_back" : "finish" },
        };
      }
      case "explain_back": {
        const question = { ...a.question, id: ctx.newId() };
        return {
          session: withEvents(ctx, s, [{ type: "question", role: "explain_back", nodeId: null, dimension: null, question }], {
            ...lm, phase: "wrapup", pending: { role: "explain_back", nodeId: null, questions: [question] },
          }),
          next: null,
        };
      }
      case "finish":
        return {
          session: withEvents(ctx, s, [{ type: "finish", feedback: a.feedback, gaps: a.gaps, nextSteps: a.nextSteps }], { ...lm, phase: "done", pending: null }),
          next: null,
        };
    }
  },
};
