import { ArrowRight, BookOpen, Dumbbell, FileQuestion, Layers3, ListTree, Network, NotebookPen, Search, Shuffle, SlidersHorizontal, X } from "lucide-react";
import { ImportNotes } from "../components/ImportNotes";
import { useDropTarget } from "../drop";
import { CardEditor } from "../components/CardEditor";
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from "react";
import { MASTERY_LABEL, conclusionsOf, inferencesOf, mastery, type Claim, type GraphData } from "../../../shared/graph";
import { MAX_PRACTICE_FOCUS } from "../../../shared/practice";
import { ChainList } from "../components/ChainList";
import { OwnProblemDialog } from "../components/OwnProblem";
import { DEFAULT_PHYSICS, PHYSICS_RANGE, clusterColor, clusterLabel, clusterOf, hullPath, junction, layout, readPhysics, type Mode, type Physics, type Pt } from "../graphView";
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

const KIND = { concept: "Khái niệm", fact: "Điều cần nhớ", procedure: "Cách làm" } as const;
const NEUTRAL = "#8b93a3";
/** Chọn tối đa chừng này mệnh đề cho một buổi luyện (giới hạn của API). */
const MAX_PICK = 10;
const PHYSICS_KEY = "lh.graph.physics";
const PHYSICS_LABEL: Record<keyof typeof PHYSICS_RANGE, string> = {
  repulsion: "Lực đẩy giữa các điểm", attraction: "Lực hút của cạnh", length: "Độ dài cạnh", center: "Kéo về tâm",
  cluster: "Kéo về cụm", friction: "Ma sát", depthStrength: "Độ mạnh theo độ sâu", depthSpacing: "Khoảng cách mỗi tầng",
};

function usePhysics(): [Physics, (p: Physics) => void] {
  const [p, setP] = useState<Physics>(() => {
    try { return readPhysics(JSON.parse(localStorage.getItem(PHYSICS_KEY) ?? "null")); } catch { return DEFAULT_PHYSICS; }
  });
  return [p, (n) => { setP(n); try { localStorage.setItem(PHYSICS_KEY, JSON.stringify(n)); } catch { /* không lưu được thì thôi */ } }];
}

function PhysicsPanel({ p, set, onClose }: { p: Physics; set: (p: Physics) => void; onClose: () => void }) {
  return (
    <div className="absolute top-3 right-3 z-10 w-64 rounded-lg border border-line-strong bg-surface/95 p-3 text-[12px] shadow-[0_20px_50px_-20px_#000] backdrop-blur">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-medium text-bright">Chỉnh lực</span>
        <button type="button" aria-label="Đóng" onClick={onClose} className="cursor-pointer rounded p-0.5 text-muted hover:text-text"><X className="size-3.5" /></button>
      </div>
      <div className="flex flex-col gap-2">
        {(Object.keys(PHYSICS_RANGE) as (keyof typeof PHYSICS_RANGE)[]).map((k) => {
          const [lo, hi, step] = PHYSICS_RANGE[k];
          return (
            <label key={k} className="flex flex-col gap-0.5">
              <span className="flex justify-between text-muted"><span>{PHYSICS_LABEL[k]}</span><span className="tabular-nums text-text">{p[k]}</span></span>
              <input type="range" min={lo} max={hi} step={step} value={p[k]} onChange={(e) => set({ ...p, [k]: Number(e.target.value) })} className="h-1 cursor-pointer accent-[#d2a85b]" />
            </label>
          );
        })}
        <label className="mt-1 flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" checked={p.backdrop} onChange={() => set({ ...p, backdrop: !p.backdrop })} className="accent-[#d2a85b]" />Nền màu cho mỗi buổi học</label>
        <label className="flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" checked={p.labels} onChange={() => set({ ...p, labels: !p.labels })} className="accent-[#d2a85b]" />Tên buổi học trên cụm</label>
        <Button size="sm" className="mt-1 self-end" onClick={() => set(DEFAULT_PHYSICS)}>Mặc định</Button>
      </div>
    </div>
  );
}

