import { validatePlan } from "../../shared/plan";
import { PlanTurn } from "../../shared/schemas";
import { selectExcerpts } from "../materials";
import { formatAssessment, formatMaterials, formatProfile, formatSourceSession } from "./context";
import { goalSection, join, withEvents, type Role } from "./role";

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
      s.probeSummary ? `# Kết quả dò hiểu biết\n${s.probeSummary}` : "# Kết quả dò hiểu biết\n(người học bỏ qua bước dò)",
      formatAssessment(s.assessment),
      ctx.source ? formatSourceSession(ctx.source) : "",
      s.learnerModel ? `# Mô hình người học hiện tại\n${s.learnerModel}` : "",
      formatMaterials(selectExcerpts(ctx.materials, `${s.goal} ${s.probeSummary ?? ""}`, 24_000)),
      revising ? `# Lộ trình trước\n${s.plan!.nodes.map((n) => `- ${n.id}: ${n.title} (cần: ${n.dependsOn.join(", ") || "không"})`).join("\n")}` : "",
      revising ? `# Góp ý của người học về lộ trình\n${feedback.text}` : "",
      "# Việc cần làm lượt này\nLập lộ trình (bigPicture, metalearning, nodes, message) theo hướng dẫn vai trò.",
    ]);
  },

  check(_ctx, out) {
    const errs = validatePlan(out.nodes);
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
