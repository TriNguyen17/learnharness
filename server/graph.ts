// Gộp kết quả trích của một buổi học vào đồ thị chung.
import { LOG_KEEP, SOLID_RATIO, addRecent, appendLog, inferenceKey, inferencesOf, wouldCycle, type Claim, type ClaimKind, type Edge, type EvidenceEntry, type GraphData } from "../shared/graph";
/**
 * Khóa nhận diện hai câu mệnh đề là một: chỉ chuẩn hóa Unicode (NFC) và khoảng trắng; giữ dấu tiếng Việt ("ma" khác "má") và
 * chữ hoa/thường ở mọi chỗ ("A là ma trận" khác "a là ma trận", "MW" khác "mW", "$A$" khác "$a$"). Trùng ý mà khác chữ (kể cả
 * chỉ khác chữ hoa đầu câu) thì do AI đánh dấu qua same. Khác với fold() dùng cho tìm kiếm (bỏ dấu, chữ thường hết).
 */
export function claimKey(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

export type Extraction = {
  /** Buổi học sinh ra mệnh đề; null khi nhập từ ghi chú. */
  sessionId: string | null;
  claims: { key: string; text: string; kind: ClaimKind; nodeId: string | null; eventId: string | null; evidence: { correct: number; total: number; log?: EvidenceEntry[] }; note?: string | null }[];
  /** Mệnh đề mới trùng nghĩa với mệnh đề cũ (id). */
  same: { key: string; id: string }[];
  /** Bước suy luận giữa key mới hoặc id cũ: các tiền đề cùng nhau dẫn tới kết luận. */
  inferences: { premises: string[]; conclusion: string }[];
  /**
   * Kết quả câu kiểm tra của các bước không có mệnh đề mới ở lần này (mệnh đề của bước đó đã ghi từ trước): cộng vào các
   * mệnh đề đã có của chính buổi và bước đó.
   */
  nodeEvidence?: { nodeId: string; correct: number; total: number; log?: EvidenceEntry[] }[];
};

/** Lúc làm của một kết quả buổi học: mục mới nhất trong lịch sử bằng chứng của nó, không có thì lúc ghi. */
const lastAt = (log: EvidenceEntry[] | undefined, fallback: string): string => (log?.length ? log.reduce((m, e) => (Date.parse(e.at) > Date.parse(m) ? e.at : m), log[0].at) : fallback);

/** Trả đồ thị mới (không sửa đồ thị cũ), số mệnh đề thêm mới và các id bị đụng tới. */
export function mergeExtraction(g: GraphData, x: Extraction, subjectId: string | null, now: string, newId: () => string): { graph: GraphData; added: number; touched: string[] } {
  const claims: Claim[] = g.claims.map((c) => ({ ...c, sources: [...c.sources], evidence: { ...c.evidence } }));
  const byId = new Map(claims.map((c) => [c.id, c]));
  const byText = new Map(claims.map((c) => [claimKey(c.text), c]));
  const sameAs = new Map(x.same.filter((s) => byId.has(s.id)).map((s) => [s.key, s.id]));
  const keyToId = new Map<string, string>();
  const touched = new Set<string>();
  // Kết quả câu kiểm tra của một bước chỉ cộng một lần cho mỗi mệnh đề: đánh dấu theo cặp (mệnh đề, bước) đã cộng ở lần gộp
  // này. Mệnh đề cũ nhận nodeEvidence của bước nó thuộc về trừ khi lần này đã cộng kết quả của chính bước đó cho nó.
  const before = new Set(g.claims.map((c) => c.id));
  const applied = new Set<string>();
  // Ghi chú nhập vào: mỗi file là một nguồn riêng (cùng nodeId null), nên khóa gồm cả tên file.
  const mark = (id: string, nodeId: string | null, note?: string | null) => `${id}|${nodeId ?? ""}|${note ?? ""}`;
  let added = 0;
  for (const n of x.claims) {
    const src = { sessionId: x.sessionId, nodeId: n.nodeId, eventId: n.eventId, note: n.note ?? null };
    const hit = byId.get(sameAs.get(n.key) ?? "") ?? byText.get(claimKey(n.text));
    // Cùng mệnh đề, cùng bước, đã gộp ở chính lần này (AI trả hai key cùng một câu): chỉ nối key, không thêm nguồn hay bằng chứng.
    if (hit && applied.has(mark(hit.id, n.nodeId, n.note))) {
      keyToId.set(n.key, hit.id);
      continue;
    }
    if (hit) {
      hit.sources.push(src);
      hit.evidence.correct += n.evidence.correct;
      hit.evidence.total += n.evidence.total;
      const hitLog = appendLog(hit.evidence.log, n.evidence.log);
      if (hitLog) hit.evidence.log = hitLog;
      // Buổi sau (ôn lại, hoặc buổi khác học lại ý này) là một lần kiểm tra sau khi học, như một bài luyện hay một lần ôn thẻ:
      // không ghi vào recent thì mastery() bỏ qua kết quả buổi ôn khi mệnh đề đã có ≥ 3 lần kiểm tra gần đây.
      // Tạo mảng mới, không sửa mảng của đồ thị cũ.
      if (n.evidence.total > 0) {
        hit.evidence.recent = addRecent(hit.evidence.recent, { ok: n.evidence.correct / n.evidence.total >= SOLID_RATIO, at: lastAt(n.evidence.log, now) });
      }
      hit.updatedAt = now;
      applied.add(mark(hit.id, n.nodeId, n.note));
      keyToId.set(n.key, hit.id);
      touched.add(hit.id);
      continue;
    }
    const c: Claim = { id: newId(), text: n.text.trim(), kind: n.kind, subjectId, sources: [src], evidence: { correct: n.evidence.correct, total: n.evidence.total, ...(n.evidence.log?.length ? { log: n.evidence.log.slice(-LOG_KEEP) } : {}) }, createdAt: now, updatedAt: now };
    claims.push(c);
    byId.set(c.id, c);
    byText.set(claimKey(c.text), c);
    keyToId.set(n.key, c.id);
    applied.add(mark(c.id, n.nodeId, n.note));
    touched.add(c.id);
    added++;
  }
  for (const ne of x.nodeEvidence ?? []) {
    if (!ne.total || !x.sessionId) continue;
    for (const c of claims) {
      if (!before.has(c.id) || applied.has(mark(c.id, ne.nodeId))) continue;
      if (!c.sources.some((src) => src.sessionId === x.sessionId && src.nodeId === ne.nodeId)) continue;
      c.evidence.correct += ne.correct;
      c.evidence.total += ne.total;
      const log = appendLog(c.evidence.log, ne.log);
      if (log) c.evidence.log = log;
      c.evidence.recent = addRecent(c.evidence.recent, { ok: ne.correct / ne.total >= SOLID_RATIO, at: lastAt(ne.log, now) });
      c.updatedAt = now;
      touched.add(c.id);
    }
  }
  const edges: Edge[] = [...g.edges];
  const known = new Set(inferencesOf(edges).map((x) => inferenceKey(x.premises, x.conclusion)));
  const resolve = (k: string) => keyToId.get(k) ?? (byId.has(k) ? k : null);
  for (const step of x.inferences) {
    const to = resolve(step.conclusion);
    // Tiền đề lạ thì bỏ cả bước: thiếu một tiền đề thì các tiền đề còn lại không còn đủ để ra kết luận.
    const from = step.premises.map(resolve);
    if (!to || !from.length || from.some((f) => !f)) continue;
    const premises = [...new Set(from as string[])];
    if (premises.includes(to)) continue;
    const key = inferenceKey(premises, to);
    if (known.has(key) || premises.some((f) => wouldCycle(edges, f, to))) continue;
    known.add(key);
    const inf = premises.length > 1 ? newId() : undefined;
    for (const f of premises) edges.push(inf ? { from: f, to, inf } : { from: f, to });
    // Bước mới đổi mục Tiền đề / Dẫn tới của mọi mệnh đề trong nó, kể cả mệnh đề đã có từ trước: ghi lại note của chúng.
    for (const f of [...premises, to]) touched.add(f);
  }
  return { graph: { ...g, version: 1, claims, edges, notes: g.notes ?? {} }, added, touched: [...touched] };
}
