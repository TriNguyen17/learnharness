import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { ArrowRight, BookOpen, Dumbbell, Layers3, Network, NotebookPen, Search, Shuffle, X } from "lucide-react";
import { ImportNotes } from "../components/ImportNotes";
import { useDropTarget } from "../drop";
import { CardEditor } from "../components/CardEditor";
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from "react";
import { MASTERY_LABEL, depths, mastery, type Claim, type GraphData } from "../../../shared/graph";
import { MAX_IMPORT_NOTES, isNoteFile } from "../../../shared/filetypes";
import { fold } from "../../../shared/subjects";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { PendingDeletes } from "../components/ObsidianSync";
import { InlineMarkdown } from "../components/Markdown";
import { SubjectDot } from "../components/SubjectDialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input, Select } from "../components/ui/field";
import { libraryChanged, useLibrary } from "../library";
import { cn } from "../lib/cn";
import { go } from "../router";

type Mode = "free" | "depth";
type Node = SimulationNodeDatum & { id: string; c: Claim; depth: number; degree: number };
const KIND = { concept: "Khái niệm", fact: "Điều cần nhớ", procedure: "Cách làm" } as const;
const NEUTRAL = "#8b93a3";

/** Bố cục tính một lần (không chạy hoạt ảnh từng khung): lực hút theo cạnh, đẩy nhau, và theo độ sâu nếu chọn. */
function layout(claims: Claim[], edges: GraphData["edges"], mode: Mode): Map<string, { x: number; y: number }> {
  const d = depths(claims.map((c) => c.id), edges);
  const deg = new Map<string, number>();
  for (const e of edges) for (const id of [e.from, e.to]) deg.set(id, (deg.get(id) ?? 0) + 1);
  const nodes: Node[] = claims.map((c, i) => ({ id: c.id, c, depth: d.get(c.id) ?? 0, degree: deg.get(c.id) ?? 0, x: Math.cos(i) * 200, y: Math.sin(i) * 200 }));
  const ids = new Set(nodes.map((n) => n.id));
  const links = edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => ({ source: e.from, target: e.to }));
  const sim = forceSimulation(nodes)
    .force("link", forceLink<Node, { source: string; target: string }>(links).id((n) => n.id).distance(70).strength(0.6))
    .force("charge", forceManyBody().strength(-180))
    .force("collide", forceCollide(22))
    .stop();
  if (mode === "depth") {
    sim.force("y", forceY<Node>((n) => n.depth * 110).strength(1)).force("x", forceX(0).strength(0.04));
  } else {
    sim.force("center", forceCenter(0, 0)).force("x", forceX(0).strength(0.03)).force("y", forceY(0).strength(0.03));
  }
  sim.tick(320);
  // Dời cả đồ thị để tâm khung bao nằm ở (0, 0).
  const xs = nodes.map((n) => n.x ?? 0), ys = nodes.map((n) => n.y ?? 0);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return new Map(nodes.map((n) => [n.id, { x: (n.x ?? 0) - cx, y: (n.y ?? 0) - cy }]));
}

