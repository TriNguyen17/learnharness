import { Activity as ActivityIcon, AlertCircle, BookOpen, CalendarClock, Check, Film, FlaskConical, FileText, Layers, Loader2, Paperclip, Plus, RotateCcw, Sparkles, UserRound, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { ReviewItem } from "../../../shared/review";
import type { GoalType } from "../../../shared/schemas";
import type { SessionSummary } from "../../../shared/summary";
import type { Subject } from "../../../server/store/subjects";
import { suggestSubject } from "../../../shared/subjects";
import { MAX_FILE_MB, MAX_MATERIALS_PER_SESSION, isMediaFile } from "../../../shared/filetypes";
import { useDropTarget, usePending } from "../drop";
import { transcribeMedia } from "../media";
import { SessionTable } from "../components/SessionTable";
import { SubjectPicker } from "../components/SubjectPicker";
import { libraryChanged, useLibrary } from "../library";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Input, Label, Textarea } from "../components/ui/field";
import { GOAL_TYPE, PHASE, dueLabel, relTime } from "../labels";
import { cn } from "../lib/cn";
import { go } from "../router";


function ProfileBanner({ onSkip }: { onSkip: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-5 rounded-xl border border-nebula/25 bg-[linear-gradient(90deg,var(--color-nebula-dim),transparent_70%)] px-5 py-4">
      <UserRound className="size-5 shrink-0 text-nebula" />
      <div className="flex-1">
        <p className="font-medium text-bright">Chưa có hồ sơ học. Dành khoảng 10 phút để AI hiểu cách bạn học</p>
        <p className="mt-0.5 text-[13px] text-muted">AI hỏi vài câu về mục tiêu, nhịp độ và thói quen của bạn để dạy hợp với bạn hơn.</p>
        <ErrorNote message={error} />
      </div>
      <Button variant="ghost" onClick={onSkip}>Bỏ qua</Button>
      <Button
        variant="primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            go(`/s/${(await api.startInterview()).id}`);
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        {busy && <Loader2 className="animate-spin" />}
        Bắt đầu
      </Button>
    </div>
  );
}

/** Một file âm thanh/video trong form buổi học mới: đang chép lời, đã xong (có id job) hoặc lỗi. */
type MediaEntry = { key: string; file: File; label: string; jobId: string | null; error: string | null; ac: AbortController };

