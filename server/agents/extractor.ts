// Vai extractor: sau khi buổi học xong, rút mệnh đề nguyên tử và chuỗi suy luận để nối vào đồ thị tri thức chung.
import { claimLine } from "../../shared/graph";
import { graphWindow } from "../../shared/plan";
import { ExtractTurn, type Session } from "../../shared/schemas";
import type { Extraction } from "../graph";
import { join, questionAnswers, type Role } from "./role";

export const MAX_CLAIMS = 25;
/** Một bước suy luận nhiều tiền đề quá mức này thường là gộp nhầm nhiều bước. */
export const MAX_PREMISES = 5;

/**
 * Lỗi chung của một lượt trích mệnh đề (từ buổi học hay từ ghi chú): key trùng nhau hoặc trùng id cũ, mệnh đề rỗng,
 * same/inferences trỏ vào key hay id không có, bước suy luận rỗng, lặp tiền đề hoặc có kết luận nằm trong tiền đề. Kiểm nodeId là việc của từng nơi gọi.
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
  for (const x of out.inferences) {
    const label = `${x.premises.join(" ∧ ")} ⟹ ${x.conclusion}`;
    if (!x.premises.length) errs.push(`inferences: bước ${label} không có tiền đề.`);
    if (x.premises.length > MAX_PREMISES) errs.push(`inferences: bước ${label} có quá ${MAX_PREMISES} tiền đề; tách thành nhiều bước.`);
    if (new Set(x.premises).size !== x.premises.length) errs.push(`inferences: bước ${label} lặp tiền đề.`);
    for (const end of [...x.premises, x.conclusion]) if (!keys.has(end) && !oldIds.has(end)) errs.push(`inferences: ${end} không phải key mới hay id đã có.`);
    if (x.premises.includes(x.conclusion)) errs.push(`inferences: bước ${label} có kết luận nằm trong tiền đề.`);
  }
  return errs;
}

/** Các event ghi ở lần này: sau lần rút giữa buổi gần nhất, tới trước bước đang học dở (xem graphWindow). */
function freshEvents<S extends Session>(s: S): S {
  const w = graphWindow(s);
  return { ...s, events: s.events.slice(w.start, w.end) };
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
    // Đã rút một phần giữa buổi: chỉ đưa phần học sau đó; mệnh đề đã ghi nằm trong danh sách mệnh đề đã có.
    const s = freshEvents(ctx.session);
    const partial = ctx.session.phase !== "done";
    const steps = new Map<string, string[]>();
    for (const e of s.events) if (e.type === "explanation") steps.set(e.nodeId, [...(steps.get(e.nodeId) ?? []), e.stepSummary]);
    const checks = questionAnswers(s, ["check"]).filter((x) => x.a);
    const nodes = (s.plan?.nodes ?? []).filter((n) => steps.has(n.id) || (!ctx.session.graphedThrough && s.completedNodeIds.includes(n.id)));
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
      ctx.session.graphedThrough ? "# Lưu ý\nPhần đầu buổi đã được ghi vào đồ thị (các mệnh đề đó nằm trong danh sách mệnh đề đã có). Chỉ rút phần học mới ở trên; ý trùng thì ghi vào `same`, và nối phần mới với phần cũ bằng `inferences`." : "",
      partial ? "# Buổi đang học dở\nNgười học muốn ghi phần đã học tới giờ. Chỉ rút từ các bước đã có bài giảng ở trên." : "",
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
    // Chỉ đếm câu kiểm tra sau lần rút trước, để một câu không bị tính hai lần vào mức hiểu.
    const ev = evidenceByNode(freshEvents(s));
    const extraction: Extraction = {
      sessionId: s.id,
      claims: out.claims.map((c) => ({
        key: c.key, text: c.text.trim(), kind: c.kind, nodeId: c.nodeId,
        eventId: c.nodeId ? lastExplanation.get(c.nodeId) ?? null : null,
        evidence: c.nodeId ? ev.get(c.nodeId) ?? { correct: 0, total: 0 } : { correct: 0, total: 0 },
      })),
      same: out.same,
      inferences: out.inferences,
    };
    // Mốc mới: sự kiện cuối của phần vừa ghi; bước đang học dở (nếu có) nằm sau mốc, để lần ghi sau.
    const through = s.events[graphWindow(s).end - 1]?.id ?? s.graphedThrough ?? null;
    // Giữa buổi chỉ ghi mốc; buổi đã xong thì đánh dấu đã ghi xong.
    return { session: { ...s, graphedThrough: through, ...(s.phase === "done" ? { graphedAt: ctx.now } : {}), updatedAt: ctx.now }, next: null, extraction };
  },
};