function Detail({ c, g, onPick, sessions, colorOf, subjectName, vault }: {
  c: Claim; g: GraphData; onPick: (id: string) => void; vault: string | null;
  sessions: Map<string, string>; colorOf: (c: Claim) => string; subjectName: (id: string | null) => string | null;
}) {
  const byId = new Map(g.claims.map((x) => [x.id, x]));
  const pre = g.edges.filter((e) => e.to === c.id).map((e) => byId.get(e.from)).filter((x): x is Claim => !!x);
  const post = g.edges.filter((e) => e.from === c.id).map((e) => byId.get(e.to)).filter((x): x is Claim => !!x);
  const m = mastery(c);
  const [writing, setWriting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const List = ({ title, items }: { title: string; items: Claim[] }) => items.length ? (
    <div>
      <p className="mb-1.5 text-xs text-faint">{title}</p>
      <ul className="flex flex-col gap-1">
        {items.map((x) => (
          <li key={x.id}>
            <button type="button" onClick={() => onPick(x.id)} className="flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-text hover:bg-raised">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full" style={{ background: colorOf(x) }} />
              <InlineMarkdown>{x.text}</InlineMarkdown>
            </button>
          </li>
        ))}
      </ul>
    </div>
  ) : null;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <Badge>{KIND[c.kind]}</Badge>
          <Badge tone={m === "solid" ? "good" : m === "shaky" ? "star" : "neutral"}>{MASTERY_LABEL[m]}{c.evidence.total ? ` ${c.evidence.correct}/${c.evidence.total}` : ""}</Badge>
          {subjectName(c.subjectId) && <span className="flex items-center gap-1.5 text-xs text-muted"><SubjectDot color={colorOf(c)} />{subjectName(c.subjectId)}</span>}
        </div>
        <p className="font-serif text-[16px] leading-relaxed text-bright"><InlineMarkdown>{c.text}</InlineMarkdown></p>
        {c.userNote && (
          <div className="mt-3 rounded-md border border-line bg-raised/40 px-3 py-2">
            <p className="mb-1 text-[11px] font-medium text-muted">Ghi chú của bạn (từ Obsidian)</p>
            <p className="whitespace-pre-wrap text-[13px] text-text">{c.userNote}</p>
          </div>
        )}
      </div>
      <ErrorNote message={err} />
      <div className="flex gap-2">
        <Button variant="primary" size="sm" onClick={async () => { try { go(`/s/${(await api.practice({ claimIds: [c.id] })).id}`); } catch (e) { setErr((e as Error).message); } }}><Dumbbell />Luyện mệnh đề này</Button>
        <Button size="sm" onClick={() => setWriting(true)}><Layers3 />Viết thẻ</Button>
      </div>
      <CardEditor open={writing} seed={{ claimId: c.id, claimText: c.text, subjectId: c.subjectId }} onClose={() => setWriting(false)} onSaved={() => { setWriting(false); libraryChanged(); }} />
      <List title="Tiền đề (cần hiểu trước)" items={pre} />
      <List title="Dẫn tới" items={post} />
      <div>
        <p className="mb-1.5 text-xs text-faint">Nguồn</p>
        <ul className="flex flex-col gap-1">
          {c.sources.map((s, i) => s.note ? (
            <li key={`note-${s.note}-${i}`}>
              <a href={vault ? `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(s.note)}` : undefined} className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-text hover:bg-raised">
                <NotebookPen className="size-3.5 shrink-0 text-faint" />
                <span className="min-w-0 flex-1 truncate">Ghi chú: {s.note}</span>
                {vault && <span className="flex items-center gap-1 text-xs text-muted group-hover:text-star">Mở trong Obsidian<ArrowRight className="size-3" /></span>}
              </a>
            </li>
          ) : s.sessionId && (
            <li key={`${s.sessionId}-${i}`}>
              <a href={`#/s/${s.sessionId}${s.eventId ? `?e=${s.eventId}` : ""}`} className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-text hover:bg-raised">
                <BookOpen className="size-3.5 shrink-0 text-faint" />
                <span className="min-w-0 flex-1 truncate">{sessions.get(s.sessionId!) ?? "Buổi học đã xóa"}</span>
                <span className="flex items-center gap-1 text-xs text-muted group-hover:text-star">{s.eventId ? "Mở đoạn đã học" : "Mở buổi"}<ArrowRight className="size-3" /></span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function GraphPage({ claimId }: { claimId: string | null }) {
  const { sessions, subjects } = useLibrary();
  const [g, setG] = useState<GraphData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("free");
  const [subject, setSubject] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [hover, setHover] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });

  const loadGraph = () => api.graph().then(setG).catch((e) => setError((e as Error).message));
  useEffect(() => { void loadGraph(); }, []);
  // Tên vault Obsidian (thư mục cuối của đường dẫn) để mở note gốc bằng obsidian://.
  const [vaultName, setVaultName] = useState<string | null>(null);
  useEffect(() => { api.settings().then((s) => setVaultName(s.vaultPath ? s.vaultPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? null : null)).catch(() => {}); }, []);
  const [importing, setImporting] = useState<File[] | null>(null);
  // Chỉ nhận ghi chú, tối đa số ghi chú một lần nhập: thư mục vault có cả ảnh đính kèm, file thừa được báo là bỏ qua.
  useDropTarget({ label: "Thả ghi chú .md hoặc .txt để nhập vào đồ thị", limit: MAX_IMPORT_NOTES, accept: isNoteFile, onFiles: (fs) => {
    const notes = fs.filter((f) => isNoteFile(f.name));
    // Không có file ghi chú nào: báo rõ thay vì mở danh sách note trong vault.
    if (!notes.length) return setError("Chỉ nhập được ghi chú .md, .markdown hoặc .txt vào đồ thị.");
    setError(null);
    setImporting(notes);
  } });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [g !== null]);

  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const colorOf = (c: Claim) => (c.subjectId && subjectById.get(c.subjectId)?.color) || NEUTRAL;
  const sessionTitles = useMemo(() => new Map(sessions.map((s) => [s.id, s.title])), [sessions]);
  // Môn đã xóa mà mệnh đề còn giữ id (dữ liệu cũ) cũng tính là chưa xếp môn.
  const claims = useMemo(() => (g?.claims ?? []).filter((c) => !subject || (subject === "_none" ? !c.subjectId || !subjectById.has(c.subjectId) : c.subjectId === subject)), [g, subject, subjectById]);
  const edges = useMemo(() => {
    const ids = new Set(claims.map((c) => c.id));
    return (g?.edges ?? []).filter((e) => ids.has(e.from) && ids.has(e.to));
  }, [g, claims]);
  const pos = useMemo(() => layout(claims, edges, mode), [claims, edges, mode]);
  const degree = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of edges) for (const id of [e.from, e.to]) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [edges]);
  const matches = useMemo(() => {
    const w = fold(q).split(/\s+/).filter(Boolean);
    return w.length ? new Set(claims.filter((c) => w.every((x) => fold(c.text).includes(x))).map((c) => c.id)) : null;
  }, [q, claims]);
  const selected = claimId ? g?.claims.find((c) => c.id === claimId) ?? null : null;
  const near = useMemo(() => {
    const focus = hover ?? selected?.id;
    if (!focus) return null;
    const s = new Set([focus]);
    for (const e of edges) { if (e.from === focus) s.add(e.to); if (e.to === focus) s.add(e.from); }
    return s;
  }, [hover, selected, edges]);

  // Đổi dữ liệu hoặc cách sắp xếp thì thu phóng cho vừa khung.
  useEffect(() => {
    if (!pos.size) return;
    const ps = [...pos.values()];
    const bw = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x)) + 260;
    const bh = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y)) + 120;
    setView({ x: 0, y: 0, k: Math.max(0.35, Math.min(1.8, size.w / bw, size.h / bh)) });
  }, [pos, size.w, size.h]);

  // Chọn một mệnh đề thì đưa nó vào giữa khung.
  useEffect(() => {
    const p = selected && pos.get(selected.id);
    if (p) setView((v) => ({ ...v, x: -p.x * v.k, y: -p.y * v.k }));
  }, [selected?.id, pos]);

  const pick = (id: string | null) => go(id ? `/graph?c=${id}` : "/graph");
  const onWheel = (e: RWheelEvent) => setView((v) => ({ ...v, k: Math.min(3, Math.max(0.3, v.k * (e.deltaY < 0 ? 1.12 : 0.89))) }));
  // moved: lần kéo vừa rồi có dời nền quá 4px không; có thì cú nhả chuột không tính là bấm vào nền (không đóng khung chi tiết).
  const moved = useRef(false);
  const onDown = (e: RPointerEvent) => { moved.current = false; drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) moved.current = true;
    setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
  };
  const onUp = () => { drag.current = null; };
  const showLabels = view.k >= 1.25 || claims.length <= 30;

  return (
    <div className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-void/85 px-8 py-4 backdrop-blur">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-[20px] font-semibold tracking-tight"><Network className="size-5 text-star" />Đồ thị tri thức</h1>
          <p className="mt-0.5 text-[13px] text-muted">Mỗi chấm là một mệnh đề bạn đã học; mũi tên đi từ tiền đề tới kết luận. Học xong mỗi buổi, AI tự ghi thêm vào đây.</p>
        </div>
        <div className="relative w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
          <Input aria-label="Tìm mệnh đề" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm mệnh đề (không dấu cũng được)" className="pl-9" />
        </div>
        <Select aria-label="Lọc theo môn" className="h-9 w-44" value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">Mọi môn</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="_none">Chưa xếp môn</option>
        </Select>
        <Button onClick={() => setImporting([])}><NotebookPen />Nhập ghi chú</Button>
        <Button title={subject && subject !== "_none" ? "Luyện bài trộn các mệnh đề yếu của môn đang lọc" : "Luyện bài trộn các mệnh đề yếu từ nhiều môn"} onClick={async () => { try { go(`/s/${(await api.practice({ interleave: true, ...(subject && subject !== "_none" ? { subjectId: subject } : {}) })).id}`); } catch (e) { setError((e as Error).message); } }}><Shuffle />Luyện xen kẽ</Button>
        <div role="radiogroup" aria-label="Cách sắp xếp" className="flex gap-0.5 rounded-md border border-line-strong p-0.5">
          {([["free", "Tự do"], ["depth", "Theo độ sâu suy luận"]] as const).map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)}
              className={cn("h-7 cursor-pointer rounded px-2.5 text-xs transition-colors", mode === id ? "bg-raised text-bright" : "text-muted hover:text-text")}>{label}</button>
          ))}
        </div>
      </header>
      <ErrorNote message={error} />
      <PendingDeletes onChanged={() => { void loadGraph(); }} />
      <ImportNotes open={importing !== null} files={importing ?? []} subjects={subjects} onClose={() => setImporting(null)} onDone={() => { void loadGraph(); }} />
      <div className="flex min-h-0 flex-1">
        <div ref={box} className="relative min-w-0 flex-1 overflow-hidden bg-[#060709]">
          {g && claims.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <Network className="size-9 text-faint" />
              <p className="text-[15px] font-medium text-bright">{g.claims.length ? "Không có mệnh đề nào trong môn này" : "Đồ thị đang trống"}</p>
              <p className="max-w-[52ch] text-[13px] text-muted">Học xong một buổi, AI rút ra các mệnh đề và chuỗi suy luận rồi nối chúng với những gì bạn đã học trước đó. Buổi đã xong từ trước có nút "Ghi vào đồ thị" ở cuối trang buổi học.</p>
              <Button variant="primary" className="mt-2" onClick={() => go("/")}>Bắt đầu một buổi học</Button>
            </div>
          ) : (
            <svg className="size-full cursor-grab touch-none select-none active:cursor-grabbing" onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
              onClick={(e) => { if (e.target === e.currentTarget && !moved.current) pick(null); }}>
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#3a404c" /></marker>
                <marker id="arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#d2a85b" /></marker>
              </defs>
              <g transform={`translate(${size.w / 2 + view.x},${size.h / 2 + view.y}) scale(${view.k})`}>
                {edges.map((e) => {
                  const a = pos.get(e.from), b = pos.get(e.to);
                  if (!a || !b) return null;
                  const hi = !!near && near.has(e.from) && near.has(e.to);
                  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, rb = 6 + Math.min(6, degree.get(e.to) ?? 0);
                  return <line key={`${e.from}-${e.to}`} x1={a.x} y1={a.y} x2={b.x - (dx / len) * (rb + 3)} y2={b.y - (dy / len) * (rb + 3)}
                    stroke={hi ? "#d2a85b" : "#2a2f39"} strokeOpacity={near && !hi ? 0.35 : 1} strokeWidth={hi ? 1.4 : 1} markerEnd={`url(#${hi ? "arrow-hi" : "arrow"})`} />;
                })}
                {claims.map((c) => {
                  const p = pos.get(c.id)!;
                  const r = 5 + Math.min(6, degree.get(c.id) ?? 0);
                  const m = mastery(c);
                  const dim = (near && !near.has(c.id)) || (matches && !matches.has(c.id));
                  const isSel = selected?.id === c.id;
                  return (
                    <g key={c.id} transform={`translate(${p.x},${p.y})`} opacity={dim ? 0.25 : 1} className="cursor-pointer"
                      onPointerDown={(e) => e.stopPropagation()} onClick={() => pick(c.id)} onMouseEnter={() => setHover(c.id)} onMouseLeave={() => setHover(null)}>
                      <title>{c.text}</title>
                      {isSel && <circle r={r + 7} fill="none" stroke="#d2a85b" strokeOpacity={0.6} />}
                      <circle r={r} fill={m === "untested" ? "#0d0f13" : colorOf(c)} fillOpacity={m === "shaky" ? 0.45 : 1} stroke={colorOf(c)} strokeWidth={1.5} strokeDasharray={m === "untested" ? "2 2" : undefined} />
                      {(showLabels || isSel || hover === c.id || matches?.has(c.id)) && (
                        <text y={r + 13} textAnchor="middle" fontSize={10.5 / Math.max(1, view.k * 0.8)} fill={isSel || hover === c.id ? "#d9dde4" : "#7a8291"} style={{ pointerEvents: "none" }}>
                          {c.text.replace(/\$/g, "").length > 42 ? `${c.text.replace(/\$/g, "").slice(0, 41)}…` : c.text.replace(/\$/g, "")}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          )}
          {g && claims.length > 0 && (
            <div className="pointer-events-none absolute bottom-4 left-4 flex items-center gap-4 rounded-md border border-line bg-surface/90 px-3 py-2 text-[11px] text-muted">
              <span className="tabular text-text">{claims.length} mệnh đề, {edges.length} liên kết</span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-text" />vững</span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-text/45" />chưa chắc</span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full border border-dashed border-text" />chưa kiểm</span>
              <span>Cuộn để phóng to, kéo để di chuyển</span>
            </div>
          )}
        </div>
        {selected && g && (
          <aside className="w-[360px] shrink-0 overflow-y-auto border-l border-line bg-[#090a0d] p-5">
            <div className="mb-3 flex justify-end">
              <button type="button" aria-label="Đóng" onClick={() => pick(null)} className="cursor-pointer rounded p-1 text-muted hover:bg-raised hover:text-text"><X className="size-4" /></button>
            </div>
            <Detail c={selected} g={g} onPick={pick} sessions={sessionTitles} vault={vaultName} colorOf={colorOf} subjectName={(id) => (id ? subjectById.get(id)?.name ?? null : null)} />
          </aside>
        )}
      </div>
    </div>
  );
}