function NewSessionForm({ subjects, sessions, initialSubject, onSubjectCreated }: {
  subjects: Subject[];
  sessions: SessionSummary[];
  initialSubject: string | null;
  onSubjectCreated: () => void;
}) {
  const [subjectId, setSubjectId] = useState<string | null>(initialSubject);
  useEffect(() => setSubjectId(initialSubject), [initialSubject]);
  const [goal, setGoal] = useState("");
  const [context, setContext] = useState("");
  const [goalType, setGoalType] = useState<GoalType>("deep");
  const [files, setFiles] = useState<File[]>([]);
  // Âm thanh/video: chép lời ngay khi được thêm (vài phút), buổi học chỉ tạo được khi đã xong.
  const [media, setMedia] = useState<MediaEntry[]>([]);
  const mediaRef = useRef(media);
  mediaRef.current = media;
  // Rời trang khi còn đang chép lời thì hủy, cho máy rảnh.
  useEffect(() => () => mediaRef.current.forEach((m) => m.ac.abort()), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const suggestion = useMemo(() => (goal.trim().length > 3 ? suggestSubject(goal, subjects, sessions) : null), [goal, subjects, sessions]);

  const patchMedia = (key: string, patch: Partial<MediaEntry>) => setMedia((xs) => xs.map((m) => (m.key === key ? { ...m, ...patch } : m)));
  const startMedia = (file: File) => {
    const entry: MediaEntry = { key: `${Date.now()}-${Math.random()}`, file, label: "Đang gửi file…", jobId: null, error: null, ac: new AbortController() };
    transcribeMedia(file, (label) => patchMedia(entry.key, { label }), entry.ac.signal).then(
      (jobId) => patchMedia(entry.key, { jobId, label: "Đã chép lời xong" }),
      (e: Error) => { if (!entry.ac.signal.aborted) patchMedia(entry.key, { error: e.message }); },
    );
    return entry;
  };
  const addFiles = (list: FileList | File[] | null) => {
    if (!list) return;
    const picked = [...list];
    const big = picked.find((f) => !isMediaFile(f.name, f.type) && f.size > MAX_FILE_MB * 1024 * 1024);
    if (big) return setError(`File ${big.name} lớn hơn ${MAX_FILE_MB} MB.`);
    // Hàm cập nhật của setFiles phải thuần (React có thể gọi nó lúc render, hai lần trong StrictMode), nên thông báo
    // và việc bắt đầu chép lời tính từ danh sách đang có, bên ngoài hàm đó.
    const room = Math.max(0, MAX_MATERIALS_PER_SESSION - files.length - media.length);
    setError(picked.length > room ? `Mỗi buổi nhận tối đa ${MAX_MATERIALS_PER_SESSION} tài liệu.` : null);
    const taken = picked.slice(0, room);
    const docs = taken.filter((f) => !isMediaFile(f.name, f.type));
    const fresh = taken.filter((f) => isMediaFile(f.name, f.type)).map(startMedia);
    if (docs.length) setFiles((old) => [...old, ...docs]);
    if (fresh.length) setMedia((old) => [...old, ...fresh]);
  };
  const removeMedia = (key: string) => {
    media.find((m) => m.key === key)?.ac.abort();
    setMedia(media.filter((m) => m.key !== key));
  };
  const mediaPending = media.some((m) => !m.jobId && !m.error);
  useDropTarget({ label: "Thả để đính vào buổi học mới", onFiles: addFiles, limit: Math.max(0, MAX_MATERIALS_PER_SESSION - files.length - media.length) });
  usePending(addFiles);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!goal.trim()) return setError("Hãy nhập điều bạn muốn học.");
    if (mediaPending) return setError("Đang chép lời âm thanh/video, chờ xong rồi bấm lại.");
    const failed = media.find((m) => m.error);
    if (failed) return setError(`Chưa chép lời được ${failed.file.name}. Bỏ file đó rồi thử lại.`);
    setBusy(true);
    setError(null);
    try {
      go(`/s/${(await api.createSession({ goal, context, goalType, files, subjectId, mediaJobs: media.map((m) => m.jobId!) })).id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Textarea
        aria-label="Điều bạn muốn học"
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        maxLength={2000}
        rows={2}
        placeholder="Ví dụ: Hiểu đạo hàm đủ để đọc bài báo về học máy"
        id="goal"
        className="min-h-[84px] resize-none rounded-lg px-4 py-3 text-[16px] text-bright"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !busy) void submit(e);
        }}
      />
      <div role="radiogroup" aria-label="Kiểu mục tiêu" className="grid grid-cols-4 gap-px overflow-hidden rounded-lg border border-line-strong bg-line-strong">
        {(Object.keys(GOAL_TYPE) as GoalType[]).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={goalType === t}
            onClick={() => setGoalType(t)}
            className={cn(
              "relative cursor-pointer px-3.5 py-2.5 text-left transition-colors",
              goalType === t ? "bg-raised after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-star" : "bg-surface hover:bg-raised/60",
            )}
          >
            <span className={cn("block text-[13px] font-medium", goalType === t ? "text-bright" : "text-text")}>{GOAL_TYPE[t].label}</span>
            <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">{GOAL_TYPE[t].hint}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)_auto] items-start gap-3">
        <div>
          <Label htmlFor="subject">Môn học</Label>
          <SubjectPicker subjects={subjects} value={subjectId} onChange={setSubjectId} suggestion={suggestion} onCreated={onSubjectCreated} />
        </div>
        <div>
          <Label htmlFor="ctx">Bối cảnh <span className="font-normal text-muted">(không bắt buộc)</span></Label>
          <Input id="ctx" value={context} onChange={(e) => setContext(e.target.value)} maxLength={4000} placeholder="Bạn đã biết gì, học để làm gì" />
        </div>
        <Button variant="secondary" onClick={() => fileInput.current?.click()} className="mt-[26px] h-9">
          <Paperclip />
          Tài liệu
        </Button>
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
      </div>
      {goalType === "check" && files.length === 0 && (
        <p className="-mt-2 text-sm text-muted">Tải tài liệu bạn đang học dở lên, app sẽ hỏi để biết bạn đang ở đâu.</p>
      )}
      {media.length > 0 && (
        <ul className="-mt-1 flex flex-col gap-1.5" aria-live="polite">
          {media.map((m) => (
            <li key={m.key} className={cn("flex items-center gap-2 rounded-md border bg-raised py-1 pr-1.5 pl-2.5 text-[13px]", m.error ? "border-bad/40" : "border-line-strong")}>
              {m.error ? <AlertCircle className="size-3.5 shrink-0 text-bad" /> : m.jobId ? <Check className="size-3.5 shrink-0 text-good" /> : <Loader2 className="size-3.5 shrink-0 animate-spin text-star" />}
              <Film className="size-3.5 shrink-0 text-muted" />
              <span className="min-w-0 truncate">{m.file.name}</span>
              <span className={cn("min-w-0 flex-1 truncate text-xs", m.error ? "text-bad" : "text-muted")}>{m.error ?? m.label}</span>
              <button type="button" aria-label={`Bỏ ${m.file.name}`} onClick={() => removeMedia(m.key)} className="rounded-full p-0.5 text-muted hover:text-text cursor-pointer">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="-mt-1 flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-md border border-line-strong bg-raised py-1 pr-1.5 pl-2.5 text-[13px]">
              <FileText className="size-3.5 text-muted" />
              {f.name}
              <button type="button" aria-label={`Bỏ ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))} className="rounded-full p-0.5 text-muted hover:text-text cursor-pointer">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorNote message={error} />
      <div className="flex items-center gap-4 border-t border-line pt-4">
        <Button type="submit" variant="primary" size="lg" disabled={busy || mediaPending}>
          {(busy || mediaPending) && <Loader2 className="animate-spin" />}
          {mediaPending ? "Chờ chép lời xong…" : busy ? (files.length ? "Đang đọc tài liệu…" : "Đang tạo…") : "Bắt đầu học"}
        </Button>
        <span className="text-xs text-faint"><kbd className="tabular rounded border border-line-strong px-1.5 py-0.5 text-[11px] text-muted">Ctrl</kbd> + <kbd className="tabular rounded border border-line-strong px-1.5 py-0.5 text-[11px] text-muted">Enter</kbd></span>
      </div>
    </form>
  );
}