function Detail({ c, g, onPick, sessions, colorOf, subjectName, vault }: {
  c: Claim; g: GraphData; onPick: (id: string) => void; vault: string | null;
  sessions: Map<string, string>; colorOf: (c: Claim) => string; subjectName: (id: string | null) => string | null;
}) {
  const byId = new Map(g.claims.map((x) => [x.id, x]));
  // Mỗi bước suy luận dẫn tới mệnh đề này là một nhóm tiền đề; bước nhiều tiền đề cần cả nhóm cùng lúc.
  const steps = inferencesOf(g.edges.filter((e) => e.to === c.id)).map((x) => x.premises.map((id) => byId.get(id)).filter((k): k is Claim => !!k)).filter((xs) => xs.length);
  const post = conclusionsOf(g.edges, c.id).map((id) => byId.get(id)).filter((x): x is Claim => !!x);
  const m = mastery(c);
  const [writing, setWriting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const List = ({ title, items }: { title: string; items: Claim[] }) => items.length ? (
    <div>
      {title && <p className="mb-1.5 text-xs text-faint">{title}</p>}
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
      {steps.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs text-faint">Tiền đề (cần hiểu trước)</p>
          <div className="flex flex-col gap-2">
            {steps.map((xs, i) => (
              <div key={i} className={cn(xs.length > 1 && "rounded-md border border-line px-1 py-1")}>
                {xs.length > 1 && <p className="px-2 pb-0.5 text-[11px] text-star">cần cả {xs.length} cùng lúc (∧)</p>}
                <List title="" items={xs} />
              </div>
            ))}
          </div>
        </div>
      )}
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
  const [tab, setTab] = useState<"map" | "chains">("map");
  const [colorBy, setColorBy] = useState<"subject" | "session">("session");
  const [physics, setPhysics] = usePhysics();
  const [showPhysics, setShowPhysics] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState("");
  const [starting, setStarting] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);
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
  }, [g !== null, tab]);

  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const colorOf = (c: Claim) => {
    if (colorBy === "session") {
      const k = clusterOf(c);
      return k ? clusterColor(k) : NEUTRAL;
    }
    return (c.subjectId && subjectById.get(c.subjectId)?.color) || NEUTRAL;
  };
  const sessionTitles = useMemo(() => new Map(sessions.map((s) => [s.id, s.title])), [sessions]);
  // Môn đã xóa mà mệnh đề còn giữ id (dữ liệu cũ) cũng tính là chưa xếp môn.
  const claims = useMemo(() => (g?.claims ?? []).filter((c) => !subject || (subject === "_none" ? !c.subjectId || !subjectById.has(c.subjectId) : c.subjectId === subject)), [g, subject, subjectById]);
  const edges = useMemo(() => {
    const ids = new Set(claims.map((c) => c.id));
    return (g?.edges ?? []).filter((e) => ids.has(e.from) && ids.has(e.to));
  }, [g, claims]);
  const steps = useMemo(() => inferencesOf(edges), [edges]);
  const pos = useMemo(() => layout(claims, edges, mode, physics), [claims, edges, mode, physics]);
  const degree = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of edges) for (const id of [e.from, e.to]) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [edges]);
  // Cụm theo buổi học hoặc ghi chú: điểm của các mệnh đề, để vẽ nền và nhãn.
  const clusters = useMemo(() => {
    const m = new Map<string, Pt[]>();
    for (const c of claims) {
      const k = clusterOf(c);
      const p = pos.get(c.id);
      if (k && p) m.set(k, [...(m.get(k) ?? []), p]);
    }
    return [...m.entries()].map(([key, pts]) => ({
      key, pts, label: clusterLabel(key, sessionTitles),
      // Nhãn đặt trên đỉnh cụm, ngoài vùng các điểm, để không đè lên nhãn mệnh đề.
      cx: pts.reduce((s, p) => s + p.x, 0) / pts.length, cy: Math.min(...pts.map((p) => p.y)) - 34,
    }));
  }, [claims, pos, sessionTitles]);
  const matches = useMemo(() => {
    const w = fold(q).split(/\s+/).filter(Boolean);
    return w.length ? new Set(claims.filter((c) => w.every((x) => fold(c.text).includes(x))).map((c) => c.id)) : null;
  }, [q, claims]);
  const selected = claimId ? g?.claims.find((c) => c.id === claimId) ?? null : null;
  // Rê vào một mệnh đề: sáng các bước suy luận có nó (là tiền đề hay kết luận) và mọi mệnh đề trong các bước đó.
  const near = useMemo(() => {
    const f = hover ?? selected?.id;
    if (!f) return null;
    const s = new Set([f]);
    for (const x of steps) if (x.conclusion === f || x.premises.includes(f)) { s.add(x.conclusion); for (const p of x.premises) s.add(p); }
    return { focus: f, ids: s };
  }, [hover, selected, steps]);
  const stepHi = (x: { premises: string[]; conclusion: string }) => !!near && (x.conclusion === near.focus || x.premises.includes(near.focus));

  // Đổi dữ liệu hoặc cách sắp xếp thì thu phóng cho vừa khung.
  useEffect(() => {
    if (!pos.size) return;
    const ps = [...pos.values()];
    const bw = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x)) + 260;
    const bh = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y)) + 120;
    setView({ x: 0, y: 0, k: Math.max(0.2, Math.min(1.8, size.w / bw, size.h / bh)) });
  }, [pos, size.w, size.h]);

  // Chọn một mệnh đề thì đưa nó vào giữa khung.
  useEffect(() => {
    const p = selected && pos.get(selected.id);
    if (p) setView((v) => ({ ...v, x: -p.x * v.k, y: -p.y * v.k }));
  }, [selected?.id, pos]);

  const pick = (id: string | null) => go(id ? `/graph?c=${id}` : "/graph");
  const togglePicked = (id: string) => setPicked((old) => {
    const n = new Set(old);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const startPractice = async () => {
    setStarting(true);
    setError(null);
    try {
      go(`/s/${(await api.practice({ claimIds: [...picked], ...(focus.trim() ? { focus: focus.trim() } : {}) })).id}`);
    } catch (e) {
      setError((e as Error).message);
      setStarting(false);
    }
  };
  const onWheel = (e: RWheelEvent) => setView((v) => ({ ...v, k: Math.min(3, Math.max(0.2, v.k * (e.deltaY < 0 ? 1.12 : 0.89))) }));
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
  const rOf = (id: string) => 5 + Math.min(6, degree.get(id) ?? 0);
  /** Điểm dừng mũi tên trước vòng tròn của kết luận. */
  const tip = (from: Pt, to: Pt, id: string) => {
    const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1, r = rOf(id) + 3;
    return { x: to.x - (dx / len) * r, y: to.y - (dy / len) * r };
  };
  const tooMany = picked.size > MAX_PICK;

  return (
    <div className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-void/85 px-8 py-4 backdrop-blur">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-[20px] font-semibold tracking-tight"><Network className="size-5 text-star" />Đồ thị tri thức</h1>
          <p className="mt-0.5 text-[13px] text-muted">Mỗi chấm là một mệnh đề bạn đã học; mũi tên đi từ tiền đề tới kết luận, các nhánh nhập lại nghĩa là cần cả các tiền đề cùng lúc. Ctrl+bấm để chọn nhiều mệnh đề đem luyện.</p>
        </div>
        <div role="tablist" aria-label="Cách xem" className="flex gap-0.5 rounded-md border border-line-strong p-0.5">
          {([["map", "Đồ thị", Network], ["chains", "Chuỗi suy luận", ListTree]] as const).map(([id, label, Icon]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={cn("flex h-7 cursor-pointer items-center gap-1.5 rounded px-2.5 text-xs transition-colors", tab === id ? "bg-raised text-bright" : "text-muted hover:text-text")}><Icon className="size-3.5" />{label}</button>
          ))}
        </div>
        <div className="relative w-56">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
          <Input aria-label="Tìm mệnh đề" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm mệnh đề (không dấu cũng được)" className="pl-9" />
        </div>
        <Select aria-label="Lọc theo môn" className="h-9 w-40" value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">Mọi môn</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="_none">Chưa xếp môn</option>
        </Select>
        <Button onClick={() => setImporting([])}><NotebookPen />Nhập ghi chú</Button>
        <Button onClick={() => setOwnOpen(true)} title="Luyện một bài bạn tự đưa (dán đề hoặc chọn file)"><FileQuestion />Luyện bài của tôi</Button>
        <Button title={subject && subject !== "_none" ? "Luyện bài trộn các mệnh đề yếu của môn đang lọc" : "Luyện bài trộn các mệnh đề yếu từ nhiều môn"} onClick={async () => { try { go(`/s/${(await api.practice({ interleave: true, ...(subject && subject !== "_none" ? { subjectId: subject } : {}) })).id}`); } catch (e) { setError((e as Error).message); } }}><Shuffle />Luyện xen kẽ</Button>
        {tab === "map" && (
          <>
            <div role="radiogroup" aria-label="Cách sắp xếp" className="flex gap-0.5 rounded-md border border-line-strong p-0.5">
              {([["free", "Tự do"], ["depth", "Theo độ sâu suy luận"]] as const).map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)}
                  className={cn("h-7 cursor-pointer rounded px-2.5 text-xs transition-colors", mode === id ? "bg-raised text-bright" : "text-muted hover:text-text")}>{label}</button>
              ))}
            </div>
            <Select aria-label="Tô màu theo" className="h-9 w-40" value={colorBy} onChange={(e) => setColorBy(e.target.value as "subject" | "session")}>
              <option value="session">Màu theo buổi học</option>
              <option value="subject">Màu theo môn</option>
            </Select>
            <Button aria-pressed={showPhysics} onClick={() => setShowPhysics(!showPhysics)} title="Chỉnh lực của đồ thị"><SlidersHorizontal /></Button>
          </>
        )}
      </header>
      <ErrorNote message={error} />
      <PendingDeletes onChanged={() => { void loadGraph(); }} />
      <ImportNotes open={importing !== null} files={importing ?? []} subjects={subjects} onClose={() => setImporting(null)} onDone={() => { void loadGraph(); }} />
      <OwnProblemDialog open={ownOpen} onClose={() => setOwnOpen(false)} claimIds={[...picked].slice(0, MAX_PICK)} />
      <div className="flex min-h-0 flex-1">
        <div ref={box} className="relative min-w-0 flex-1 overflow-hidden bg-[#060709]">
          {g && claims.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <Network className="size-9 text-faint" />
              <p className="text-[15px] font-medium text-bright">{g.claims.length ? "Không có mệnh đề nào trong môn này" : "Đồ thị đang trống"}</p>
              <p className="max-w-[52ch] text-[13px] text-muted">Học xong một buổi, AI rút ra các mệnh đề và chuỗi suy luận rồi nối chúng với những gì bạn đã học trước đó. Buổi đã xong từ trước có nút "Ghi vào đồ thị" ở cuối trang buổi học.</p>
              <Button variant="primary" className="mt-2" onClick={() => go("/")}>Bắt đầu một buổi học</Button>
            </div>
          ) : tab === "chains" ? (
            <ChainList claims={matches ? claims.filter((c) => matches.has(c.id)) : claims} edges={edges} sessionTitles={sessionTitles} picked={picked} setPicked={setPicked} onOpen={(id) => { setTab("map"); pick(id); }} />
          ) : (
            <svg className="size-full cursor-grab touch-none select-none active:cursor-grabbing" onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
              onClick={(e) => { if (e.target === e.currentTarget && !moved.current) pick(null); }}>
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#3a404c" /></marker>
                <marker id="arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#d2a85b" /></marker>
                <filter id="cluster-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="26" /></filter>
              </defs>
              <g transform={`translate(${size.w / 2 + view.x},${size.h / 2 + view.y}) scale(${view.k})`}>
                {colorBy === "session" && physics.backdrop && (
                  <g filter="url(#cluster-blur)" style={{ pointerEvents: "none" }}>
                    {clusters.map((k) => (
                      <path key={k.key} d={hullPath(k.pts)} fill={clusterColor(k.key)} stroke={clusterColor(k.key)} strokeWidth={70} strokeLinejoin="round" strokeLinecap="round" opacity={0.13} />
                    ))}
                  </g>
                )}
                {steps.map((x) => {
                  const to = pos.get(x.conclusion);
                  const from = x.premises.map((p) => pos.get(p)).filter((p): p is Pt => !!p);
                  if (!to || from.length !== x.premises.length) return null;
                  const hi = stepHi(x);
                  const stroke = hi ? "#d2a85b" : "#2a2f39";
                  const op = near && !hi ? 0.35 : 1;
                  const w = hi ? 1.4 : 1;
                  const marker = `url(#${hi ? "arrow-hi" : "arrow"})`;
                  if (from.length === 1) {
                    const t = tip(from[0], to, x.conclusion);
                    return <line key={x.id + x.conclusion} x1={from[0].x} y1={from[0].y} x2={t.x} y2={t.y} stroke={stroke} strokeOpacity={op} strokeWidth={w} markerEnd={marker} />;
                  }
                  // Bước nhiều tiền đề: các nhánh nhập lại ở một điểm rồi thành một mũi tên tới kết luận.
                  const j = junction(from, to);
                  const t = tip(j, to, x.conclusion);
                  return (
                    <g key={x.id + x.conclusion} strokeOpacity={op}>
                      {from.map((f, i) => <line key={i} x1={f.x} y1={f.y} x2={j.x} y2={j.y} stroke={stroke} strokeWidth={w} />)}
                      <circle cx={j.x} cy={j.y} r={2.2} fill={stroke} fillOpacity={op} />
                      <line x1={j.x} y1={j.y} x2={t.x} y2={t.y} stroke={stroke} strokeWidth={w} markerEnd={marker} />
                    </g>
                  );
                })}
                {claims.map((c) => {
                  const p = pos.get(c.id)!;
                  const r = rOf(c.id);
                  const m = mastery(c);
                  const dim = (near && !near.ids.has(c.id)) || (matches && !matches.has(c.id));
                  const isSel = selected?.id === c.id;
                  const isPicked = picked.has(c.id);
                  return (
                    <g key={c.id} transform={`translate(${p.x},${p.y})`} opacity={dim ? 0.25 : 1} className="cursor-pointer"
                      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => (e.ctrlKey || e.metaKey || e.shiftKey ? togglePicked(c.id) : pick(c.id))}
                      onMouseEnter={() => setHover(c.id)} onMouseLeave={() => setHover(null)}>
                      <title>{c.text}</title>
                      {isSel && <circle r={r + 7} fill="none" stroke="#d2a85b" strokeOpacity={0.6} />}
                      {isPicked && <circle r={r + 4} fill="none" stroke="#8b9be8" strokeWidth={2} />}
                      <circle r={r} fill={m === "untested" ? "#0d0f13" : colorOf(c)} fillOpacity={m === "shaky" ? 0.45 : 1} stroke={colorOf(c)} strokeWidth={1.5} strokeDasharray={m === "untested" ? "2 2" : undefined} />
                      {(showLabels || isSel || hover === c.id || matches?.has(c.id)) && (
                        <text y={r + 13} textAnchor="middle" fontSize={10.5 / Math.max(1, view.k * 0.8)} fill={isSel || hover === c.id ? "#d9dde4" : "#7a8291"} style={{ pointerEvents: "none" }}>
                          {c.text.replace(/\$/g, "").length > 42 ? `${c.text.replace(/\$/g, "").slice(0, 41)}…` : c.text.replace(/\$/g, "")}
                        </text>
                      )}
                    </g>
                  );
                })}
                {colorBy === "session" && physics.labels && clusters.map((k) => (
                  <text key={k.key} x={k.cx} y={k.cy} textAnchor="middle" fontSize={13 / Math.max(0.6, view.k)} fill={clusterColor(k.key)} opacity={0.85}
                    style={{ pointerEvents: "none", paintOrder: "stroke", stroke: "#060709", strokeWidth: 3 / Math.max(0.6, view.k) }} className="font-mono">
                    {k.label.length > 36 ? `${k.label.slice(0, 35)}…` : k.label}
                  </text>
                ))}
              </g>
            </svg>
          )}
          {tab === "map" && showPhysics && <PhysicsPanel p={physics} set={setPhysics} onClose={() => setShowPhysics(false)} />}
          {tab === "map" && g && claims.length > 0 && (
            <div className="pointer-events-none absolute bottom-4 left-4 flex items-center gap-4 rounded-md border border-line bg-surface/90 px-3 py-2 text-[11px] text-muted">
              <span className="tabular text-text">{claims.length} mệnh đề, {steps.length} bước suy luận</span>
              <span className="flex items-center gap-1.5" title="Hai tiền đề cùng dẫn tới một kết luận">
                <svg width="34" height="18" viewBox="0 0 34 18" aria-hidden="true"><line x1="3" y1="3" x2="16" y2="9" stroke="#7a8291" /><line x1="3" y1="15" x2="16" y2="9" stroke="#7a8291" /><line x1="16" y1="9" x2="27" y2="9" stroke="#7a8291" /><path d="M26 6 L31 9 L26 12 z" fill="#7a8291" /><circle cx="3" cy="3" r="2" fill="#4ade80" /><circle cx="3" cy="15" r="2" fill="#f87171" /><circle cx="32" cy="9" r="0" /></svg>
                A ∧ B ⟹ C
              </span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-text" />vững</span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-text/45" />chưa chắc</span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-full border border-dashed border-text" />chưa kiểm</span>
              <span>Cuộn để phóng to, kéo để di chuyển</span>
            </div>
          )}
          {picked.size > 0 && (
            <div className="absolute bottom-16 left-1/2 flex w-[560px] max-w-[92%] -translate-x-1/2 items-center gap-2 rounded-lg border border-line-strong bg-surface/95 px-3 py-2 shadow-[0_20px_50px_-20px_#000] backdrop-blur">
              <span className="shrink-0 text-[12px] text-text tabular-nums">Đã chọn {picked.size} mệnh đề</span>
              <Input aria-label="Trọng tâm buổi luyện" value={focus} maxLength={MAX_PRACTICE_FOCUS} onChange={(e) => setFocus(e.target.value)} placeholder="Trọng tâm (không bắt buộc), ví dụ: thiên về toán" className="h-8 text-[13px]" />
              <Button variant="primary" size="sm" className="shrink-0" disabled={tooMany || starting} title={tooMany ? `Chọn tối đa ${MAX_PICK} mệnh đề` : undefined} onClick={() => void startPractice()}><Dumbbell />Luyện</Button>
              <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setPicked(new Set())}>Bỏ chọn</Button>
              {tooMany && <span className="text-[11px] text-star">tối đa {MAX_PICK}</span>}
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
