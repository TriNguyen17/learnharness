// Phần tính toán của màn Đồ thị tri thức (hàm thuần, test được): cụm theo buổi học, bố cục lực, điểm nhập nhánh của
// bước suy luận nhiều tiền đề, và vòng bao của cụm.
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { depths, type Claim, type Edge } from "../../shared/graph";

export type Pt = { x: number; y: number };
export type Mode = "free" | "depth";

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
export function clusterLabel(key: string, sessionTitles: Map<string, string>): string {
  if (key.startsWith("s:")) return sessionTitles.get(key.slice(2)) ?? "Buổi học đã xóa";
  return key.slice(2).split("/").pop() ?? key;
}

/** Màu ổn định cho một cụm, rải đều theo góc màu. */
export function clusterColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return `hsl(${(h * 137.508) % 360} 42% 60%)`;
}

/** Điểm nhập nhánh của bước nhiều tiền đề: từ trọng tâm các tiền đề đi 45% quãng tới kết luận. */
export function junction(premises: Pt[], to: Pt): Pt {
  const cx = premises.reduce((s, p) => s + p.x, 0) / premises.length;
  const cy = premises.reduce((s, p) => s + p.y, 0) / premises.length;
  return { x: cx + 0.45 * (to.x - cx), y: cy + 0.45 * (to.y - cy) };
}

/** Bao lồi (monotone chain), ngược chiều kim đồng hồ, không lặp điểm đầu. */
export function convexHull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length <= 2) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}
/** Đường SVG của vòng bao; vẽ với nét dày, đầu tròn để thành một khối bo tròn (kể cả cụm 1–2 điểm). */
export const hullPath = (pts: Pt[]): string => {
  const h = convexHull(pts);
  if (!h.length) return "";
  return `M${h.map((q) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(" L")}${h.length > 2 ? " Z" : h.length === 1 ? ` L${h[0].x.toFixed(1)} ${h[0].y.toFixed(1)}` : ""}`;
};

type Node = SimulationNodeDatum & { id: string; depth: number; cluster: string | null };

/** Lực kéo mỗi điểm về trọng tâm cụm của nó. */
function clusterForce(strength: number) {
  let nodes: Node[] = [];
  const f = (alpha: number) => {
    const sum = new Map<string, { x: number; y: number; n: number }>();
    for (const n of nodes) {
      if (!n.cluster) continue;
      const s = sum.get(n.cluster) ?? { x: 0, y: 0, n: 0 };
      s.x += n.x ?? 0; s.y += n.y ?? 0; s.n++;
      sum.set(n.cluster, s);
    }
    for (const n of nodes) {
      const s = n.cluster ? sum.get(n.cluster) : undefined;
      if (!s || s.n < 2) continue;
      n.vx = (n.vx ?? 0) + (s.x / s.n - (n.x ?? 0)) * strength * alpha;
      n.vy = (n.vy ?? 0) + (s.y / s.n - (n.y ?? 0)) * strength * alpha;
    }
  };
  f.initialize = (ns: Node[]) => { nodes = ns; };
  return f;
}

/** Bố cục tính một lần (không chạy hoạt ảnh từng khung); tâm khung bao ở (0, 0). */
export function layout(claims: Claim[], edges: Edge[], mode: Mode, ph: Physics = DEFAULT_PHYSICS): Map<string, Pt> {
  const d = depths(claims.map((c) => c.id), edges);
  // Cụm ban đầu đặt quanh một vòng tròn để các cụm tách nhau ngay từ đầu.
  const keys = [...new Set(claims.map(clusterOf).filter((x): x is string => !!x))];
  const angle = new Map(keys.map((k, i) => [k, (i / Math.max(1, keys.length)) * Math.PI * 2]));
  const nodes: Node[] = claims.map((c, i) => {
    const cl = clusterOf(c);
    const a = cl ? angle.get(cl)! : i;
    const r = cl ? 260 : 120;
    return { id: c.id, depth: d.get(c.id) ?? 0, cluster: cl, x: Math.cos(a) * r + Math.cos(i) * 30, y: Math.sin(a) * r + Math.sin(i) * 30 };
  });
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set<string>();
  const links: { source: string; target: string }[] = [];
  for (const e of edges) {
    const k = `${e.from}>${e.to}`;
    if (!ids.has(e.from) || !ids.has(e.to) || seen.has(k)) continue;
    seen.add(k);
    links.push({ source: e.from, target: e.to });
  }
  const sim = forceSimulation(nodes)
    .velocityDecay(ph.friction)
    .force("link", forceLink<Node, { source: string; target: string }>(links).id((n) => n.id).distance(ph.length).strength(ph.attraction))
    .force("charge", forceManyBody().strength(-ph.repulsion))
    .force("collide", forceCollide(22))
    .force("cluster", clusterForce(ph.cluster))
    .force("x", forceX(0).strength(ph.center))
    .stop();
  // Theo độ sâu: tiền đề ở dưới, suy luận luôn đi lên.
  sim.force("y", mode === "depth" ? forceY<Node>((n) => -n.depth * ph.depthSpacing).strength(ph.depthStrength) : forceY(0).strength(ph.center));
  sim.tick(320);
  const xs = nodes.map((n) => n.x ?? 0), ys = nodes.map((n) => n.y ?? 0);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return new Map(nodes.map((n) => [n.id, { x: (n.x ?? 0) - cx, y: (n.y ?? 0) - cy }]));
}