const DAY = 86_400_000;
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

function greeting(h = new Date().getHours()) {
  return h < 11 ? "Chào buổi sáng" : h < 14 ? "Chào buổi trưa" : h < 18 ? "Chào buổi chiều" : "Chào buổi tối";
}

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) / 4294967295;
}

/** Mỗi buổi học là một ngôi sao, nối theo thứ tự thời gian; sao càng lớn khi học càng nhiều bước. */
function Sky({ sessions, subjects }: { sessions: SessionSummary[]; subjects: Subject[] }) {
  const colorOf = new Map(subjects.map((s) => [s.id, s.color]));
  const W = 520, H = 230;
  const learn = sessions.filter((s) => s.kind === "learn" && !s.reviewOf).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-14);
  const bg = Array.from({ length: 70 }, (_, i) => ({ x: hash(`x${i}`) * W, y: hash(`y${i}`) * H, r: 0.3 + hash(`r${i}`) * 0.8, o: 0.15 + hash(`o${i}`) * 0.35 }));
  const pts = learn.map((s, i) => ({
    s,
    x: 40 + ((W - 80) * (i + 0.5)) / Math.max(learn.length, 1),
    y: 40 + hash(s.id) * (H - 90),
    p: s.nodes ? s.done / s.nodes : s.phase === "done" ? 1 : 0.15,
  }));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" className="absolute inset-0 block size-full" role="img" aria-label="Các buổi học dưới dạng chòm sao">
      <defs>
        <radialGradient id="sky-glow"><stop offset="0" stopColor="#d2a85b" stopOpacity=".35" /><stop offset="1" stopColor="#d2a85b" stopOpacity="0" /></radialGradient>
        <radialGradient id="sky-haze" cx=".7" cy="0" r=".9"><stop offset="0" stopColor="#8b9be8" stopOpacity=".09" /><stop offset="1" stopColor="#8b9be8" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width={W} height={H} fill="url(#sky-haze)" />
      {/* Lưới tọa độ mờ như bản đồ sao. */}
      <g className="stroke-line" strokeWidth={0.6}>
        {Array.from({ length: 12 }, (_, i) => <line key={`v${i}`} x1={i * 52} y1={0} x2={i * 52} y2={H} />)}
        {Array.from({ length: 6 }, (_, i) => <line key={`h${i}`} x1={0} y1={i * 46} x2={W} y2={i * 46} />)}
      </g>
      {bg.map((b, i) => <circle key={i} cx={b.x} cy={b.y} r={b.r} className="fill-text" opacity={b.o} />)}
      {pts.length === 0 ? (
        <g className="stroke-faint" strokeDasharray="3 5" fill="none">
          <path d="M90 160 L170 90 L250 130 L330 70 L420 110" />
          {[[90, 160], [170, 90], [250, 130], [330, 70], [420, 110]].map(([x, y]) => <circle key={x} cx={x} cy={y} r={3} className="fill-void" strokeDasharray="0" />)}
        </g>
      ) : (
        <>
          <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" className="stroke-star/35" strokeWidth={1} />
          {pts.map(({ s, x, y, p }, i) => (
            <a key={s.id} href={`#/s/${s.id}`}>
              <title>{`${s.title}\n${s.nodes ? `${s.done}/${s.nodes} bước` : PHASE[s.phase]}`}</title>
              {i === pts.length - 1 && <circle cx={x} cy={y} r={16} fill="url(#sky-glow)" />}
              <circle cx={x} cy={y} r={2.2 + p * 3.5} style={{ fill: (s.subjectId && colorOf.get(s.subjectId)) || (s.phase === "done" ? "#d2a85b" : "#bfc4cd") }} />
              {s.phase !== "done" && s.nodes > 0 && <circle cx={x} cy={y} r={2.2 + p * 3.5 + 3} fill="none" className="stroke-star/50" strokeDasharray="2 2" />}
              <text x={x} y={y + 20} textAnchor="middle" fontSize="10" className="fill-muted">{s.title.length > 16 ? `${s.title.slice(0, 15)}…` : s.title}</text>
            </a>
          ))}
        </>
      )}
    </svg>
  );
}

