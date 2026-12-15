// Đồ thị tri thức: mệnh đề (claim) và cạnh "tiền đề → kết luận". Hàm thuần, dùng chung server và web.
import { fold } from "./subjects";

export type ClaimKind = "concept" | "fact" | "procedure";
/** Mệnh đề đến từ một buổi học (sessionId) hoặc từ một ghi chú người học nhập vào (note: đường dẫn trong vault hoặc tên file). */
export type ClaimSource = { sessionId: string | null; nodeId: string | null; eventId: string | null; note?: string | null };
/**
 * Một lần người học cho thấy (hay chưa) mình nắm mệnh đề: câu kiểm tra trong buổi học, bài luyện, hay ôn (thẻ, buổi ôn lại).
 * hintsUsed: số lần xin gợi ý ở bài đó (câu kiểm tra và ôn thẻ: 0). mistake: một câu nói người học sai hay kẹt ở đâu
 * (chỗ hiểu sai gia sư chấm ở câu kiểm tra, hay coach ghi khi xong bài), tối đa MAX_MISTAKE ký tự; không có thì bỏ trống.
 */
/** op: mã của lần ghi (bài luyện, lần ôn thẻ), để lần chấm lại sửa đúng mục của nó. */
export type EvidenceEntry = { source: "check" | "practice" | "review"; result: "correct" | "partial" | "incorrect"; hintsUsed: number; at: string; mistake?: string; op?: string };
export const MAX_MISTAKE = 200;
/** Số mục lịch sử bằng chứng giữ cho mỗi mệnh đề (mới nhất). */
export const LOG_KEEP = 50;
/** Xếp lịch sử theo thời gian (giữ thứ tự ghi khi cùng lúc): một buổi cũ được ghi vào đồ thị muộn thì mục của nó không nằm cuối. */
export const byTime = (log: EvidenceEntry[]): EvidenceEntry[] => [...log].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
/** Nối thêm mục vào lịch sử bằng chứng (mảng mới), chỉ giữ LOG_KEEP mục mới nhất theo thời gian. Không có gì thêm thì trả lịch sử cũ. */
export const appendLog = (log: EvidenceEntry[] | undefined, add: EvidenceEntry[] | undefined): EvidenceEntry[] | undefined =>
  add?.length ? byTime([...(log ?? []), ...add]).slice(-LOG_KEEP) : log;
export type Claim = {
  id: string;
  text: string;
  kind: ClaimKind;
  subjectId: string | null;
  sources: ClaimSource[];
  /** Câu kiểm tra của các bước sinh ra mệnh đề: số câu đúng / tổng. */
  /**
   * correct/total: mọi lần kiểm tra (câu kiểm tra trong buổi, luyện tập, ôn thẻ).
   * recent: kết quả các lần kiểm tra sau buổi học (luyện tập, ôn thẻ, buổi ôn), theo lúc làm, mới nhất ở cuối, tối đa RECENT_KEEP.
   */
  evidence: { correct: number; total: number; recent?: RecentResult[]; log?: EvidenceEntry[] };
  createdAt: string;
  updatedAt: string;
  /** Phần "Ghi chú của tôi" người học viết trong note Obsidian của mệnh đề. */
  userNote?: string | null;
};
/**
 * Cạnh "tiền đề → kết luận". Các cạnh cùng `inf` (và cùng `to`) là một bước suy luận nhiều tiền đề `A ∧ B ⟹ C`:
 * các tiền đề phải đúng cùng lúc mới ra kết luận. Cạnh không có `inf` là bước một tiền đề `A ⟹ C`.
 * Một cặp (from, to) có thể nằm trong nhiều bước khác nhau; dùng premisesOf/conclusionsOf khi chỉ cần danh sách.
 */
export type Edge = { from: string; to: string; inf?: string };
/** Một bước suy luận: các tiền đề cùng nhau dẫn tới kết luận. */
export type Inference = { id: string; premises: string[]; conclusion: string };
/** notes: ghi chú đã nhập (đường dẫn → thời điểm sửa lúc nhập) để biết note nào mới hoặc đã đổi. */
/**
 * ops: mã các lần ghi đã áp dụng (một lần ghi buổi học, kết quả một bài luyện), để thử lại sau lỗi hay sau crash không cộng
 * bằng chứng hai lần; chỉ giữ các mã gần nhất. reviewReps: theo từng thẻ, số lần ôn lớn nhất đã ghi vào đồ thị; mã ôn thẻ
 * tăng dần theo số lần ôn nên không cần nhớ từng mã, và không bị đẩy ra như ops.
 */
export type GraphData = { version: 1; claims: Claim[]; edges: Edge[]; notes?: Record<string, string>; ops?: string[]; reviewReps?: Record<string, number> };
/** Số mã thao tác gần nhất được nhớ trong đồ thị. */
export const OPS_KEEP = 500;

