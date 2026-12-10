// Đồ thị tri thức: mệnh đề (claim) và cạnh "tiền đề → kết luận". Hàm thuần, dùng chung server và web.
import { fold } from "./subjects";

export type ClaimKind = "concept" | "fact" | "procedure";
/** Mệnh đề đến từ một buổi học (sessionId) hoặc từ một ghi chú người học nhập vào (note: đường dẫn trong vault hoặc tên file). */
export type ClaimSource = { sessionId: string | null; nodeId: string | null; eventId: string | null; note?: string | null };
export type Claim = {
  id: string;
  text: string;
  kind: ClaimKind;
  subjectId: string | null;
  sources: ClaimSource[];
  /** Câu kiểm tra của các bước sinh ra mệnh đề: số câu đúng / tổng. */
  evidence: { correct: number; total: number };
  createdAt: string;
  updatedAt: string;
  /** Phần "Ghi chú của tôi" người học viết trong note Obsidian của mệnh đề. */
  userNote?: string | null;
};
export type Edge = { from: string; to: string };
/** notes: ghi chú đã nhập (đường dẫn → thời điểm sửa lúc nhập) để biết note nào mới hoặc đã đổi. */
export type GraphData = { version: 1; claims: Claim[]; edges: Edge[]; notes?: Record<string, string> };

/** Độ sâu suy luận: chuỗi tiền đề dài nhất dẫn tới mỗi mệnh đề (0 nếu không có tiền đề). */
export function depths(ids: string[], edges: Edge[]): Map<string, number> {
  const pre = new Map<string, string[]>();
  for (const e of edges) pre.set(e.to, [...(pre.get(e.to) ?? []), e.from]);
  const memo = new Map<string, number>();
  const visit = (id: string, seen: Set<string>): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const d = Math.max(0, ...(pre.get(id) ?? []).map((p) => visit(p, seen) + 1));
    seen.delete(id);
    memo.set(id, d);
    return d;
  };
  for (const id of ids) visit(id, new Set());
  return memo;
}

/** Thêm cạnh from → to có tạo chu trình không (to đã dẫn tới from). */
export function wouldCycle(edges: Edge[], from: string, to: string): boolean {
  if (from === to) return true;
  const next = new Map<string, string[]>();
  for (const e of edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
  const stack = [to];
  const seen = new Set<string>();
  while (stack.length) {
    const x = stack.pop()!;
    if (x === from) return true;
    if (seen.has(x)) continue;
    seen.add(x);
    stack.push(...(next.get(x) ?? []));
  }
  return false;
}

const STOP = new Set(["la", "cua", "va", "voi", "cac", "nhung", "mot", "cho", "khi", "trong", "the", "and", "for", "duoc", "bang", "nay", "khong", "co"]);
const words = (s: string) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)));

/** Mệnh đề liên quan nhất tới một truy vấn: đếm từ trùng (không dấu); cùng môn được cộng điểm. */
export function relatedClaims(g: GraphData, query: string, subjectId: string | null, limit: number): Claim[] {
  const q = words(query);
  return g.claims
    .map((c) => {
      let score = 0;
      for (const w of words(c.text)) if (q.has(w)) score++;
      return { c, score: score && subjectId && c.subjectId === subjectId ? score + 1 : score };
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score || b.c.updatedAt.localeCompare(a.c.updatedAt))
    .slice(0, limit)
    .map((x) => x.c);
}

export type Mastery = "solid" | "shaky" | "untested";
/** Mức hiểu ước từ câu kiểm tra: ≥ 70% đúng là vững. */
export function mastery(c: Pick<Claim, "evidence">): Mastery {
  if (!c.evidence.total) return "untested";
  return c.evidence.correct / c.evidence.total >= 0.7 ? "solid" : "shaky";
}
export const MASTERY_LABEL: Record<Mastery, string> = { solid: "vững", shaky: "chưa chắc", untested: "chưa kiểm" };

export const MAX_CLAIM_NOTE = 400;
/** Một dòng mệnh đề cho prompt: chữ, mức hiểu và ghi chú của người học (rút gọn). withId thêm [id] ở đầu. */
export function claimLine(c: Claim, withId = false): string {
  const note = c.userNote?.replace(/\s+/g, " ").trim();
  const short = note && note.length > MAX_CLAIM_NOTE ? `${note.slice(0, MAX_CLAIM_NOTE)}…` : note;
  return `- ${withId ? `[${c.id}] ` : ""}${c.text} (${MASTERY_LABEL[mastery(c)]})${short ? ` — ghi chú của người học: "${short}"` : ""}`;
}