function streakOf(days: Set<string>) {
  let n = 0;
  const d = new Date();
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

function Metric({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="px-5 py-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="tabular mt-1.5 text-[22px] font-medium text-bright">{value}{sub && <span className="ml-1 text-[13px] text-faint">{sub}</span>}</p>
    </div>
  );
}

function SkyPanel({ sessions, subjects }: { sessions: SessionSummary[]; subjects: Subject[] }) {
  const learn = sessions.filter((s) => s.kind === "learn");
  const days = new Set(sessions.flatMap((s) => s.activity.map((a) => dayKey(new Date(a)))));
  const nodes = learn.reduce((n, s) => n + s.nodes, 0);
  const done = learn.reduce((n, s) => n + s.done, 0);
  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader icon={<Sparkles />} meta={<><span className="tabular text-text">{learn.length}</span> buổi học</>}><CardTitle>Bầu trời kiến thức</CardTitle></CardHeader>
      <div className="relative min-h-[200px] flex-1 bg-[#060709]">
        <Sky sessions={sessions} subjects={subjects} />
        {learn.length === 0 && <p className="absolute inset-x-0 bottom-4 text-center text-[13px] text-muted">Mỗi buổi học sẽ thành một ngôi sao ở đây.</p>}
      </div>
      <div className="grid grid-cols-3 divide-x divide-line border-t border-line">
        <Metric label="Bước đã học" value={done} sub={nodes ? `/ ${nodes}` : undefined} />
        <Metric label="Chuỗi ngày học" value={streakOf(days)} sub="ngày" />
        <Metric label="Câu đã trả lời" value={sessions.reduce((n, s) => n + s.activity.length, 0)} />
      </div>
    </Card>
  );
}

const WEEKS = 34;