/** Gom cạnh thành các bước suy luận, giữ thứ tự xuất hiện. */
export function inferencesOf(edges: Edge[]): Inference[] {
  const out: Inference[] = [];
  const byInf = new Map<string, Inference>();
  for (const e of edges) {
    if (!e.inf) {
      out.push({ id: `${e.from}>${e.to}`, premises: [e.from], conclusion: e.to });
      continue;
    }
    const k = `${e.inf}>${e.to}`;
    const x = byInf.get(k);
    if (x) {
      if (!x.premises.includes(e.from)) x.premises.push(e.from);
    } else {
      const n = { id: e.inf, premises: [e.from], conclusion: e.to };
      byInf.set(k, n);
      out.push(n);
    }
  }
  return out;
}

/**
 * Xóa các mệnh đề `gone`. Cạnh chạm tới chúng bị bỏ; một bước suy luận (cùng `inf`, cùng kết luận) mất một tiền đề thì bỏ cả
 * bước, vì phần còn lại là một suy luận khác: từ "x > 0 ∧ x² = 4 ⟹ x = 2" bỏ "x > 0" thì còn "x² = 4 ⟹ x = 2", sai.
 * touched: mệnh đề còn lại bị mất cạnh (cần ghi lại note của chúng).
 */
export function removeClaims(g: { claims: Claim[]; edges: Edge[] }, gone: Set<string>): { claims: Claim[]; edges: Edge[]; touched: string[] } {
  const broken = new Set(g.edges.filter((e) => e.inf && gone.has(e.from)).map((e) => `${e.inf}>${e.to}`));
  const edges: Edge[] = [];
  const touched = new Set<string>();
  for (const e of g.edges) {
    if (!gone.has(e.from) && !gone.has(e.to) && !(e.inf && broken.has(`${e.inf}>${e.to}`))) {
      edges.push(e);
      continue;
    }
    for (const id of [e.from, e.to]) if (!gone.has(id)) touched.add(id);
  }
  return { claims: g.claims.filter((c) => !gone.has(c.id)), edges, touched: [...touched] };
}

/** Khóa so trùng của một bước suy luận: tập tiền đề (không kể thứ tự) và kết luận. */
export const inferenceKey = (premises: string[], conclusion: string): string => `${[...new Set(premises)].sort().join("&")}>${conclusion}`;

/** Tiền đề trực tiếp của một mệnh đề (không trùng). */
export const premisesOf = (edges: Edge[], id: string): string[] => [...new Set(edges.filter((e) => e.to === id).map((e) => e.from))];
/** Mệnh đề mà một mệnh đề dẫn tới trực tiếp (không trùng). */
export const conclusionsOf = (edges: Edge[], id: string): string[] => [...new Set(edges.filter((e) => e.from === id).map((e) => e.to))];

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
/** Tách từ tiếng Việt để so khớp: bỏ dấu, bỏ từ quá ngắn và từ dừng. Dùng chung cho đồ thị và tài liệu. */
export const tokenizeVi = (s: string): string[] => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w));
const words = (s: string) => new Set(tokenizeVi(s));

/** Mệnh đề liên quan nhất tới một truy vấn: đếm từ trùng (không dấu); cùng môn được cộng điểm. */
export function relatedClaims(g: GraphData, query: string, subjectId: string | null, limit: number): Claim[] {
  const q = words(query);
  // Truy vấn chỉ có một từ khóa thì khớp một từ là đủ.
  const need = Math.min(2, q.size);
  return g.claims
    .map((c) => {
      let score = 0;
      for (const w of words(c.text)) if (q.has(w)) score++;
      return { c, score: score && subjectId && c.subjectId === subjectId ? score + 1 : score };
    })
    .filter((x) => need > 0 && x.score >= need)
    .sort((a, b) => b.score - a.score || b.c.updatedAt.localeCompare(a.c.updatedAt))
    .slice(0, limit)
    .map((x) => x.c);
}

export type Mastery = "solid" | "shaky" | "untested";
/** Mức hiểu ước từ câu kiểm tra: ≥ 70% đúng là vững. */
/**
 * Buổi học có bài giảng hay tổng kết để rút mệnh đề cho đồ thị không. Buổi "Kiểm tra mức độ" kết thúc ngay sau bảng
 * kết quả thì không: chỉ có câu dò, ghi vào đồ thị thì model phải bịa mệnh đề từ mỗi câu mục tiêu.
 */
export const hasLesson = (s: { events: { type: string }[] }): boolean => s.events.some((e) => e.type === "explanation" || e.type === "finish");

export const RECENT_KEEP = 10;
/**
 * Một kết quả trong recent: ok, lúc làm (at) và mã lần ghi (op, để chấm lại sửa đúng kết quả đó). Đồ thị cũ chỉ có true/false:
 * coi là cũ hơn mọi kết quả có giờ.
 */
