import { Activity as ActivityIcon, BookOpen, CalendarClock, FileText, Layers, Loader2, Paperclip, Plus, RotateCcw, Sparkles, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ReviewItem } from "../../../shared/review";
import type { GoalType } from "../../../shared/schemas";
import type { SessionSummary } from "../../../server/store/sessions";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Input, Label, Textarea } from "../components/ui/field";
import { GOAL_TYPE, PHASE, dueLabel, relTime } from "../labels";
import { cn } from "../lib/cn";
import { go } from "../router";

const ACCEPT = ".txt,.md,.markdown,.pdf,.docx";
const MAX_MB = 20;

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

function NewSessionForm() {
  const [goal, setGoal] = useState("");
  const [context, setContext] = useState("");
  const [goalType, setGoalType] = useState<GoalType>("deep");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const picked = [...list];
    const big = picked.find((f) => f.size > MAX_MB * 1024 * 1024);
    if (big) return setError(`File ${big.name} lớn hơn ${MAX_MB} MB.`);
    setError(null);
    setFiles((old) => [...old, ...picked].slice(0, 10));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!goal.trim()) return setError("Hãy nhập điều bạn muốn học.");
    setBusy(true);
    setError(null);
    try {
      go(`/s/${(await api.createSession({ goal, context, goalType, files })).id}`);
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
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit(e);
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
      <div className="grid grid-cols-[1fr_auto] items-end gap-3">
        <div>
          <Label htmlFor="ctx">Bối cảnh <span className="font-normal text-muted">(không bắt buộc)</span></Label>
          <Input id="ctx" value={context} onChange={(e) => setContext(e.target.value)} maxLength={4000} placeholder="Bạn đã biết gì, học để làm gì" />
        </div>
        <Button variant="secondary" onClick={() => fileInput.current?.click()} className="h-9">
          <Paperclip />
          Tài liệu
        </Button>
        <input ref={fileInput} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
      </div>
      {goalType === "check" && files.length === 0 && (
        <p className="-mt-2 text-sm text-muted">Tải tài liệu bạn đang học dở lên, app sẽ hỏi để biết bạn đang ở đâu.</p>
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
        <Button type="submit" variant="primary" size="lg" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />}
          {busy ? (files.length ? "Đang đọc tài liệu…" : "Đang tạo…") : "Bắt đầu học"}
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
function Sky({ sessions }: { sessions: SessionSummary[] }) {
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
              <circle cx={x} cy={y} r={2.2 + p * 3.5} className={s.phase === "done" ? "fill-star" : "fill-text"} />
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

function SkyPanel({ sessions }: { sessions: SessionSummary[] }) {
  const learn = sessions.filter((s) => s.kind === "learn");
  const days = new Set(sessions.flatMap((s) => s.activity.map((a) => dayKey(new Date(a)))));
  const nodes = learn.reduce((n, s) => n + s.nodes, 0);
  const done = learn.reduce((n, s) => n + s.done, 0);
  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader icon={<Sparkles />} meta={<><span className="tabular text-text">{learn.length}</span> buổi học</>}><CardTitle>Bầu trời kiến thức</CardTitle></CardHeader>
      <div className="relative min-h-[200px] flex-1 bg-[#060709]">
        <Sky sessions={sessions} />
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
  const count = new Map<string, number>();
  for (const s of sessions) for (const a of s.activity) { const k = dayKey(new Date(a)); count.set(k, (count.get(k) ?? 0) + 1); }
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
      <CardHeader icon={<ActivityIcon />} meta={<><span className="tabular text-text">{active}</span> ngày có học</>}><CardTitle>Nhịp học 8 tháng qua</CardTitle></CardHeader>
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
  const due = items.filter((i) => Date.parse(i.dueAt) <= Date.now() + 86_400_000);
  return (
    <Card>
      <CardHeader icon={<CalendarClock />} meta={due.length ? <><span className="tabular text-text">{due.length}</span> buổi</> : undefined}><CardTitle>Đến hạn ôn tập</CardTitle></CardHeader>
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
                  <p className={cn("mt-0.5 text-xs", i.overdue ? "text-bad" : "text-muted")}>{dueLabel(i.dueAt)} · lần ôn thứ {i.step + 1}</p>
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

type Filter = "all" | "active" | "done";
const FILTERS: { id: Filter; label: string }[] = [{ id: "all", label: "Tất cả" }, { id: "active", label: "Đang học" }, { id: "done", label: "Hoàn thành" }];

function SessionList({ sessions }: { sessions: SessionSummary[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const shown = sessions.filter((s) => filter === "all" || (filter === "done") === (s.phase === "done"));
  return (
    <Card>
      <CardHeader
        icon={<Layers />}
        meta={
          <div role="tablist" aria-label="Lọc buổi học" className="flex gap-0.5 rounded-md border border-line-strong p-0.5">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}
                className={cn("h-6 cursor-pointer rounded px-2.5 text-xs transition-colors", filter === f.id ? "bg-raised text-bright" : "text-muted hover:text-text")}>
                {f.label}
              </button>
            ))}
          </div>
        }
      >
        <CardTitle>Các buổi học</CardTitle>
      </CardHeader>
      {shown.length === 0 ? (
        <p className="px-5 py-8 text-center text-[13px] text-muted">{sessions.length ? "Không có buổi nào trong mục này." : "Chưa có buổi học nào. Viết điều bạn muốn học ở khung phía trên để bắt đầu."}</p>
      ) : (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-xs text-faint">
              <th className="py-2.5 pl-5 font-normal">Chủ đề</th>
              <th className="w-[150px] font-normal">Kiểu</th>
              <th className="w-[200px] font-normal">Tiến độ</th>
              <th className="w-[140px] font-normal">Trạng thái</th>
              <th className="w-[130px] pr-5 text-right font-normal">Cập nhật</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((s) => {
              const Icon = s.kind === "profile" ? UserRound : s.reviewOf ? RotateCcw : BookOpen;
              const pct = s.nodes ? Math.round((s.done / s.nodes) * 100) : s.phase === "done" ? 100 : 0;
              return (
                <tr key={s.id} onClick={() => go(`/s/${s.id}`)} className="group cursor-pointer transition-colors hover:bg-raised/50">
                  <td className="max-w-0 py-3 pl-5">
                    <a href={`#/s/${s.id}`} className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
                      <Icon className="size-4 shrink-0 text-faint group-hover:text-muted" />
                      <span className="truncate text-text group-hover:text-bright">{s.title}</span>
                    </a>
                  </td>
                  <td className="text-muted">{s.kind === "profile" ? "Hồ sơ" : s.reviewOf ? "Ôn tập" : GOAL_TYPE[s.goalType].label}</td>
                  <td>
                    {s.kind === "profile" ? <span className="text-faint">—</span> : (
                      <div className="flex items-center gap-2.5 pr-6">
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-raised">
                          <div className={cn("h-full rounded-full", s.phase === "done" ? "bg-good/80" : "bg-star/80")} style={{ width: `${pct}%` }} />
                        </div>
                        <span className="tabular w-10 text-right text-xs text-muted">{s.nodes ? `${s.done}/${s.nodes}` : `${pct}%`}</span>
                      </div>
                    )}
                  </td>
                  <td><Badge tone={s.phase === "done" ? "good" : s.kind === "profile" ? "nebula" : "star"}>{PHASE[s.phase]}</Badge></td>
                  <td className="pr-5 text-right text-xs text-muted">{relTime(s.updatedAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function Home() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [hasProfile, setHasProfile] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(() => localStorage.getItem("lh.skipProfile") === "1");

  useEffect(() => {
    Promise.all([api.sessions(), api.reviews(), api.profile()])
      .then(([s, r, p]) => {
        setSessions(s);
        setReviews(r);
        setHasProfile(p.profile !== null || s.some((x) => x.kind === "profile" && x.phase !== "done"));
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  const today = new Date().toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-5 px-10 pt-9 pb-14">
      <header className="animate-rise flex items-end justify-between gap-6">
        <div>
          <p className="text-[13px] text-muted">{greeting()}</p>
          <h1 className="mt-1 text-[28px] leading-tight font-semibold tracking-[-0.02em]">Hôm nay bạn muốn hiểu điều gì?</h1>
        </div>
        <p className="pb-1 text-[13px] text-faint first-letter:uppercase">{today}</p>
      </header>
      <ErrorNote message={error} />
      {!hasProfile && !skipped && (
        <ProfileBanner onSkip={() => { localStorage.setItem("lh.skipProfile", "1"); setSkipped(true); }} />
      )}
      <div className="animate-rise grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-stretch gap-5 [animation-delay:60ms]">
        <Card>
          <CardHeader icon={<Plus />} meta="AI đo, lập lộ trình, rồi dạy từng bước"><CardTitle>Buổi học mới</CardTitle></CardHeader>
          <CardContent><NewSessionForm /></CardContent>
        </Card>
        <SkyPanel sessions={sessions} />
      </div>
      <div className="animate-rise grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-start gap-5 [animation-delay:120ms]">
        <Activity sessions={sessions} />
        <Reviews items={reviews} onError={setError} />
      </div>
      <div className="animate-rise [animation-delay:180ms]"><SessionList sessions={sessions} /></div>
    </div>
  );
}