function Activity({ sessions }: { sessions: SessionSummary[] }) {
  const [focusLog, setFocusLog] = useState<{ at: string; minutes: number }[]>([]);
  useEffect(() => { api.focus().then(setFocusLog).catch(() => {}); }, []);
  const count = new Map<string, number>();
  for (const s of sessions) for (const a of s.activity) { const k = dayKey(new Date(a)); count.set(k, (count.get(k) ?? 0) + 1); }
  // Mỗi 5 phút tập trung tính như một lần trả lời.
  for (const f of focusLog) { const k = dayKey(new Date(f.at)); count.set(k, (count.get(k) ?? 0) + Math.ceil(f.minutes / 5)); }
  const week = focusLog.filter((f) => Date.now() - Date.parse(f.at) < 7 * DAY).reduce((n, f) => n + f.minutes, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const offset = (today.getDay() + 6) % 7; // thứ Hai là hàng đầu
  const start = new Date(today.getTime() - (WEEKS * 7 - 7 + offset) * DAY);
  const max = Math.max(1, ...count.values());
  const level = (n: number) => (n === 0 ? 0 : Math.ceil((n / max) * 4));
  const fills = ["bg-raised", "bg-star/25", "bg-star/45", "bg-star/70", "bg-star"];
  const active = [...count.keys()].length;
  return (
    <Card>
      <CardHeader icon={<ActivityIcon />} meta={<><span className="tabular text-text">{active}</span> ngày có học{week > 0 && <>, <span className="tabular text-text">{week}</span> phút tập trung 7 ngày qua</>}</>}><CardTitle>Nhịp học 8 tháng qua</CardTitle></CardHeader>
      <CardContent>
        <div className="flex gap-2">
          <div className="grid grid-rows-[repeat(7,12px)] gap-[3px] text-[10px] leading-[12px] text-faint">
            {["T2", "", "T4", "", "T6", "", "CN"].map((d, i) => <span key={i}>{d}</span>)}
          </div>
          <div className="grid grid-flow-col grid-rows-[repeat(7,12px)] auto-cols-[12px] gap-[3px]">
            {Array.from({ length: WEEKS * 7 }, (_, i) => {
              const d = new Date(start.getTime() + i * DAY);
              if (d > today) return <span key={i} />;
              const n = count.get(dayKey(d)) ?? 0;
              return <span key={i} title={`${d.toLocaleDateString("vi-VN")}: ${n} câu trả lời`} className={cn("rounded-[2px]", fills[level(n)])} />;
            })}
          </div>
        </div>
        <div className="mt-3 flex items-center justify-end gap-1.5 text-[11px] text-faint">
          Ít {fills.map((f) => <span key={f} className={cn("size-2.5 rounded-[2px]", f)} />)} Nhiều
        </div>
      </CardContent>
    </Card>
  );
}

function Reviews({ items, onError }: { items: ReviewItem[]; onError: (m: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [cardsDue, setCardsDue] = useState(0);
  useEffect(() => { api.cards().then((cs) => setCardsDue(cs.filter((c) => Date.parse(c.srs.due) <= Date.now()).length)).catch(() => {}); }, []);
  const due = items.filter((i) => Date.parse(i.dueAt) <= Date.now() + 86_400_000);
  return (
    <Card>
      <CardHeader icon={<CalendarClock />} meta={due.length ? <><span className="tabular text-text">{due.length}</span> buổi</> : undefined}><CardTitle>Đến hạn ôn tập</CardTitle></CardHeader>
      {cardsDue > 0 && (
        <a href="#/review" className="flex items-center gap-3 border-b border-line px-5 py-3 text-[13.5px] transition-colors hover:bg-raised/50">
          <span className="tabular rounded bg-star-dim px-1.5 text-xs text-star">{cardsDue}</span>
          <span className="flex-1 text-text">thẻ ôn đến hạn</span>
          <span className="text-xs text-muted">Ôn thẻ</span>
        </a>
      )}
      <CardContent>
        {due.length === 0 ? (
          <p className="text-[13px] leading-relaxed text-muted">
            {items.length ? `Chưa có buổi nào đến hạn. Lần ôn gần nhất: ${dueLabel(items[0].dueAt)}.` : "Học xong một buổi thì app sẽ hẹn lịch ôn sau 1, 3, 7, 16 và 35 ngày."}
          </p>
        ) : (
          <ul className="-my-2 flex flex-col divide-y divide-line">
            {due.map((i) => (
              <li key={i.sessionId} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] text-bright">{i.title}</p>
                  <p className={cn("mt-0.5 text-xs", i.overdue ? "text-bad" : "text-muted")}>{dueLabel(i.dueAt)} · lần ôn thứ {i.reviewsDone + 1}</p>
                </div>
                <Button
                  size="sm"
                  variant={i.overdue ? "primary" : "secondary"}
                  disabled={busy !== null}
                  onClick={async () => {
                    if (i.activeReviewId) return go(`/s/${i.activeReviewId}`);
                    setBusy(i.sessionId);
                    try {
                      go(`/s/${(await api.review(i.sessionId)).id}`);
                    } catch (e) {
                      onError((e as Error).message);
                      setBusy(null);
                    }
                  }}
                >
                  {busy === i.sessionId ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                  {i.activeReviewId ? "Ôn tiếp" : "Ôn ngay"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function Home({ subjectId }: { subjectId: string | null }) {
  const lib = useLibrary();
  const { sessions, subjects, reviews } = lib;
  const [hasProfile, setHasProfile] = useState(true);
  const [adaptedAt, setAdaptedAt] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(() => localStorage.getItem("lh.skipProfile") === "1");

  useEffect(() => {
    api.profile()
      .then((p) => { setHasProfile(p.profile !== null); setAdaptedAt(p.profile ? p.profile.adaptedAt : undefined); })
      .catch((e) => setError((e as Error).message));
  }, []);
  const interviewing = sessions.some((x) => x.kind === "profile" && x.phase !== "done");

  const today = new Date().toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-4 px-10 pt-6 pb-6">
      <header className="animate-rise flex items-end justify-between gap-6">
        <div>
          <p className="text-[13px] text-muted">{greeting()}</p>
          <h1 className="mt-1 text-[28px] leading-tight font-semibold tracking-[-0.02em]">Hôm nay bạn muốn hiểu điều gì?</h1>
        </div>
        <p className="pb-1 text-[13px] text-faint first-letter:uppercase">{today}</p>
      </header>
      <ErrorNote message={error ?? lib.error} />
      {!hasProfile && !interviewing && !skipped && (
        <ProfileBanner onSkip={() => { localStorage.setItem("lh.skipProfile", "1"); setSkipped(true); }} />
      )}
      {adaptedAt !== undefined && sessions.filter((x) => x.kind === "learn" && x.phase === "done" && (!adaptedAt || x.updatedAt > adaptedAt)).length >= 3 && (
        <a href="#/profile" className="flex items-center gap-4 rounded-xl border border-nebula/25 bg-[linear-gradient(90deg,var(--color-nebula-dim),transparent_70%)] px-5 py-3.5 text-[13.5px] transition-colors hover:border-nebula/50">
          <FlaskConical className="size-5 shrink-0 text-nebula" />
          <span className="flex-1"><span className="text-bright">Bạn đã học thêm vài buổi.</span> <span className="text-muted">Xem AI đề xuất chỉnh cách dạy dựa trên hành vi học thật của bạn.</span></span>
          <span className="text-xs text-muted">Thử nghiệm cách học</span>
        </a>
      )}
      <div className="animate-rise grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-stretch gap-4 [animation-delay:60ms]">
        <Card>
          <CardHeader icon={<Plus />} meta="AI đo, lập lộ trình, rồi dạy từng bước"><CardTitle>Buổi học mới</CardTitle></CardHeader>
          <CardContent><NewSessionForm subjects={subjects} sessions={sessions} initialSubject={subjectId} onSubjectCreated={libraryChanged} /></CardContent>
        </Card>
        <SkyPanel sessions={sessions} subjects={subjects} />
      </div>
      <div className="animate-rise grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-start gap-4 [animation-delay:120ms]">
        <Activity sessions={sessions} />
        <Reviews items={reviews} onError={setError} />
      </div>
      <div className="animate-rise [animation-delay:180ms]">
        <SessionTable sessions={sessions} subjects={subjects} empty="Chưa có buổi học nào. Viết điều bạn muốn học ở khung phía trên để bắt đầu." />
      </div>
    </div>
  );
}
