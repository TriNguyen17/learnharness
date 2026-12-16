import { Ellipsis, FileQuestion, Filter, ListTree, Loader2, Network, NotebookPen, Search, Shuffle, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { inferencesOf, type Claim, type GraphData } from "../../../shared/graph";
import { fold } from "../../../shared/subjects";
import { api } from "@/api";
import { ChainList, pickRow } from "@/components/ChainList";
import { ErrorNote } from "@/components/ErrorNote";
import { ImportNotes } from "@/components/ImportNotes";
import { PendingDeletes } from "@/components/ObsidianSync";
import { OwnProblemDialog } from "@/components/OwnProblem";
import { PromptBar } from "@/components/PromptBar";
import { Detail } from "@/components/graph/Detail";
import { HoverCard } from "@/components/graph/HoverCard";
import { NebulaGraph } from "@/components/graph/NebulaGraph";
import { PhysicsPanel } from "@/components/graph/PhysicsPanel";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { COLOR_BY_KEY, DEFAULT_PHYSICS, PHYSICS_KEY, clusterKey, clusterLabel, clustersOf, glowColor, readPhysics, scopeGraph, type ColorBy, type Mode, type Physics } from "@/graphView";
import { useLibrary } from "@/library";
import { cn } from "@/lib/cn";
import { loadState } from "@/lib/loadState";
import { MAX_PICK } from "@/promptBar";
import { go } from "@/router";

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
export function GraphHome({ subjectId, claimId }: { subjectId: string | null; claimId: string | null }) {
  const { sessions, subjects } = useLibrary();
  const [g, setG] = useState<GraphData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("free");
  const [tab, setTab] = useState<"map" | "chains">("map");
  const [colorBy, setColorBy] = useColorBy();
  const [physics, setPhysics] = usePhysics();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [q, setQ] = useState("");
  const [hovered, setHovered] = useState<Claim | null>(null);
  const [mouse, setMouse] = useState({ x: 0, y: 0 });
  // Tọa độ con trỏ luôn được nhớ (không vẽ lại), để thẻ nổi của lần rê đầu tiên hiện đúng chỗ thay vì ở tọa độ cũ.
  const pointer = useRef({ x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });

  const loadGraph = () => api.graph().then(setG).catch((e) => setError((e as Error).message));
  useEffect(() => { void loadGraph(); }, []);
  // Tên vault Obsidian (thư mục cuối của đường dẫn) để mở note gốc bằng obsidian://.
  const [vaultName, setVaultName] = useState<string | null>(null);
  useEffect(() => { api.settings().then((s) => setVaultName(s.vaultPath ? s.vaultPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? null : null)).catch(() => {}); }, []);
  // Thả file ở màn chính là đính tài liệu cho buổi học mới (thanh nhập); nhập ghi chú vào đồ thị qua nút "Nhập ghi chú".
  const [importing, setImporting] = useState(false);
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
  // Môn đã xóa mà mệnh đề còn giữ id (dữ liệu cũ) cũng tính là chưa xếp môn. Lọc theo môn mà vẫn giữ đủ tiền đề của mỗi bước:
  // tiền đề thuộc môn khác nằm trong `outside`, vẽ mờ và ghi "ngoài môn".
  const { claims, edges, outside } = useMemo(
    () => scopeGraph(g?.claims ?? [], g?.edges ?? [], (c) => !subject || (subject === "_none" ? !c.subjectId || !subjectById.has(c.subjectId) : c.subjectId === subject)),
    [g, subject, subjectById],
  );
  const steps = useMemo(() => inferencesOf(edges), [edges]);
  const matches = useMemo(() => {
    const w = fold(q).split(/\s+/).filter(Boolean);
    return w.length ? new Set(claims.filter((c) => w.every((x) => fold(c.text).includes(x))).map((c) => c.id)) : null;
  }, [q, claims]);
  const selected = claimId ? g?.claims.find((c) => c.id === claimId) ?? null : null;

  const pick = (id: string | null) => go(id ? `/graph?c=${id}` : "/graph");
  // Chung một giới hạn với danh sách chuỗi: đủ MAX_PICK thì từ chối chọn thêm (báo ở góc), không cắt lúc gửi.
  const [pickFull, setPickFull] = useState(false);
  const togglePicked = (id: string) => {
    const r = pickRow(picked, [id]);
    setPickFull(r.refused);
    if (!r.refused) setPicked(r.next);
  };

  return (
    <div className="relative h-full overflow-hidden">
      <div ref={box} className="absolute inset-0"
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top }; if (hovered) setMouse(pointer.current); }}>
        {loadState(g, error) === "error" ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className="text-[15px] font-medium text-bright">Không tải được đồ thị</p>
            <Button variant="ghost" onClick={() => { setError(null); void loadGraph(); }}>Thử lại</Button>
          </div>
        ) : !g ? (
          <div className="flex h-full items-center justify-center text-[13px] text-muted"><Loader2 className="mr-2 size-4 animate-spin" />Đang tải đồ thị…</div>
        ) : claims.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <Network className="size-8 text-faint" />
            <p className="text-[15px] font-medium text-bright">{g.claims.length ? "Không có mệnh đề nào trong môn này" : "Đồ thị đang trống"}</p>
            <p className="max-w-[52ch] text-[13px] text-muted">Học xong một buổi, AI rút ra các mệnh đề và chuỗi suy luận rồi nối chúng với những gì bạn đã học trước đó. Viết điều bạn muốn học ở thanh bên dưới để bắt đầu.</p>
          </div>
        ) : tab === "chains" ? (
          <div className="absolute inset-0 pt-12 pb-44">
            <ChainList claims={claims} matches={matches} edges={edges} outside={outside} sessionTitles={sessionTitles} picked={picked} setPicked={setPicked} onOpen={(id) => { setTab("map"); pick(id); }} />
          </div>
        ) : (
          <NebulaGraph claims={claims} edges={edges} outside={outside} mode={mode} colorBy={colorBy} physics={physics} matches={matches} selectedId={selected?.id ?? null}
            picked={picked} subjects={subjectById} labelOf={labelOf} onPick={pick} onTogglePick={togglePicked} onHover={(c) => { setMouse(pointer.current); setHovered(c); }} width={size.w} height={size.h} />
        )}
      </div>

      {/* Thanh công cụ và khung "note bị xóa" cùng một cột phủ trên đồ thị: khung nằm dưới thanh công cụ, không chồng lên nó,
          và nhận được cú bấm (để trong luồng thường thì lớp đồ thị absolute che mất). */}
      <div className="absolute top-3 right-3 left-3 z-10 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <ErrorNote message={error} />
          <div className="relative w-52">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-faint" />
            <Input aria-label="Tìm mệnh đề" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm nút…" className="h-7 bg-surface/80 pl-7 font-mono text-[11px] backdrop-blur" />
          </div>
          <Tabs value={tab} onValueChange={(v) => setTab(v as "map" | "chains")}>
            <TabsList aria-label="Chế độ xem" className="group-data-[orientation=horizontal]/tabs:h-7 border border-line bg-surface/80 p-0.5 backdrop-blur">
              <TabsTrigger value="map" className="h-full px-2 font-mono text-[11px]"><Network />Bản đồ</TabsTrigger>
              <TabsTrigger value="chains" className="h-full px-2 font-mono text-[11px]"><ListTree />Chuỗi</TabsTrigger>
            </TabsList>
          </Tabs>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={cn(TOOL, subject && "border-line-strong text-bright")}>
                <Filter />Bộ lọc
                {subject && <span className="max-w-24 truncate">{subject === "_none" ? "Chưa xếp môn" : subjectNames.get(subject)}</span>}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 border-line-strong bg-surface">
              <DropdownMenuLabel>Lọc theo môn</DropdownMenuLabel>
              <DropdownMenuRadioGroup aria-label="Lọc theo môn" value={subject} onValueChange={setSubject}>
                <DropdownMenuRadioItem value="">Mọi môn</DropdownMenuRadioItem>
                {subjects.map((s) => <DropdownMenuRadioItem key={s.id} value={s.id} className="break-all">{s.name}</DropdownMenuRadioItem>)}
                <DropdownMenuRadioItem value="_none">Chưa xếp môn</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Popover open={more} onOpenChange={setMore}>
            <PopoverTrigger asChild><button type="button" aria-label="Tùy chọn đồ thị" className={TOOL}><Ellipsis /></button></PopoverTrigger>
            <PopoverContent align="end" aria-label="Tùy chọn đồ thị" className="max-h-(--radix-popover-content-available-height) overflow-y-auto border-line-strong bg-surface p-2">
              <div className="flex flex-col [&>button]:justify-start">
                <Button variant="ghost" onClick={() => { setMore(false); setImporting(true); }}><NotebookPen />Nhập ghi chú</Button>
                <Button variant="ghost" onClick={() => { setMore(false); setOwnOpen(true); }} title="Luyện một bài bạn tự đưa (dán đề hoặc chọn file)"><FileQuestion />Bài của tôi</Button>
                <Button variant="ghost" title={subject && subject !== "_none" ? "Luyện bài trộn các mệnh đề yếu của môn đang lọc" : "Luyện bài trộn các mệnh đề yếu từ nhiều môn"}
                  onClick={async () => {
                    setMore(false);
                    try { go(`/s/${(await api.practice({ interleave: true, ...(subject && subject !== "_none" ? { subjectId: subject } : {}) })).id}`); }
                    catch (e) { setError((e as Error).message); }
                  }}><Shuffle />Xen kẽ</Button>
              </div>
              {tab === "map" && (
                <div className="mt-2 flex flex-col gap-2 border-t border-line px-2 pt-3 pb-1 text-xs text-muted">
                  <div className="flex items-center justify-between">Sắp xếp
                    <Seg label="Cách sắp xếp" value={mode} onChange={setMode} options={[["free", "Tự do"], ["depth", "Độ sâu"]]} />
                  </div>
                  <div className="flex items-center justify-between">Tô màu cụm
                    <Seg label="Tô màu theo" value={colorBy} onChange={setColorBy} options={[["session", "Buổi học"], ["subject", "Môn"]]} />
                  </div>
                  <details>
                    <summary className="cursor-pointer py-1 hover:text-text"><SlidersHorizontal className="mr-1 inline size-3.5" />Lực và hiển thị</summary>
                    <PhysicsPanel p={physics} set={setPhysics} />
                  </details>
                </div>
              )}
            </PopoverContent>
          </Popover>
        </div>
        {/* Khung chi tiết (360px, cùng z-10, nằm sau trong DOM) đè lên phần bên phải: chừa chỗ cho nó khi đang mở. */}
        <div style={{ marginRight: selected && g ? 372 : 0 }}>
          <PendingDeletes onChanged={() => { void loadGraph(); }} />
        </div>
      </div>

      <ImportNotes open={importing} subjects={subjects} onClose={() => setImporting(false)} onDone={() => { void loadGraph(); }} />
      <OwnProblemDialog open={ownOpen} onClose={() => setOwnOpen(false)} claimIds={[...picked].slice(0, MAX_PICK)} />

      {tab === "map" && hovered && <HoverCard claim={hovered} x={mouse.x} y={mouse.y} places={clustersOf(hovered).map(labelOf)} boxW={size.w} boxH={size.h} />}

      {tab === "map" && g && claims.length > 0 && (
        <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 font-mono text-[10.5px] text-faint">
          <span className="text-muted">{claims.length - outside.size} mệnh đề · {steps.length} bước</span>
          <span>A ∧ B ⟹ C</span>
          {pickFull && picked.size >= MAX_PICK ? <span role="status" className="text-star">Đã chọn đủ {MAX_PICK} mệnh đề: bỏ bớt trước khi chọn thêm</span> : <span>Ctrl+bấm để chọn nhiều</span>}
        </div>
      )}

      {/* Khung chi tiết rộng 360px + lề: thanh nhập căn giữa phần còn lại để không che các link nguồn ở cuối khung. */}
      <PromptBar picked={[...picked]} onClearPicked={() => setPicked(new Set())} initialSubject={subjectId} rightInset={selected && g ? 384 : 0} />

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
