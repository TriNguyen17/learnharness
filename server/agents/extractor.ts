// Vai extractor: sau khi buổi học xong, rút mệnh đề nguyên tử và chuỗi suy luận để nối vào đồ thị tri thức chung.
import { MAX_MISTAKE, claimLine, type Claim, type EvidenceEntry } from "../../shared/graph";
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

/**
 * Câu kiểm tra của từng bước: số đúng / tổng (chỉ câu đã chấm), chỉ tính các câu trả lời nằm trong phần ghi lần này. Câu hỏi
 * được tìm trên toàn bộ buổi: mốc ghi của bản trước có thể nằm ngay tại một câu kiểm tra còn chờ, câu trả lời nằm sau mốc.
 */
function evidenceByNode(s: Session): Map<string, { correct: number; total: number; log: EvidenceEntry[] }> {
  const w = graphWindow(s);
  const inWindow = new Set(s.events.slice(w.start, w.end).map((e) => e.id));
  const m = new Map<string, { correct: number; total: number; log: EvidenceEntry[] }>();
  // Buổi ôn lại một buổi cũ là lần nhớ lại sau khi học, không phải câu kiểm tra ngay sau bài giảng.
  const source = s.reviewOf ? "review" : "check";
  for (const { q, a } of questionAnswers(s, ["check"])) {
    if (!q.nodeId || !a || a.correct === null || !inWindow.has(a.id)) continue;
    const e = m.get(q.nodeId) ?? { correct: 0, total: 0, log: [] };
    e.total++;
    if (a.correct) e.correct++;
    const mistake = a.assessment?.misconception?.slice(0, MAX_MISTAKE);
    e.log.push({ source, result: a.correct ? "correct" : a.assessment?.verdict === "partial" ? "partial" : "incorrect", hintsUsed: 0, at: a.at, ...(mistake ? { mistake } : {}) });
    m.set(q.nodeId, e);
  }
  return m;
}

/** Các bước có bài giảng trong phần ghi lần này, hoặc (lần ghi đầu) đã học xong. */
function lecturedSteps(s: Session): Set<string> {
  const ids = new Set(freshEvents(s).events.filter((e) => e.type === "explanation").map((e) => e.nodeId));
  if (!s.graphedThrough) for (const id of s.completedNodeIds) ids.add(id);
  return ids;
}

/**
 * Các bước được ghi ở lần này: có bài giảng trong phần ghi, hoặc (lần ghi đầu) đã học xong, hoặc có câu kiểm tra mới chấm mà
 * chưa có mệnh đề nào của buổi (buổi bản cũ có mốc ghi nằm giữa bước: bài giảng trước mốc, câu trả lời sau mốc), để kết quả
 * kiểm tra có chỗ ghi. related: mệnh đề đã có, gồm mọi mệnh đề đã ghi của buổi này.
 */
function stepsInWindow(s: Session, related: Claim[] = []): Set<string> {
  const ids = lecturedSteps(s);
  for (const [id, e] of evidenceByNode(s)) {
    if (e.total && !related.some((c) => c.sources.some((x) => x.sessionId === s.id && x.nodeId === id))) ids.add(id);
  }
  return ids;
}

