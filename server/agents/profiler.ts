import { PROFILE_DIMENSIONS, ProfileTurn, type LearnerProfile, type ProfileSynthesis } from "../../shared/schemas";
import { formatAnswer } from "./context";
import { checkOpen, join, questionAnswers, questionCount, withEvents, type Role } from "./role";

export const MAX_INTERVIEW = 30;

function askedDimensions(events: { type: string; role?: string; dimension?: string | null }[]): Set<string> {
  return new Set(events.filter((e) => e.type === "question" && e.role === "profile" && e.dimension).map((e) => e.dimension!));
}

export const profiler: Role<ProfileTurn> = {
  name: "profiler",
  schema: ProfileTurn,

  prompt(ctx) {
    const s = ctx.session;
    const asked = askedDimensions(s.events);
    const remaining = PROFILE_DIMENSIONS.filter((d) => !asked.has(d));
    const qa = questionAnswers(s, ["profile"]).filter((x) => x.a);
    const task = ctx.expect === "done"
      ? "Người học muốn dừng: tổng hợp hồ sơ ngay (kind 'done') từ những gì đã có."
      : `Đã hỏi ${questionCount(s, "profile")}/${MAX_INTERVIEW} câu. Mảng chưa hỏi: ${remaining.join(", ") || "không còn"}. Hỏi tiếp 1–3 câu cùng một mảng (kind 'ask'), hoặc tổng hợp (kind 'done') nếu đã phủ đủ 10 mảng.`;
    return join([
      qa.length
        ? `# Các câu đã hỏi và trả lời\n${qa.map((x) => `## [${x.q.dimension}]\n${formatAnswer(x.q.question, x.a!.answer, null)}`).join("\n\n")}`
        : "# Các câu đã hỏi và trả lời\n(chưa có; hãy mở đầu nhẹ nhàng bằng mảng goals)",
      `# Việc cần làm lượt này\n${task}`,
    ]);
  },

  check(ctx, out) {
    const s = ctx.session;
    const a = out.action;
    if (a.kind === "ask") {
      if (ctx.expect === "done") return ["Lượt này phải tổng hợp hồ sơ (kind 'done')."];
      const errs: string[] = [];
      if (a.questions.length < 1 || a.questions.length > 3) errs.push(`Mỗi lượt hỏi 1–3 câu (đang có ${a.questions.length}).`);
      if (questionCount(s, "profile") + a.questions.length > MAX_INTERVIEW) errs.push(`Tổng số câu phỏng vấn không được vượt ${MAX_INTERVIEW}.`);
      a.questions.forEach((q, i) => {
        const label = `Câu ${i + 1}`;
        if (q.kind === "open") errs.push(...checkOpen(q, label));
        else {
          const n = q.options?.length ?? 0;
          if (n < 2 || n > 6) errs.push(`${label}: cần 2–6 lựa chọn (đang có ${n}).`);
          if (q.correctIndex !== null) errs.push(`${label}: câu hồ sơ không có đáp án đúng, correctIndex phải là null.`);
        }
      });
      return errs;
    }
    const errs: string[] = [];
    if (ctx.expect !== "done") {
      const missing = PROFILE_DIMENSIONS.filter((d) => !askedDimensions(s.events).has(d));
      if (missing.length) errs.push(`Chưa hỏi đủ 10 mảng, còn thiếu: ${missing.join(", ")}.`);
    }
    const p = a.profile;
    if (!p.summary.trim()) errs.push("summary không được rỗng.");
    if (p.traits.length < 3) errs.push(`Cần ít nhất 3 đặc điểm (đang có ${p.traits.length}).`);
    if (p.teachingAdjustments.length < 3 || p.teachingAdjustments.length > 10) errs.push(`Cần 3–10 điều chỉnh cách dạy (đang có ${p.teachingAdjustments.length}).`);
    return errs;
  },

  apply(ctx, out) {
    const s = ctx.session;
    const a = out.action;
    if (a.kind === "ask") {
      const questions = a.questions.map((q) => ({ ...q, id: ctx.newId() }));
      const session = withEvents(ctx, s, questions.map((question) => ({ type: "question", role: "profile", nodeId: null, dimension: a.dimension, question })), {
        pending: { role: "profile", nodeId: null, questions },
      });
      return { session, next: null };
    }
    // Chạm trần MAX_INTERVIEW câu thì orchestrator cũng gọi "done", nhưng đó không phải người học tự dừng.
    const stoppedByLearner = ctx.expect === "done" && questionCount(s, "profile") < MAX_INTERVIEW;
    const session = withEvents(ctx, s, [{ type: "profile_done", stoppedByLearner }], { phase: "done", pending: null });
    return { session, next: null, profile: a.profile };
  },
};

/**
 * Hồ sơ mới từ bản AI tổng hợp, ghép vào hồ sơ mới nhất (đọc lại trong khóa): người học có thể vừa chấp nhận một điều chỉnh hay
 * thử nghiệm trong lúc AI tổng hợp; dùng bản đọc từ đầu lượt thì ghi đè mất thay đổi đó. Điều chỉnh cách dạy: AI viết lại danh
 * sách từ hồ sơ đầu lượt (start); điều chỉnh người học thêm hay gỡ trong lúc đó (so start với latest) được giữ nguyên.
 */
export function mergeProfile(start: LearnerProfile | null, latest: LearnerProfile | null, synthesis: ProfileSynthesis, sessionId: string, now: string): LearnerProfile {
  const base = start?.teachingAdjustments ?? [];
  const cur = latest?.teachingAdjustments ?? [];
  const removed = base.filter((x) => !cur.includes(x));
  const mine = synthesis.teachingAdjustments.filter((x) => !removed.includes(x));
  const teachingAdjustments = [...mine, ...cur.filter((x) => !base.includes(x) && !mine.includes(x))];
  return {
    version: 1, updatedAt: now, interviewSessionId: sessionId, experiments: latest?.experiments ?? [], adaptedAt: latest?.adaptedAt ?? null,
    ...synthesis, teachingAdjustments,
  };
}
