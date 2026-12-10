// Gộp kết quả trích của một buổi học vào đồ thị chung.
import { wouldCycle, type Claim, type ClaimKind, type GraphData } from "../shared/graph";
import { fold } from "../shared/subjects";

export type Extraction = {
  /** Buổi học sinh ra mệnh đề; null khi nhập từ ghi chú. */
  sessionId: string | null;
  claims: { key: string; text: string; kind: ClaimKind; nodeId: string | null; eventId: string | null; evidence: { correct: number; total: number }; note?: string | null }[];
  /** Mệnh đề mới trùng nghĩa với mệnh đề cũ (id). */
  same: { key: string; id: string }[];
  /** Cạnh giữa key mới hoặc id cũ: from là tiền đề của to. */
  edges: { from: string; to: string }[];
};

/** Trả đồ thị mới (không sửa đồ thị cũ), số mệnh đề thêm mới và các id bị đụng tới. */
export function mergeExtraction(g: GraphData, x: Extraction, subjectId: string | null, now: string, newId: () => string): { graph: GraphData; added: number; touched: string[] } {
  const claims: Claim[] = g.claims.map((c) => ({ ...c, sources: [...c.sources], evidence: { ...c.evidence } }));
  const byId = new Map(claims.map((c) => [c.id, c]));
  const byText = new Map(claims.map((c) => [fold(c.text), c]));
  const sameAs = new Map(x.same.filter((s) => byId.has(s.id)).map((s) => [s.key, s.id]));
  const keyToId = new Map<string, string>();
  const touched = new Set<string>();
  let added = 0;
  for (const n of x.claims) {
    const src = { sessionId: x.sessionId, nodeId: n.nodeId, eventId: n.eventId, note: n.note ?? null };
    const hit = byId.get(sameAs.get(n.key) ?? "") ?? byText.get(fold(n.text));
    if (hit) {
      hit.sources.push(src);
      hit.evidence.correct += n.evidence.correct;
      hit.evidence.total += n.evidence.total;
      hit.updatedAt = now;
      keyToId.set(n.key, hit.id);
      touched.add(hit.id);
      continue;
    }
    const c: Claim = { id: newId(), text: n.text.trim(), kind: n.kind, subjectId, sources: [src], evidence: { ...n.evidence }, createdAt: now, updatedAt: now };
    claims.push(c);
    byId.set(c.id, c);
    byText.set(fold(c.text), c);
    keyToId.set(n.key, c.id);
    touched.add(c.id);
    added++;
  }
  const edges = [...g.edges];
  const has = new Set(edges.map((e) => `${e.from}>${e.to}`));
  for (const e of x.edges) {
    const from = keyToId.get(e.from) ?? (byId.has(e.from) ? e.from : null);
    const to = keyToId.get(e.to) ?? (byId.has(e.to) ? e.to : null);
    if (!from || !to || has.has(`${from}>${to}`) || wouldCycle(edges, from, to)) continue;
    edges.push({ from, to });
    has.add(`${from}>${to}`);
  }
  return { graph: { version: 1, claims, edges, notes: g.notes ?? {} }, added, touched: [...touched] };
}
