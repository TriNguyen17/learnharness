// Phần tính toán của màn Đồ thị tri thức (hàm thuần, test được): thông số lực, cụm theo buổi học hoặc theo môn, điểm
// hút của từng cụm, màu quầng sáng và điểm nhập nhánh của bước suy luận nhiều tiền đề. Phần vẽ nằm ở components/graph.
import type { Claim, Edge } from "../../shared/graph";

export type Pt = { x: number; y: number };
export type Mode = "free" | "depth";
export type ColorBy = "session" | "subject";

/** Các thông số lực người học chỉnh được; lưu trong trình duyệt. */
export type Physics = {
  repulsion: number; attraction: number; length: number; center: number; cluster: number; friction: number;
  depthStrength: number; depthSpacing: number; backdrop: boolean; labels: boolean;
};
export const DEFAULT_PHYSICS: Physics = {
  repulsion: 180, attraction: 0.6, length: 70, center: 0.03, cluster: 0.08, friction: 0.4,
  depthStrength: 1, depthSpacing: 110, backdrop: true, labels: true,
};
/** Giới hạn của từng thanh trượt: [nhỏ nhất, lớn nhất, bước]. */
export const PHYSICS_RANGE: Record<Exclude<keyof Physics, "backdrop" | "labels">, [number, number, number]> = {
  repulsion: [20, 600, 10], attraction: [0, 1, 0.05], length: [20, 200, 5], center: [0, 0.2, 0.01], cluster: [0, 0.5, 0.01],
  friction: [0.1, 0.9, 0.05], depthStrength: [0, 2, 0.1], depthSpacing: [40, 260, 10],
};
/** Khóa localStorage của thông số lực và của chế độ tô màu (trang Cài đặt cũng đọc và xóa các khóa này). */
export const PHYSICS_KEY = "lh.graph.physics";
export const COLOR_BY_KEY = "lh.graph.colorBy";

