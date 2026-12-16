import type { LectureReview, ModelRef, RoleName, Session, Settings, UsageEntry } from "../shared/schemas";
import { coachExcerpts } from "./agents/coach";
import { proberExcerpts } from "./agents/prober";
import type { RoleContext } from "./agents/role";
import { MATERIAL_BUDGET, teacherExcerpts } from "./agents/teacher";
import type { Engine } from "./engines/types";
import { selectExcerpts } from "./materials";
import { reviewQuestions, reviewSolution, reviewStep, type Author } from "./reviewer";

export type ReviewDeps = {
  engineFor: (ref: ModelRef) => Engine;
  now: () => string;
  practiceFor: (s: Session) => Promise<RoleContext["practice"]>;
};

/** Soát phần mới AI vừa viết trong lượt (bài giảng kèm câu kiểm tra, câu dò/đoán, lời giải của coach) trước khi người học thấy. */
export async function reviewNew(d: ReviewDeps, role: RoleName, author: Author, before: Session, after: Session, settings: Settings, signal: AbortSignal, illustrateIdea: string | null, materials: RoleContext["materials"]): Promise<{ session: Session; illustrateIdea: string | null }> {
  const old = new Set(before.events.map((e) => e.id));
  let s = after;
  let idea = illustrateIdea;
  const deps = { settings, engineFor: d.engineFor, signal, sessionId: after.id, now: d.now, author };
  // Bối cảnh người học ghi (ngôn ngữ, phiên bản, quy ước…) có thể đổi đáp án đúng.
  const goal = after.context ? `${after.goal}\n\nBối cảnh người học ghi: ${after.context}` : after.goal;
  const failed = (err: unknown, what: string) => {
    if (signal.aborted) throw err;
    console.error(`Soát ${what} lỗi:`, (err as Error).message);
    return { status: "failed" as const, issues: [] };
  };
  // Tài liệu người học tải lên: reviewer đọc đúng các đoạn người viết đã đọc ở lượt này (để không "sửa" quy ước của tài
  // liệu và bắt được chỗ nói ngược tài liệu), cộng các đoạn theo phần mới nó soát (bước kế tiếp, đề bài) nếu khác.
  const ctx = { session: before, materials };
  const writer = role === "prober" ? proberExcerpts(ctx) : role === "coach" ? coachExcerpts({ ...ctx, practice: await d.practiceFor(before).catch(() => undefined) }) : teacherExcerpts(ctx);
  const excerpts = async (query: string) => {
    const more = selectExcerpts(materials, query, MATERIAL_BUDGET);
    return writer.includes(more) ? writer : [writer, more].filter(Boolean).join("\n\n[…]\n\n");
  };
  for (const e of after.events) {
    if (e.type !== "explanation" || old.has(e.id)) continue;
    // Câu kiểm tra gia sư ra kèm bài giảng này (lượt giảng luôn có một câu).
    const q = after.events.find((x) => x.type === "question" && x.role === "check" && x.nodeId === e.nodeId && !old.has(x.id));
    if (!q || q.type !== "question") continue;
    const node = after.plan?.nodes.find((n) => n.id === e.nodeId);
    let patch: Partial<typeof e>;
    let check = q.question;
    let usage: UsageEntry | null = null;
    try {
      const r = await reviewStep({
        markdown: e.markdown, stepSummary: e.stepSummary, check: q.question, illustrateIdea: idea, transfer: !!q.transfer, quotes: e.quotes,
        goal, step: node ? `${node.title}: ${node.summary}` : e.nodeId,
        materials: e.nodeId === before.currentNodeId ? writer : await excerpts(node ? `${node.title} ${node.summary}` : after.goal),
      }, deps);
      patch = { markdown: r.step.markdown, stepSummary: r.step.stepSummary, review: r.review };
      check = r.step.check;
      idea = r.step.illustrateIdea;
      usage = r.usage;
    } catch (err) {
      patch = { review: failed(err, "bài giảng") };
    }
    s = {
      ...s,
      events: s.events.map((x) => (x.id === e.id ? ({ ...x, ...patch } as typeof x) : x.id === q.id ? { ...x, question: check } as typeof x : x)),
      pending: s.pending && { ...s.pending, questions: s.pending.questions.map((x) => (x.id === check.id ? check : x)) },
      usage: usage ? [...s.usage, usage] : s.usage,
    };
  }
  // Câu dò, câu đoán mới (cả câu đoán đi kèm lượt sang bước): đáp án sai thì chấm sai người học ngay từ đầu.
  const qs = s.events.filter((e) => e.type === "question" && !old.has(e.id) && (e.role === "probe" || e.role === "predict"));
  if (qs.length) {
    const list = qs.flatMap((e) => (e.type === "question" ? [e.question] : []));
    const nodes = new Set(qs.flatMap((e) => ("nodeId" in e && e.nodeId ? [e.nodeId] : [])));
    const steps = s.plan?.nodes.filter((n) => nodes.has(n.id)).map((n) => `${n.title}: ${n.summary}`) ?? [];
    const context = role === "prober" ? "Câu dò đầu buổi, để xem người học đã biết gì trước khi lập kế hoạch." : `Câu đoán người học trả lời trước khi học bước: ${steps.join("; ") || "(bước kế tiếp)"}.`;
    let fixed = list, reviews: LectureReview[], usage: UsageEntry | null = null;
    try {
      const query = s.plan?.nodes.filter((n) => nodes.has(n.id)).map((n) => `${n.title} ${n.summary}`).join(" ") || after.goal;
      ({ questions: fixed, reviews, usage } = await reviewQuestions(list, { goal, context, materials: role === "prober" ? writer : await excerpts(query) }, deps));
    } catch (err) {
      const f = failed(err, "câu hỏi");
      reviews = list.map(() => f);
    }
    const byId = new Map(fixed.map((q, i) => [q.id, { q, review: reviews[i] }]));
    const ids = new Set(qs.map((e) => e.id));
    s = {
      ...s,
      events: s.events.map((x) => (x.type === "question" && ids.has(x.id) ? { ...x, question: byId.get(x.question.id)?.q ?? x.question, review: byId.get(x.question.id)?.review ?? null } : x)),
      pending: s.pending && { ...s.pending, questions: s.pending.questions.map((x) => byId.get(x.id)?.q ?? x) },
      usage: usage ? [...s.usage, usage] : s.usage,
    };
  }
  // Lời giải đầy đủ của coach: người học chép theo, sai một bước là học sai.
  const sol = s.events.find((e) => e.type === "coach" && !old.has(e.id) && !!e.solution);
  const ex = s.events.findLast((e) => e.type === "exercise");
  if (sol?.type === "coach" && sol.solution && ex?.type === "exercise") {
    let patch: { solution: string; review: LectureReview } = { solution: sol.solution, review: { status: "failed", issues: [] } };
    let usage: UsageEntry | null = null;
    try {
      const r = await reviewSolution({ goal, exercise: ex.markdown, solution: sol.solution, materials: await excerpts(ex.markdown) }, deps);
      patch = { solution: r.solution, review: r.review };
      usage = r.usage;
    } catch (err) {
      patch.review = failed(err, "lời giải");
    }
    s = { ...s, events: s.events.map((x) => (x.id === sol.id ? { ...x, ...patch } as typeof x : x)), usage: usage ? [...s.usage, usage] : s.usage };
  }
  return { session: s, illustrateIdea: idea };
}
