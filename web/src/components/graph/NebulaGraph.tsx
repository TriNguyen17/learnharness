// Đồ thị tri thức dạng tinh vân trên canvas (react-force-graph-2d): lực chạy thật, mỗi cụm (buổi học hoặc môn) có quầng
// sáng mờ và một điểm hút trên vòng tròn quanh tâm, bước suy luận nhiều tiền đề vẽ thành các nhánh nhập lại rồi một mũi tên.
import { forceCollide, forceManyBody, forceX, forceY } from "d3-force";
import { useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D, { type ForceGraphMethods, type LinkObject, type NodeObject } from "react-force-graph-2d";
import { depths, inferencesOf, mastery, type Claim, type Edge } from "../../../../shared/graph";
import { anchorRadius, clusterAnchors, clusterKey, glowColor, junction, type ColorBy, type Mode, type Physics, type Pt } from "@/graphView";

type GNode = { id: string; claim: Claim; cluster: string | null; depth: number; degree: number };
type GLink = { source: string; target: string; single: boolean };
type N = NodeObject<GNode>;
type L = LinkObject<GNode, GLink>;

const NODE = "#e8e8e8";
const PICK = "#8b9be8";
const SELECT = "#d2a85b";
const LABEL = "#8a8f98";

/** Lực kéo mỗi điểm về trọng tâm cụm của nó. */
function clusterForce(strength: number) {
  let nodes: N[] = [];
  const f = (alpha: number) => {
    const sum = new Map<string, { x: number; y: number; n: number }>();
    for (const n of nodes) {
      if (!n.cluster) continue;
      const s = sum.get(n.cluster) ?? { x: 0, y: 0, n: 0 };
      s.x += n.x ?? 0;
      s.y += n.y ?? 0;
      s.n++;
      sum.set(n.cluster, s);
    }
    for (const n of nodes) {
      const s = n.cluster ? sum.get(n.cluster) : undefined;
      if (!s || s.n < 2) continue;
      n.vx = (n.vx ?? 0) + (s.x / s.n - (n.x ?? 0)) * strength * alpha;
      n.vy = (n.vy ?? 0) + (s.y / s.n - (n.y ?? 0)) * strength * alpha;
    }
  };
  f.initialize = (ns: N[]) => { nodes = ns; };
  return f;
}

/** Vẽ đầu mũi tên tại `to`, lùi lại `gap` đơn vị; trả điểm cuối của thân mũi tên. */
function arrow(ctx: CanvasRenderingContext2D, from: Pt, to: Pt, gap: number, size: number): Pt {
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  const tip = { x: to.x - Math.cos(a) * gap, y: to.y - Math.sin(a) * gap };
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(tip.x - size * Math.cos(a - 0.45), tip.y - size * Math.sin(a - 0.45));
  ctx.lineTo(tip.x - size * Math.cos(a + 0.45), tip.y - size * Math.sin(a + 0.45));
  ctx.closePath();
  ctx.fill();
  return { x: tip.x - Math.cos(a) * size * 0.8, y: tip.y - Math.sin(a) * size * 0.8 };
}

const radiusOf = (n: GNode) => 2.2 + Math.min(2, n.degree * 0.3);
const short = (t: string, max = 46) => {
  const s = t.replace(/\$/g, "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

export function NebulaGraph({
  claims, edges, mode, colorBy, physics, matches, selectedId, picked, subjects, labelOf, onPick, onTogglePick, onHover, width, height,
}: {
  claims: Claim[];
  edges: Edge[];
  mode: Mode;
  colorBy: ColorBy;
  physics: Physics;
  /** Mệnh đề khớp ô tìm (null: không tìm). */
  matches: Set<string> | null;
  selectedId: string | null;
  picked: Set<string>;
  subjects: Map<string, { color: string }>;
  /** Tên hiển thị của một cụm (buổi, ghi chú hay môn). */
  labelOf: (key: string) => string;
  onPick: (id: string | null) => void;
  onTogglePick: (id: string) => void;
  onHover: (c: Claim | null) => void;
  width: number;
  height: number;
}) {
  const ref = useRef<ForceGraphMethods<N, L> | undefined>(undefined);
  // Giữ vị trí cũ khi dữ liệu đổi (lọc môn, đổi màu), để đồ thị không nhảy lại từ đầu.
  const placed = useRef(new Map<string, { x: number; y: number }>());
  const [hover, setHover] = useState<string | null>(null);

  const data = useMemo(() => {
    const d = depths(claims.map((c) => c.id), edges);
    const degree = new Map<string, number>();
    for (const e of edges) for (const id of [e.from, e.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const nodes: N[] = claims.map((c) => ({
      id: c.id, claim: c, cluster: clusterKey(c, colorBy), depth: d.get(c.id) ?? 0, degree: degree.get(c.id) ?? 0,
      ...placed.current.get(c.id),
    }));
    // Mỗi cặp một cạnh cho lực hút; cạnh chỉ thuộc bước nhiều tiền đề thì ẩn (vẽ riêng thành nhánh nhập lại).
    const pairs = new Map<string, GLink>();
    for (const e of edges) {
      const k = `${e.from}>${e.to}`;
      const p = pairs.get(k) ?? { source: e.from, target: e.to, single: false };
      if (!e.inf) p.single = true;
      pairs.set(k, p);
    }
    return { nodes, links: [...pairs.values()] as L[] };
  }, [claims, edges, colorBy]);

  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data]);
  const multiSteps = useMemo(() => inferencesOf(edges).filter((x) => x.premises.length > 1), [edges]);
  const steps = useMemo(() => inferencesOf(edges), [edges]);
  // Rê vào hoặc chọn một mệnh đề: sáng các bước suy luận có nó và mọi mệnh đề trong các bước đó.
  const focus = hover ?? selectedId;
  const near = useMemo(() => {
    if (!focus) return null;
    const s = new Set([focus]);
    for (const x of steps) if (x.conclusion === focus || x.premises.includes(focus)) { s.add(x.conclusion); for (const p of x.premises) s.add(p); }
    return s;
  }, [focus, steps]);
  const stepLit = (premises: string[], conclusion: string) => !!focus && (conclusion === focus || premises.includes(focus));

  // Lực: đọc từ bảng Chỉnh lực; đổi thông số hay dữ liệu thì cho mô phỏng chạy lại.
  useEffect(() => {
    const fg = ref.current;
    if (!fg) return;
    const keys = [...new Set(data.nodes.map((n) => n.cluster).filter((k): k is string => !!k))];
    const anchors = clusterAnchors(keys, anchorRadius(data.nodes.length));
    const at = (n: N) => (n.cluster ? anchors.get(n.cluster) : undefined) ?? { x: 0, y: 0 };
    fg.d3Force("center", null);
    fg.d3Force("charge", forceManyBody().strength(-physics.repulsion) as never);
    fg.d3Force("link")?.distance(physics.length).strength(physics.attraction);
    fg.d3Force("collide", forceCollide(9) as never);
    fg.d3Force("cluster", clusterForce(physics.cluster) as never);
    fg.d3Force("x", forceX<N>((n) => at(n).x).strength(physics.center) as never);
    fg.d3Force("y", (mode === "depth"
      ? forceY<N>((n) => -n.depth * physics.depthSpacing).strength(physics.depthStrength)
      : forceY<N>((n) => at(n).y).strength(physics.center)) as never);
    fg.d3ReheatSimulation();
  }, [data, physics, mode]);

  // Dữ liệu, cách sắp xếp hay khung đổi: để lực chạy một lúc rồi thu phóng cho vừa khung, chừa chỗ cho tên cụm và nhãn.
  useEffect(() => {
    const t = setTimeout(() => ref.current?.zoomToFit(600, 120), 1500);
    return () => clearTimeout(t);
  }, [data, mode, width, height]);
  // Chọn một mệnh đề thì đưa nó vào giữa.
  useEffect(() => {
    const n = selectedId ? byId.get(selectedId) : undefined;
    if (n?.x !== undefined && n.y !== undefined) ref.current?.centerAt(n.x, n.y, 600);
  }, [selectedId, byId]);

  return (
    <ForceGraph2D<GNode, GLink>
      ref={ref}
      graphData={data}
      width={width}
      height={height}
      backgroundColor="rgba(0,0,0,0)"
      nodeRelSize={4}
      d3VelocityDecay={physics.friction}
      cooldownTime={8000}
      minZoom={0.15}
      maxZoom={8}
      onEngineTick={() => { for (const n of data.nodes) if (n.x !== undefined && n.y !== undefined) placed.current.set(n.id, { x: n.x, y: n.y }); }}
      onNodeHover={(n) => { setHover(n ? (n.id as string) : null); onHover(n ? n.claim : null); }}
      onNodeClick={(n, e) => (e.ctrlKey || e.metaKey || e.shiftKey ? onTogglePick(n.id as string) : onPick(n.id as string))}
      onBackgroundClick={() => onPick(null)}
      linkVisibility={(l) => l.single}
      linkCanvasObjectMode={() => "replace"}
      linkCanvasObject={(l, ctx, scale) => {
        const s = l.source as N, t = l.target as N;
        if (s.x === undefined || s.y === undefined || t.x === undefined || t.y === undefined) return;
        const lit = stepLit([s.id], t.id);
        ctx.globalAlpha = near && !lit ? 0.25 : 1;
        ctx.strokeStyle = lit ? "rgba(210,168,91,0.85)" : "rgba(255,255,255,0.14)";
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = (lit ? 1.3 : 0.8) / scale;
        const end = arrow(ctx, s as Pt, t as Pt, radiusOf(t) + 2, 4 / Math.max(0.6, scale));
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }}
      onRenderFramePre={(ctx) => {
        if (!physics.backdrop) return;
        const groups = new Map<string, N[]>();
        for (const n of data.nodes) if (n.cluster && n.x !== undefined) groups.set(n.cluster, [...(groups.get(n.cluster) ?? []), n]);
        for (const [k, ns] of groups) {
          const cx = ns.reduce((a, n) => a + (n.x ?? 0), 0) / ns.length;
          const cy = ns.reduce((a, n) => a + (n.y ?? 0), 0) / ns.length;
          const r = Math.max(...ns.map((n) => Math.hypot((n.x ?? 0) - cx, (n.y ?? 0) - cy))) + 90;
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          g.addColorStop(0, glowColor(k, 0.24, subjects));
          g.addColorStop(0.55, glowColor(k, 0.1, subjects));
          g.addColorStop(1, glowColor(k, 0, subjects));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, 2 * Math.PI);
          ctx.fill();
        }
      }}
      nodeCanvasObject={(n, ctx, scale) => {
        if (n.x === undefined || n.y === undefined) return;
        const r = radiusOf(n);
        const m = mastery(n.claim);
        const dim = (near && !near.has(n.id)) || (matches && !matches.has(n.id));
        ctx.globalAlpha = dim ? 0.2 : 1;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 2.6, 0, 2 * Math.PI);
        ctx.fillStyle = "rgba(232,232,232,0.05)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, 2 * Math.PI);
        if (m === "untested") {
          ctx.lineWidth = 1 / scale;
          ctx.strokeStyle = NODE;
          ctx.stroke();
        } else {
          ctx.fillStyle = m === "shaky" ? "rgba(232,232,232,0.5)" : NODE;
          ctx.fill();
        }
        for (const [on, color, gap] of [[picked.has(n.id), PICK, 3], [selectedId === n.id, SELECT, 5.5]] as const) {
          if (!on) continue;
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + gap, 0, 2 * Math.PI);
          ctx.lineWidth = 1.4 / scale;
          ctx.strokeStyle = color;
          ctx.stroke();
        }
        if (scale > 1.6 || hover === n.id || selectedId === n.id || matches?.has(n.id)) {
          ctx.font = `${11 / scale}px "JetBrains Mono", monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillStyle = hover === n.id || selectedId === n.id ? "#d9dde4" : LABEL;
          ctx.fillText(short(n.claim.text), n.x, n.y + r + 4 / scale);
        }
        ctx.globalAlpha = 1;
      }}
      onRenderFramePost={(ctx, scale) => {
        // Bước nhiều tiền đề: các nhánh nhập ở một điểm rồi thành một mũi tên tới kết luận.
        for (const st of multiSteps) {
          const to = byId.get(st.conclusion);
          const from = st.premises.map((id) => byId.get(id));
          if (!to || to.x === undefined || to.y === undefined || from.some((f) => !f || f.x === undefined || f.y === undefined)) continue;
          const pts = from as Pt[];
          const j = junction(pts, to as Pt);
          const lit = stepLit(st.premises, st.conclusion);
          ctx.globalAlpha = near && !lit ? 0.25 : 1;
          ctx.strokeStyle = lit ? "rgba(210,168,91,0.85)" : "rgba(255,255,255,0.18)";
          ctx.fillStyle = ctx.strokeStyle;
          ctx.lineWidth = (lit ? 1.3 : 0.8) / scale;
          ctx.beginPath();
          for (const p of pts) { ctx.moveTo(p.x, p.y); ctx.lineTo(j.x, j.y); }
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(j.x, j.y, 1.6 / Math.max(0.6, scale), 0, 2 * Math.PI);
          ctx.fill();
          const end = arrow(ctx, j, to as Pt, radiusOf(to) + 2, 4 / Math.max(0.6, scale));
          ctx.beginPath();
          ctx.moveTo(j.x, j.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        if (!physics.labels) return;
        // Tên cụm đặt trên đỉnh cụm, ngoài vùng các điểm, để không đè nhãn mệnh đề.
        const tops = new Map<string, { sx: number; n: number; top: number }>();
        for (const n of data.nodes) {
          if (!n.cluster || n.x === undefined || n.y === undefined) continue;
          const t = tops.get(n.cluster) ?? { sx: 0, n: 0, top: Infinity };
          t.sx += n.x;
          t.n++;
          t.top = Math.min(t.top, n.y);
          tops.set(n.cluster, t);
        }
        ctx.font = `${12 / Math.max(0.5, scale)}px "JetBrains Mono", monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        for (const [k, t] of tops) {
          ctx.fillStyle = glowColor(k, 0.85, subjects);
          ctx.fillText(short(labelOf(k), 38), t.sx / t.n, t.top - 16 / Math.max(0.5, scale));
        }
      }}
    />
  );
}