/** Đọc thông số đã lưu; khóa lạ hoặc giá trị ngoài khoảng thì dùng mặc định. */
export function readPhysics(raw: unknown): Physics {
  const out: Physics = { ...DEFAULT_PHYSICS };
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  for (const [k, [lo, hi]] of Object.entries(PHYSICS_RANGE) as [keyof typeof PHYSICS_RANGE, [number, number, number]][]) {
    const v = r[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.min(hi, Math.max(lo, v));
  }
  if (typeof r.backdrop === "boolean") out.backdrop = r.backdrop;
  if (typeof r.labels === "boolean") out.labels = r.labels;
  return out;
}

/** Cụm của một mệnh đề: buổi học hoặc ghi chú đầu tiên sinh ra nó ("s:<id>" hoặc "n:<đường dẫn>"); null nếu không rõ. */
export function clusterOf(c: Pick<Claim, "sources">): string | null {
  const s = c.sources.find((x) => x.sessionId || x.note);
  if (!s) return null;
  return s.sessionId ? `s:${s.sessionId}` : `n:${s.note}`;
}
/** Mọi cụm mà một mệnh đề xuất hiện (mỗi buổi hay ghi chú một lần). */
export function clustersOf(c: Pick<Claim, "sources">): string[] {
  return [...new Set(c.sources.map((s) => (s.sessionId ? `s:${s.sessionId}` : s.note ? `n:${s.note}` : null)).filter((x): x is string => !!x))];
}
/** Cụm để gom và tô màu trên đồ thị: theo buổi học/ghi chú đầu tiên, hoặc theo môn ("m:<subjectId>"). */
export function clusterKey(c: Pick<Claim, "sources" | "subjectId">, by: ColorBy): string | null {
  if (by === "subject") return c.subjectId ? `m:${c.subjectId}` : null;
  return clusterOf(c);
}
export function clusterLabel(key: string, sessionTitles: Map<string, string>, subjectNames: Map<string, string> = new Map()): string {
  if (key.startsWith("s:")) return sessionTitles.get(key.slice(2)) ?? "Buổi học đã xóa";
  if (key.startsWith("m:")) return subjectNames.get(key.slice(2)) ?? "Môn đã xóa";
  return key.slice(2).split("/").pop() ?? key;
}

/** Góc màu ổn định cho một cụm, rải đều theo góc vàng. */
function hueOf(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return (h * 137.508) % 360;
}
/** Màu ổn định cho một cụm. */
export function clusterColor(key: string): string {
  return `hsl(${hueOf(key)} 42% 60%)`;
}
/**
 * Màu quầng sáng và nhãn của một cụm, kèm độ trong. Cụm theo môn dùng màu của môn (hex #rrggbb); cụm theo buổi dùng
 * góc màu như clusterColor; môn không còn (hoặc màu lạ) thì xám trung tính.
 */
export function glowColor(key: string, alpha: number, subjects: Map<string, { color: string }>): string {
  if (key.startsWith("m:")) {
    const color = subjects.get(key.slice(2))?.color;
    if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return `rgba(139,147,163,${alpha})`;
    return `${color}${Math.round(Math.min(1, Math.max(0, alpha)) * 255).toString(16).padStart(2, "0")}`;
  }
  return `hsl(${hueOf(key)} 42% 60% / ${alpha})`;
}

/** Điểm hút của từng cụm: rải đều trên một vòng tròn, cụm đầu ở đỉnh, để các cụm xòe quanh tâm như bông hoa. */
export function clusterAnchors(keys: string[], radius: number): Map<string, Pt> {
  if (keys.length === 1) return new Map([[keys[0], { x: 0, y: 0 }]]);
  return new Map(keys.map((k, i) => {
    const a = (2 * Math.PI * i) / keys.length - Math.PI / 2;
    return [k, { x: radius * Math.cos(a), y: radius * Math.sin(a) }];
  }));
}
/** Bán kính vòng điểm hút: lớn dần theo số mệnh đề, không nhỏ hơn 160. */
export const anchorRadius = (nodeCount: number): number => Math.max(160, 60 * Math.sqrt(nodeCount));

/** Điểm nhập nhánh của bước nhiều tiền đề: từ trọng tâm các tiền đề đi 45% quãng tới kết luận. */
export function junction(premises: Pt[], to: Pt): Pt {
  const cx = premises.reduce((s, p) => s + p.x, 0) / premises.length;
  const cy = premises.reduce((s, p) => s + p.y, 0) / premises.length;
  return { x: cx + 0.45 * (to.x - cx), y: cy + 0.45 * (to.y - cy) };
}

/** Quầng sáng mỗi cụm trong một khung hình: tâm là trung bình vị trí các nút, bán kính tới nút xa nhất cộng 90. */
export function clusterGlows(nodes: readonly { cluster?: string | null; x?: number; y?: number }[]): { key: string; x: number; y: number; r: number }[] {
  const groups = new Map<string, { x: number; y: number }[]>();
  for (const n of nodes) {
    if (!n.cluster || n.x === undefined) continue;
    const p = { x: n.x, y: n.y ?? 0 };
    const g = groups.get(n.cluster);
    if (g) g.push(p);
    else groups.set(n.cluster, [p]);
  }
  const out: { key: string; x: number; y: number; r: number }[] = [];
  for (const [key, ps] of groups) {
    let sx = 0;
    let sy = 0;
    for (const p of ps) { sx += p.x; sy += p.y; }
    const x = sx / ps.length;
    const y = sy / ps.length;
    let far = 0;
    for (const p of ps) far = Math.max(far, Math.hypot(p.x - x, p.y - y));
    out.push({ key, x, y, r: far + 90 });
  }
  return out;
}

/**
 * Lọc đồ thị theo môn mà không cắt cụt bước suy luận: giữ mọi bước có kết luận thuộc môn, kèm đủ tiền đề. Tiền đề thuộc môn
 * khác vẫn có mặt, nằm trong `outside` (vẽ mờ, ghi "ngoài môn"), để "A ∧ B ⟹ C" không hiện thành "B ⟹ C" khi A ở môn khác.
 * Bước có kết luận ngoài môn thì bỏ. Mọi cạnh của một bước dẫn tới cùng kết luận, nên giữ cạnh theo kết luận là giữ trọn bước.
 */
export function scopeGraph(claims: Claim[], edges: Edge[], inScope: (c: Claim) => boolean): { claims: Claim[]; edges: Edge[]; outside: Set<string> } {
  const exists = new Set(claims.map((c) => c.id));
  const keep = new Set(claims.filter(inScope).map((c) => c.id));
  const kept = edges.filter((e) => keep.has(e.to) && exists.has(e.from));
  const outside = new Set(kept.filter((e) => !keep.has(e.from)).map((e) => e.from));
  return { claims: claims.filter((c) => keep.has(c.id) || outside.has(c.id)), edges: kept, outside };
}
