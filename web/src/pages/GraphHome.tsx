import { Dumbbell, FileQuestion, ListTree, Network, NotebookPen, Search, Shuffle, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_IMPORT_NOTES, isNoteFile } from "../../../shared/filetypes";
import { inferencesOf, type Claim, type GraphData } from "../../../shared/graph";
import { MAX_PRACTICE_FOCUS } from "../../../shared/practice";
import { fold } from "../../../shared/subjects";
import { api } from "@/api";
import { ChainList } from "@/components/ChainList";
import { ErrorNote } from "@/components/ErrorNote";
import { ImportNotes } from "@/components/ImportNotes";
import { PendingDeletes } from "@/components/ObsidianSync";
import { OwnProblemDialog } from "@/components/OwnProblem";
import { Detail } from "@/components/graph/Detail";
import { HoverCard } from "@/components/graph/HoverCard";
import { NebulaGraph } from "@/components/graph/NebulaGraph";
import { PhysicsPanel } from "@/components/graph/PhysicsPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDropTarget } from "@/drop";
import { COLOR_BY_KEY, DEFAULT_PHYSICS, PHYSICS_KEY, clusterKey, clusterLabel, clustersOf, glowColor, readPhysics, type ColorBy, type Mode, type Physics } from "@/graphView";
import { useLibrary } from "@/library";
import { cn } from "@/lib/cn";
import { go } from "@/router";

/** Chọn tối đa chừng này mệnh đề cho một buổi luyện (giới hạn của API). */
const MAX_PICK = 10;
const TOOL = "flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line bg-surface/80 px-2 font-mono text-[11px] text-muted backdrop-blur transition-colors hover:border-line-strong hover:text-text [&_svg]:size-3.5";

function usePhysics(): [Physics, (p: Physics) => void] {
  const [p, setP] = useState<Physics>(() => {
    try { return readPhysics(JSON.parse(localStorage.getItem(PHYSICS_KEY) ?? "null")); } catch { return DEFAULT_PHYSICS; }
  });
  return [p, (n) => { setP(n); try { localStorage.setItem(PHYSICS_KEY, JSON.stringify(n)); } catch { /* không lưu được thì thôi */ } }];
}

function useColorBy(): [ColorBy, (c: ColorBy) => void] {
  const [c, setC] = useState<ColorBy>(() => (localStorage.getItem(COLOR_BY_KEY) === "subject" ? "subject" : "session"));
  return [c, (n) => { setC(n); try { localStorage.setItem(COLOR_BY_KEY, n); } catch { /* không lưu được thì thôi */ } }];
}

/** Nút chuyển kiểu chữ mono nhỏ, như thanh công cụ trong video. */
function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex h-7 items-center gap-0.5 rounded-md border border-line bg-surface/80 p-0.5 backdrop-blur">
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={cn("h-full cursor-pointer rounded px-2 font-mono text-[11px] transition-colors", value === v ? "bg-raised text-bright" : "text-muted hover:text-text")}>{l}</button>
      ))}
    </div>
  );
}

