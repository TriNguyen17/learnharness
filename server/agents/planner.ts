import { validatePlan } from "../../shared/plan";
import { PlanTurn } from "../../shared/schemas";
import { excerptsWithOutline } from "../materials";
import { formatAnswer, formatAssessment, formatMaterials, formatMessages, formatProfile, formatSourceSession, formatSources } from "./context";
import { goalSection, join, questionAnswers, withEvents, type Role } from "./role";

/** Prompt xin 4–8 nút; trần này chừa chỗ cho người học tự xin thêm bước khi sửa lộ trình. */
export const MAX_PLAN_NODES = 12;

function probeSection(s: Parameters<typeof questionAnswers>[0]): string {
  if (s.probeSummary) return `# Kết quả dò hiểu biết\n${s.probeSummary}`;
  const qa = questionAnswers(s, ["probe"]).filter((x) => x.a);
  if (!qa.length) return "# Kết quả dò hiểu biết\n(người học bỏ qua bước dò)";
  return `# Kết quả dò hiểu biết\nNgười học dừng sớm sau ${qa.length} câu. Tự đánh giá từ các câu đã trả lời:\n\n${qa.map((x, i) => `## Câu ${i + 1}\n${formatAnswer(x.q.question, x.a!.answer, x.a!.correct)}`).join("\n\n")}`;
}

export const planner: Role<PlanTurn> = {
  name: "planner",
  schema: PlanTurn,

  prompt(ctx) {
    const s = ctx.session;
    const feedback = [...s.events].reverse().find((e) => e.type === "plan_feedback");
    const revising = s.plan && feedback && feedback.type === "plan_feedback";
    return join([
      goalSection(s),
      formatProfile(ctx.profile, ctx.calibration),
      probeSection(s),
      formatAssessment(s.assessment),
      ctx.source ? formatSourceSession(ctx.source) : "",
      ctx.subjectMemory ?? "",
      s.learnerModel ? `# Mô hình người học hiện tại\n${s.learnerModel}` : "",
      formatMaterials(excerptsWithOutline(ctx.materials, `${s.goal} ${s.probeSummary ?? ""}`, 24_000)),
      formatSources(ctx.sources),
      ctx.roadmap ?? "",
      revising ? `# Lộ trình trước\n${s.plan!.nodes.map((n) => `- ${n.id}: ${n.title} (cần: ${n.dependsOn.join(", ") || "không"})`).join("\n")}` : "",
      revising ? `# Góp ý của người học về lộ trình\n${feedback.text}` : "",
      formatMessages(s),
      "# Việc cần làm lượt này\nLập lộ trình (bigPicture, metalearning, nodes, message) theo hướng dẫn vai trò.",
    ]);
  },

  check(_ctx, out) {
    const errs = validatePlan(out.nodes, { min: 2, max: MAX_PLAN_NODES });
    if (!out.bigPicture.trim()) errs.push("bigPicture không được rỗng.");
    if (!out.metalearning.why.trim()) errs.push("metalearning.why không được rỗng.");
    return errs;
  },

  apply(ctx, out) {
    const plan = { message: out.message, bigPicture: out.bigPicture, metalearning: out.metalearning, nodes: out.nodes };
    const session = withEvents(ctx, ctx.session, [{ type: "plan", ...plan }], {
      plan, planAccepted: false, phase: "plan", learnerModel: out.learnerModel, pending: null,
    });
    return { session, next: null };
  },
};
