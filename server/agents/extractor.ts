// Vai extractor: sau khi buổi học xong, rút mệnh đề nguyên tử và chuỗi suy luận để nối vào đồ thị tri thức chung.
import { claimLine } from "../../shared/graph";
import { ExtractTurn } from "../../shared/schemas";
import type { Extraction } from "../graph";
import { join, questionAnswers, type Role } from "./role";

export const MAX_CLAIMS = 25;

/**
 * Lỗi chung của một lượt trích mệnh đề (từ buổi học hay từ ghi chú): key trùng nhau hoặc trùng id cũ, mệnh đề rỗng,
 * same/edges trỏ vào key hay id không có, cạnh tự trỏ về chính nó. Kiểm nodeId là việc của từng nơi gọi.
 */
export function extractionErrors(out: ExtractTurn, oldIds: Set<string>): string[] {
  const errs: string[] = [];
  const keys = new Set<string>();
  for (const c of out.claims) {
    if (keys.has(c.key)) errs.push(`key trùng: ${c.key}.`);
    if (oldIds.has(c.key)) errs.push(`key ${c.key} trùng id mệnh đề cũ; đặt key mới như k1, k2.`);
    keys.add(c.key);
    if (!c.text.trim()) errs.push(`Mệnh đề ${c.key} rỗng.`);
  }
  for (const x of out.same) {
    if (!keys.has(x.key)) errs.push(`same: key ${x.key} không có trong claims.`);
    if (!oldIds.has(x.id)) errs.push(`same: id ${x.id} không có trong mệnh đề đã có.`);
  }
  for (const e of out.edges) {
    for (const end of [e.from, e.to]) if (!keys.has(end) && !oldIds.has(end)) errs.push(`edges: ${end} không phải key mới hay id đã có.`);
    if (e.from === e.to) errs.push(`edges: cạnh ${e.from} → ${e.to} trỏ về chính nó.`);
  }
  return errs;
}

/** Câu kiểm tra của từng bước: số đúng / tổng (chỉ câu đã chấm). */
function evidenceByNode(s: Parameters<typeof questionAnswers>[0]): Map<string, { correct: number; total: number }> {
  const m = new Map<string, { correct: number; total: number }>();
  for (const { q, a } of questionAnswers(s, ["check"])) {
    if (!q.nodeId || !a || a.correct === null) continue;
    const e = m.get(q.nodeId) ?? { correct: 0, total: 0 };
    e.total++;
    if (a.correct) e.correct++;
    m.set(q.nodeId, e);
  }
  return m;
}

export const extractor: Role<ExtractTurn> = {
  name: "extractor",
  schema: ExtractTurn,
  prompt(ctx) {
    const s = ctx.session;
    const steps = new Map<string, string[]>();
    for (const e of s.events) if (e.type === "explanation") steps.set(e.nodeId, [...(steps.get(e.nodeId) ?? []), e.stepSummary]);
    const checks = questionAnswers(s, ["check"]).filter((x) => x.a);
    const nodes = (s.plan?.nodes ?? []).filter((n) => s.completedNodeIds.includes(n.id) || steps.has(n.id));
    const finish = s.events.findLast((e) => e.type === "finish");
    return join([
      `# Buổi học\nMục tiêu: ${s.goal}`,
      nodes.length
        ? `# Các bước đã học (id: tiêu đề — tóm tắt bài giảng)\n${nodes.map((n) => `- ${n.id}: ${n.title}${s.completedNodeIds.includes(n.id) ? "" : " (chưa xong)"} — ${(steps.get(n.id) ?? [n.summary]).join(" / ")}`).join("\n")}`
        : "# Các bước đã học\n(không có lộ trình; dựa vào phần tổng kết)",
      checks.length
        ? `# Câu kiểm tra\n${checks.map(({ q, a }) => `- [${q.nodeId ?? "-"}] ${q.question.prompt} → ${a!.answer.dontKnow ? "không biết" : a!.correct === true ? "đúng" : a!.correct === false ? "sai" : "chưa chấm"}`).join("\n")}`
        : "",
      finish ? `# Tổng kết\n${finish.feedback}${finish.gaps.length ? `\nCòn hổng: ${finish.gaps.join("; ")}` : ""}` : "",
      ctx.related?.length
        ? `# Mệnh đề đã có trong đồ thị (id trong ngoặc vuông)\n${ctx.related.map((c) => claimLine(c, true)).join("\n")}`
        : "# Mệnh đề đã có trong đồ thị\n(chưa có mệnh đề liên quan)",
      `# Việc cần làm lượt này\nRút tối đa ${MAX_CLAIMS} mệnh đề nguyên tử từ buổi học, nối chúng với nhau và với mệnh đề đã có, theo hướng dẫn vai trò.`,
    ]);
  },
  check(ctx, out) {
    const errs: string[] = [];
    const nodeIds = new Set(ctx.session.plan?.nodes.map((n) => n.id) ?? []);
    if (!out.claims.length) errs.push("Cần ít nhất 1 mệnh đề.");
    if (out.claims.length > MAX_CLAIMS) errs.push(`Tối đa ${MAX_CLAIMS} mệnh đề.`);
    for (const c of out.claims) if (c.nodeId !== null && !nodeIds.has(c.nodeId)) errs.push(`nodeId ${c.nodeId} không có trong lộ trình.`);
    errs.push(...extractionErrors(out, new Set(ctx.related?.map((c) => c.id) ?? [])));
    return errs;
  },
  apply(ctx, out) {
    const s = ctx.session;
    const lastExplanation = new Map<string, string>();
    for (const e of s.events) if (e.type === "explanation") lastExplanation.set(e.nodeId, e.id);
    const ev = evidenceByNode(s);
    const extraction: Extraction = {
      sessionId: s.id,
      claims: out.claims.map((c) => ({
        key: c.key, text: c.text.trim(), kind: c.kind, nodeId: c.nodeId,
        eventId: c.nodeId ? lastExplanation.get(c.nodeId) ?? null : null,
        evidence: c.nodeId ? ev.get(c.nodeId) ?? { correct: 0, total: 0 } : { correct: 0, total: 0 },
      })),
      same: out.same,
      edges: out.edges,
    };
    return { session: { ...s, graphedAt: ctx.now, updatedAt: ctx.now }, next: null, extraction };
  },
};