export type RecentResult = boolean | { ok: boolean; at: string; op?: string };
export const recentOk = (r: RecentResult): boolean => (typeof r === "boolean" ? r : r.ok);
const atOf = (r: RecentResult) => (typeof r === "boolean" ? -Infinity : Date.parse(r.at) || -Infinity);
/** Thêm một kết quả vào recent theo lúc làm (kết quả ghi muộn đứng trước các lần làm sau nó); giữ RECENT_KEEP mới nhất. */
export function addRecent(recent: RecentResult[] | undefined, r: { ok: boolean; at: string; op?: string }): RecentResult[] {
  const xs = recent ?? [];
  let i = xs.length;
  while (i > 0 && atOf(xs[i - 1]) > atOf(r)) i--;
  return [...xs.slice(0, i), r, ...xs.slice(i)].slice(-RECENT_KEEP);
}
/**
 * Chấm lại lần ghi op thành ok: sửa đúng kết quả của op đó. Kết quả từ đồ thị cũ (không mã) thì đoán là kết quả gần nhất
 * ngược lại; kết quả của op đã trôi khỏi recent thì không đổi gì.
 */
export function regradeRecent(recent: RecentResult[] | undefined, op: string | undefined, ok: boolean): RecentResult[] {
  const xs = [...(recent ?? [])];
  let i = op ? xs.findLastIndex((r) => typeof r !== "boolean" && r.op === op) : -1;
  // Không thấy mã: chỉ đoán trong các kết quả true/false của đồ thị cũ (không biết của lần ghi nào). Kết quả có giờ mà không mã
  // (kết quả buổi học) không phải của lần chấm này; kết quả của op đã trôi khỏi cửa sổ thì không đổi gì.
  if (i < 0) i = xs.findLastIndex((r) => (op ? typeof r === "boolean" : typeof r === "boolean" || !r.op) && recentOk(r) === !ok);
  if (i >= 0) xs[i] = typeof xs[i] === "boolean" ? ok : { ...(xs[i] as Exclude<RecentResult, boolean>), ok };
  return xs;
}
/** Tỉ lệ đúng tối thiểu để coi là vững. */
export const SOLID_RATIO = 0.7;
/** Có từ 3 lần kiểm tra gần đây thì xét 5 lần gần nhất: sai từ lâu không kéo mãi, đúng từ lâu không che lần quên mới. */
const RECENT_MIN = 3, RECENT_WINDOW = 5;
export function mastery(c: Pick<Claim, "evidence">): Mastery {
  const recent = c.evidence.recent ?? [];
  if (recent.length >= RECENT_MIN) {
    const w = recent.slice(-RECENT_WINDOW);
    return w.filter(recentOk).length / w.length >= SOLID_RATIO ? "solid" : "shaky";
  }
  if (!c.evidence.total) return "untested";
  return c.evidence.correct / c.evidence.total >= SOLID_RATIO ? "solid" : "shaky";
}
export const MASTERY_LABEL: Record<Mastery, string> = { solid: "vững", shaky: "chưa chắc", untested: "chưa kiểm" };

/** Đúng không cần gợi ý từ chừng này ngày sau lần học đầu thì coi là nhớ lâu. */
export const LASTING_DAYS = 3;
/**
 * Mức nắm theo cách người học cho thấy mình hiểu: chưa kiểm, chưa chắc (sai nhiều), hay đã vững theo một trong ba mức tăng
 * dần: đúng ngay sau khi học (chỉ câu kiểm tra trong buổi), tự giải được (bài luyện đúng không cần gợi ý), nhớ lâu (đúng không
 * cần gợi ý từ LASTING_DAYS ngày sau lần học đầu). "solid": dữ liệu cũ, vững nhưng không có lịch sử để biết theo cách nào.
 */
export type Level = "untested" | "shaky" | "solid" | "right_after" | "on_own" | "lasting";
export function level(c: Pick<Claim, "evidence" | "createdAt">): Level {
  const m = mastery(c);
  const log = c.evidence.log;
  if (m !== "solid" || !log?.length) return m;
  const own = log.filter((e) => e.result === "correct" && e.source !== "check" && e.hintsUsed === 0);
  const later = Date.parse(c.createdAt) + LASTING_DAYS * 86_400_000;
  if (own.some((e) => Date.parse(e.at) >= later)) return "lasting";
  return own.some((e) => e.source === "practice") ? "on_own" : "right_after";
}
export const LEVEL_LABEL: Record<Level, string> = {
  untested: "chưa kiểm", shaky: "chưa chắc", solid: "vững", right_after: "đúng ngay sau khi học", on_own: "tự giải được", lasting: "nhớ lâu",
};

export const MAX_CLAIM_NOTE = 400;
/** Một dòng mệnh đề cho prompt: chữ, mức hiểu và ghi chú của người học (rút gọn). withId thêm [id] ở đầu. */
export function claimLine(c: Claim, withId = false): string {
  const note = c.userNote?.replace(/\s+/g, " ").trim();
  const short = note && note.length > MAX_CLAIM_NOTE ? `${note.slice(0, MAX_CLAIM_NOTE)}…` : note;
  return `- ${withId ? `[${c.id}] ` : ""}${c.text} (${LEVEL_LABEL[level(c)]})${short ? ` — ghi chú của người học: "${short}"` : ""}`;
}