/** Màn chính: đồ thị tri thức tinh vân phủ kín, thanh công cụ nhỏ ở góc trên phải. */
export function GraphHome({ subjectId: _subjectId, claimId }: { subjectId: string | null; claimId: string | null }) {
  const { sessions, subjects } = useLibrary();
  const [g, setG] = useState<GraphData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("free");
  const [tab, setTab] = useState<"map" | "chains">("map");
  const [colorBy, setColorBy] = useColorBy();
  const [physics, setPhysics] = usePhysics();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState("");
  const [starting, setStarting] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [q, setQ] = useState("");
  const [hovered, setHovered] = useState<Claim | null>(null);
  const [mouse, setMouse] = useState({ x: 0, y: 0 });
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
  }, []);

  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const subjectNames = useMemo(() => new Map(subjects.map((s) => [s.id, s.name])), [subjects]);
  const sessionTitles = useMemo(() => new Map(sessions.map((s) => [s.id, s.title])), [sessions]);
  const labelOf = (key: string) => clusterLabel(key, sessionTitles, subjectNames);
  const colorOf = (c: Claim) => { const k = clusterKey(c, colorBy); return k ? glowColor(k, 1, subjectById) : "#8b93a3"; };
  // Môn đã xóa mà mệnh đề còn giữ id (dữ liệu cũ) cũng tính là chưa xếp môn.
  const claims = useMemo(() => (g?.claims ?? []).filter((c) => !subject || (subject === "_none" ? !c.subjectId || !subjectById.has(c.subjectId) : c.subjectId === subject)), [g, subject, subjectById]);
  const edges = useMemo(() => {
    const ids = new Set(claims.map((c) => c.id));
    return (g?.edges ?? []).filter((e) => ids.has(e.from) && ids.has(e.to));
  }, [g, claims]);
  const steps = useMemo(() => inferencesOf(edges), [edges]);
  const matches = useMemo(() => {
    const w = fold(q).split(/\s+/).filter(Boolean);
    return w.length ? new Set(claims.filter((c) => w.every((x) => fold(c.text).includes(x))).map((c) => c.id)) : null;
  }, [q, claims]);
  const selected = claimId ? g?.claims.find((c) => c.id === claimId) ?? null : null;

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
  const tooMany = picked.size > MAX_PICK;

  return (
    <div className="relative h-screen overflow-hidden">
      <div ref={box} className="absolute inset-0"
        onMouseMove={(e) => { if (!hovered) return; const r = e.currentTarget.getBoundingClientRect(); setMouse({ x: e.clientX - r.left, y: e.clientY - r.top }); }}>
        {g && claims.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <Network className="size-8 text-faint" />
            <p className="text-[15px] font-medium text-bright">{g.claims.length ? "Không có mệnh đề nào trong môn này" : "Đồ thị đang trống"}</p>
            <p className="max-w-[52ch] text-[13px] text-muted">Học xong một buổi, AI rút ra các mệnh đề và chuỗi suy luận rồi nối chúng với những gì bạn đã học trước đó. Viết điều bạn muốn học ở thanh bên dưới để bắt đầu.</p>
          </div>
        ) : tab === "chains" ? (
          <div className="absolute inset-0 pt-12">
            <ChainList claims={matches ? claims.filter((c) => matches.has(c.id)) : claims} edges={edges} sessionTitles={sessionTitles} picked={picked} setPicked={setPicked} onOpen={(id) => { setTab("map"); pick(id); }} />
          </div>
        ) : g && (
          <NebulaGraph claims={claims} edges={edges} mode={mode} colorBy={colorBy} physics={physics} matches={matches} selectedId={selected?.id ?? null}
            picked={picked} subjects={subjectById} labelOf={labelOf} onPick={pick} onTogglePick={togglePicked} onHover={setHovered} width={size.w} height={size.h} />
        )}
      </div>

      <div className="absolute top-3 right-3 left-3 z-10 flex flex-wrap items-center justify-end gap-1.5">
        <ErrorNote message={error} />
        <div className="relative w-52">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-faint" />
          <Input aria-label="Tìm mệnh đề" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm nút…" className="h-7 bg-surface/80 pl-7 font-mono text-[11px] backdrop-blur" />
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as "map" | "chains")}>
          <TabsList className="h-7 border border-line bg-surface/80 p-0.5 backdrop-blur">
            <TabsTrigger value="map" className="h-full px-2 font-mono text-[11px]"><Network />Đồ thị</TabsTrigger>
            <TabsTrigger value="chains" className="h-full px-2 font-mono text-[11px]"><ListTree />Chuỗi</TabsTrigger>
          </TabsList>
        </Tabs>
        <select aria-label="Lọc theo môn" value={subject} onChange={(e) => setSubject(e.target.value)} className={cn(TOOL, "pr-1")}>
          <option value="">Mọi môn</option>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="_none">Chưa xếp môn</option>
        </select>
        {tab === "map" && (
          <>
            <Seg label="Cách sắp xếp" value={mode} onChange={setMode} options={[["free", "Tự do"], ["depth", "Độ sâu"]]} />
            <Seg label="Tô màu theo" value={colorBy} onChange={setColorBy} options={[["session", "Màu: buổi"], ["subject", "môn"]]} />
            <Popover>
              <PopoverTrigger asChild><button type="button" className={TOOL}><SlidersHorizontal />Lực</button></PopoverTrigger>
              <PopoverContent align="end" className="w-auto border-line-strong bg-surface p-3"><PhysicsPanel p={physics} set={setPhysics} /></PopoverContent>
            </Popover>
          </>
        )}
        <button type="button" className={TOOL} onClick={() => setImporting([])}><NotebookPen />Nhập ghi chú</button>
        <button type="button" className={TOOL} onClick={() => setOwnOpen(true)} title="Luyện một bài bạn tự đưa (dán đề hoặc chọn file)"><FileQuestion />Bài của tôi</button>
        <button type="button" className={TOOL} title={subject && subject !== "_none" ? "Luyện bài trộn các mệnh đề yếu của môn đang lọc" : "Luyện bài trộn các mệnh đề yếu từ nhiều môn"}
          onClick={async () => { try { go(`/s/${(await api.practice({ interleave: true, ...(subject && subject !== "_none" ? { subjectId: subject } : {}) })).id}`); } catch (e) { setError((e as Error).message); } }}><Shuffle />Xen kẽ</button>
      </div>

      <PendingDeletes onChanged={() => { void loadGraph(); }} />
      <ImportNotes open={importing !== null} files={importing ?? []} subjects={subjects} onClose={() => setImporting(null)} onDone={() => { void loadGraph(); }} />
      <OwnProblemDialog open={ownOpen} onClose={() => setOwnOpen(false)} claimIds={[...picked].slice(0, MAX_PICK)} />

      {tab === "map" && hovered && <HoverCard claim={hovered} x={mouse.x} y={mouse.y} places={clustersOf(hovered).map(labelOf)} />}

      {tab === "map" && g && claims.length > 0 && (
        <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 font-mono text-[10.5px] text-faint">
          <span className="text-muted">{claims.length} mệnh đề · {steps.length} bước</span>
          <span>A ∧ B ⟹ C</span>
          <span>Ctrl+bấm để chọn nhiều</span>
        </div>
      )}

      {picked.size > 0 && (
        <div className="absolute bottom-16 left-1/2 z-10 flex w-[560px] max-w-[92%] -translate-x-1/2 items-center gap-2 rounded-lg border border-line-strong bg-surface/95 px-3 py-2 shadow-[0_20px_50px_-20px_#000] backdrop-blur">
          <span className="shrink-0 font-mono text-[11px] text-text">Đã chọn {picked.size} mệnh đề</span>
          <Input aria-label="Trọng tâm buổi luyện" value={focus} maxLength={MAX_PRACTICE_FOCUS} onChange={(e) => setFocus(e.target.value)} placeholder="Trọng tâm (không bắt buộc)" className="h-7 text-[12.5px]" />
          <Button variant="primary" size="sm" className="shrink-0" disabled={tooMany || starting} onClick={() => void startPractice()}><Dumbbell />Luyện</Button>
          <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setPicked(new Set())}>Bỏ chọn</Button>
          {tooMany && <span className="text-[11px] text-star">tối đa {MAX_PICK}</span>}
        </div>
      )}

      {selected && g && (
        <aside className="absolute top-12 right-3 bottom-3 z-10 w-[360px] overflow-y-auto rounded-lg border border-line-strong bg-surface/95 p-4 backdrop-blur">
          <div className="mb-2 flex justify-end">
            <button type="button" aria-label="Đóng" onClick={() => pick(null)} className="cursor-pointer rounded p-1 text-muted hover:bg-raised hover:text-text"><X className="size-4" /></button>
          </div>
          <Detail c={selected} g={g} onPick={pick} sessions={sessionTitles} vault={vaultName} colorOf={colorOf} subjectName={(id) => (id ? subjectById.get(id)?.name ?? null : null)} />
        </aside>
      )}
    </div>
  );
}