/** Còn gì mới để ghi vào đồ thị: bài giảng, hay câu kiểm tra đã chấm, nằm trong phần chưa ghi. */
export function hasNewToGraph(s: Session): boolean {
  const fresh = freshEvents(s).events;
  return fresh.some((e) => e.type === "explanation") || evidenceByNode(s).size > 0;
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
    // Bước chỉ có câu trả lời trong phần ghi (bài giảng trước mốc): lấy tóm tắt bài giảng trước mốc.
    const fresh = new Set(steps.keys());
    for (const e of ctx.session.events) if (e.type === "explanation" && !fresh.has(e.nodeId)) steps.set(e.nodeId, [e.stepSummary]);
    const checks = questionAnswers(s, ["check"]).filter((x) => x.a);
    const allowed = stepsInWindow(ctx.session, ctx.related);
    const nodes = (s.plan?.nodes ?? []).filter((n) => allowed.has(n.id));
    const finish = s.events.findLast((e) => e.type === "finish");
    return join([
      `# Buổi học\nMục tiêu: ${s.goal}`,
      nodes.length
        ? `# Các bước đã học (id: tiêu đề — tóm tắt bài giảng)\n${nodes.map((n) => `- ${n.id}: ${n.title}${s.completedNodeIds.includes(n.id) ? "" : " (chưa xong)"} — ${(steps.get(n.id) ?? [n.summary]).join(" / ")}`).join("\n")}`
        : "# Các bước đã học\n(không có lộ trình; dựa vào phần tổng kết)",
      checks.length
        ? `# Câu kiểm tra\n${checks.map(({ q, a }) => `- [${q.nodeId ?? "-"}] ${q.question.prompt} → ${a!.answer.dontKnow ? "không biết" : a!.correct === true ? "đúng" : a!.assessment?.verdict === "partial" ? "đúng một phần" : a!.correct === false ? "sai" : "chưa chấm"}${a!.assessment?.misconception ? ` (hiểu sai: ${a!.assessment.misconception})` : ""}`).join("\n")}`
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
    const allowed = stepsInWindow(ctx.session, ctx.related);
    const fresh = freshEvents(ctx.session).events;
    // Phần đang ghi còn bài giảng chưa rút: phải có ít nhất một mệnh đề của một bước trong phần này (chỉ mệnh đề tổng kết thì
    // bài giảng mới coi như đã ghi mà không có gì trong đồ thị). Hết bài giảng mới (đã ghi hết từ giữa buổi) thì rỗng cũng được.
    // Chỉ bước có bài giảng mới: mệnh đề của bước chỉ có câu trả lời (bài giảng trước mốc) không thay được cho bài giảng mới.
    const lectured = lecturedSteps(ctx.session);
    if (fresh.some((e) => e.type === "explanation") && !out.claims.some((c) => c.nodeId !== null && lectured.has(c.nodeId))) {
      errs.push(`Cần ít nhất 1 mệnh đề của một bước có bài giảng trong phần đang ghi (${[...lectured].join(", ") || "không có"}): phần này còn bài giảng chưa rút.`);
    }
    // Bước có câu kiểm tra đã chấm mà không có mệnh đề nào (mới, hay trùng ghi vào same) thì kết quả kiểm tra của bước, kể cả
    // chỗ hiểu sai, không vào được mệnh đề nào. Mệnh đề của bước đã ghi từ trước (cùng buổi) thì nhận kết quả qua nodeEvidence.
    for (const [nodeId, e] of evidenceByNode(ctx.session)) {
      if (!e.total || !allowed.has(nodeId) || out.claims.some((c) => c.nodeId === nodeId)) continue;
      if (ctx.related?.some((c) => c.sources.some((x) => x.sessionId === ctx.session.id && x.nodeId === nodeId))) continue;
      errs.push(`Bước ${nodeId} có câu kiểm tra đã chấm mà chưa có mệnh đề nào: rút ít nhất 1 mệnh đề của bước đó (trùng mệnh đề đã có thì ghi vào same), để kết quả kiểm tra có chỗ ghi.`);
    }
    if (out.claims.length > MAX_CLAIMS) errs.push(`Tối đa ${MAX_CLAIMS} mệnh đề.`);
    // Mệnh đề không thuộc bước nào chỉ đến từ phần tổng kết; chưa có tổng kết thì không có mệnh đề như vậy.
    const fromSummary = fresh.some((e) => e.type === "finish");
    for (const c of out.claims) {
      if (c.nodeId === null) {
        if (!fromSummary) errs.push(`Mệnh đề "${c.text.slice(0, 60)}" có nodeId: null nhưng phần đang ghi chưa có tổng kết; mỗi mệnh đề phải thuộc một bước đã học (${[...allowed].join(", ") || "không có"}), hoặc bỏ mệnh đề đó.`);
        continue;
      }
      if (!nodeIds.has(c.nodeId)) errs.push(`nodeId ${c.nodeId} không có trong lộ trình.`);
      else if (!allowed.has(c.nodeId)) errs.push(`nodeId ${c.nodeId} không thuộc phần đang ghi (chỉ các bước: ${[...allowed].join(", ") || "không có"}); bỏ mệnh đề của bước đó.`);
    }
    errs.push(...extractionErrors(out, new Set(ctx.related?.map((c) => c.id) ?? [])));
    return errs;
  },
  apply(ctx, out) {
    const s = ctx.session;
    const lastExplanation = new Map<string, string>();
    // Đến hết phần ghi lần này: bước có bài giảng trước mốc (buổi bản cũ) vẫn trỏ được về bài giảng của nó.
    for (const e of s.events.slice(0, graphWindow(s).end)) if (e.type === "explanation") lastExplanation.set(e.nodeId, e.id);
    // Chỉ đếm câu kiểm tra trả lời trong phần ghi lần này, để một câu không bị tính hai lần vào mức hiểu.
    const ev = evidenceByNode(s);
    // Kết quả câu kiểm tra của từng bước cũng cộng cho các mệnh đề đã ghi từ trước của bước đó (mergeExtraction không cộng
    // hai lần cho mệnh đề vừa được lần này chạm tới).
    const nodeEvidence = [...ev].filter(([, e]) => e.total > 0).map(([nodeId, e]) => ({ nodeId, ...e }));
    const extraction: Extraction = {
      sessionId: s.id,
      claims: out.claims.map((c) => ({
        key: c.key, text: c.text.trim(), kind: c.kind, nodeId: c.nodeId,
        eventId: c.nodeId ? lastExplanation.get(c.nodeId) ?? null : null,
        evidence: c.nodeId ? ev.get(c.nodeId) ?? { correct: 0, total: 0 } : { correct: 0, total: 0 },
      })),
      same: out.same,
      inferences: out.inferences,
      ...(nodeEvidence.length ? { nodeEvidence } : {}),
    };
    // Mốc mới: sự kiện cuối của phần vừa ghi; bước đang học dở (nếu có) nằm sau mốc, để lần ghi sau.
    const through = s.events[graphWindow(s).end - 1]?.id ?? s.graphedThrough ?? null;
    // Giữa buổi chỉ ghi mốc; buổi đã xong thì đánh dấu đã ghi xong.
    return { session: { ...s, graphedThrough: through, ...(s.phase === "done" ? { graphedAt: ctx.now } : {}), updatedAt: ctx.now }, next: null, extraction };
  },
};
