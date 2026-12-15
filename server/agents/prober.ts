import { ProbeTurn } from "../../shared/schemas";
import { selectExcerpts } from "../materials";
import { formatAnswer, formatMaterials, formatMessages, formatProfile, formatSourceSession } from "./context";
import { checkGradedChoice, goalSection, join, questionAnswers, questionCount, withEvents, type Role, type RoleContext } from "./role";

/** Đoạn tài liệu câu dò dựa vào (theo mục tiêu và bối cảnh); reviewer đối chiếu với đúng các đoạn đó. */
export const proberExcerpts = (ctx: Pick<RoleContext, "session" | "materials">): string =>
  selectExcerpts(ctx.materials, `${ctx.session.goal} ${ctx.session.context}`, 24_000);

export const MAX_PROBE = 20;

export const prober: Role<ProbeTurn> = {
  name: "prober",
  schema: ProbeTurn,

  prompt(ctx) {
    const s = ctx.session;
    const asked = questionCount(s, "probe");
    const qa = questionAnswers(s, ["probe"]).filter((x) => x.a);
    const task = ctx.expect === "done"
      ? "Kết thúc ngay (kind 'done'): tổng hợp từ các câu đã trả lời, không hỏi thêm."
      : `Đã hỏi ${asked}/${MAX_PROBE} câu. Hỏi tiếp 1–3 câu trắc nghiệm (kind 'ask'), hoặc kết thúc (kind 'done') nếu đã đủ thông tin.`;
    const assessmentNote = s.goalType === "check"
      ? "Đây là buổi \"Kiểm tra mức độ\": khi kết thúc phải kèm assessment đầy đủ."
      : "Khi kết thúc, assessment là null.";
    // Phần giữ nguyên suốt buổi đứng trước (Gemini dùng lại cache theo tiền tố), phần đổi theo lượt đứng sau.
    return join([
      goalSection(s),
      ctx.source ? formatSourceSession(ctx.source) : "",
      ctx.subjectMemory ?? "",
      formatMaterials(proberExcerpts(ctx)),
      formatProfile(ctx.profile, ctx.calibration),
      s.learnerModel ? `# Mô hình người học hiện tại\n${s.learnerModel}` : "",
      qa.length ? `# Các câu đã hỏi và trả lời\n${qa.map((x, i) => `## Câu ${i + 1}\n${formatAnswer(x.q.question, x.a!.answer, x.a!.correct)}`).join("\n\n")}` : "# Các câu đã hỏi và trả lời\n(chưa có)",
      formatMessages(s),
      `# Việc cần làm lượt này\n${task}\n${assessmentNote}`,
    ]);
  },

  check(ctx, out) {
    const s = ctx.session;
    const a = out.action;
    if (a.kind === "ask") {
      if (ctx.expect === "done") return ["Lượt này phải kết thúc bằng kind 'done', không hỏi thêm."];
      const errs: string[] = [];
      if (a.questions.length < 1 || a.questions.length > 3) errs.push(`Mỗi lượt hỏi 1–3 câu (đang có ${a.questions.length}).`);
      if (questionCount(s, "probe") + a.questions.length > MAX_PROBE) errs.push(`Tổng số câu dò không được vượt ${MAX_PROBE}.`);
      a.questions.forEach((q, i) => errs.push(...checkGradedChoice(q, `Câu ${i + 1}`)));
      return errs;
    }
    const errs: string[] = [];
    if (!a.summary.trim()) errs.push("summary không được rỗng.");
    if (s.goalType === "check") {
      // Bảng kết quả phải dựa trên câu trả lời thật; người học tự bấm dừng dò (expect done) thì vẫn kết thúc được.
      if (ctx.expect !== "done" && !s.events.some((e) => e.type === "answer")) errs.push("Người học chưa trả lời câu nào: hãy hỏi (kind 'ask') trước khi đánh giá.");
      if (!a.assessment) errs.push("Buổi 'Kiểm tra mức độ' cần assessment khi kết thúc.");
      else {
        const t = a.assessment.topics.length, g = a.assessment.suggestions.length;
        if (t < 2 || t > 15) errs.push(`assessment.topics cần 2–15 chủ đề (đang có ${t}).`);
        if (g < 1 || g > 5) errs.push(`assessment.suggestions cần 1–5 gợi ý (đang có ${g}).`);
        if (!a.assessment.continueFrom.trim()) errs.push("assessment.continueFrom không được rỗng.");
      }
    } else if (a.assessment !== null) errs.push("assessment phải là null khi goalType không phải 'check'.");
    return errs;
  },

  apply(ctx, out) {
    const s = ctx.session;
    const a = out.action;
    if (a.kind === "ask") {
      const questions = a.questions.map((q) => ({ ...q, id: ctx.newId() }));
      const session = withEvents(ctx, s, questions.map((question) => ({ type: "question", role: "probe", nodeId: null, dimension: null, question })), {
        learnerModel: out.learnerModel, pending: { role: "probe", nodeId: null, questions },
      });
      return { session, next: null };
    }
    const stoppedByLearner = ctx.expect === "done" && questionCount(s, "probe") < MAX_PROBE;
    const base = { learnerModel: out.learnerModel, probeSummary: a.summary, pending: null };
    if (s.goalType === "check" && a.assessment) {
      const session = withEvents(ctx, s, [
        { type: "probe_done", summary: a.summary, stoppedByLearner },
        { type: "assessment", assessment: a.assessment },
      ], { ...base, phase: "report", assessment: a.assessment });
      return { session, next: null };
    }
    const session = withEvents(ctx, s, [{ type: "probe_done", summary: a.summary, stoppedByLearner }], { ...base, phase: "plan" });
    return { session, next: { role: "planner", expect: "plan" } };
  },
};
