import { Activity as ActivityIcon, CalendarClock, Dumbbell, FlaskConical, Layers3, Lightbulb, Loader2, RotateCcw, Sparkles, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { MAX_PRACTICE_FOCUS } from "../../../shared/practice";
import type { ReviewItem } from "../../../shared/review";
import type { TodayItem, TodayPlan } from "../../../shared/today";
import type { SessionSummary } from "../../../shared/summary";
import type { Subject } from "../../../server/store/subjects";
import { InlineMarkdown } from "../components/Markdown";
import { SessionTable } from "../components/SessionTable";
import { useLibrary } from "../library";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { PHASE, dueLabel } from "../labels";
import { cn } from "../lib/cn";
import { go } from "../router";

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

/**
 * count ngày liên tiếp theo lịch địa phương, bắt đầu từ `back` ngày trước `today` (nửa đêm). Tăng theo ngày lịch (setDate),
 * không cộng 24 giờ: ngày đổi giờ mùa hè dài 23 hay 25 giờ, cộng cố định sẽ bỏ sót hay lặp một ngày.
 */
export function calendarDays(today: Date, back: number, count: number): Date[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - back + i);
    return d;
  });
}

function Activity({ sessions }: { sessions: SessionSummary[] }) {
  const [focusLog, setFocusLog] = useState<{ at: string; minutes: number }[]>([]);
  useEffect(() => { api.focus().then(setFocusLog).catch(() => {}); }, []);
  // Số câu trả lời và số phút tập trung theo ngày, giữ riêng để hiện đúng; độ đậm của ô tính chung (5 phút ≈ một câu).
  const answers = new Map<string, number>();
  const minutes = new Map<string, number>();
  for (const s of sessions) for (const a of s.activity) { const k = dayKey(new Date(a)); answers.set(k, (answers.get(k) ?? 0) + 1); }
  for (const f of focusLog) { const k = dayKey(new Date(f.at)); minutes.set(k, (minutes.get(k) ?? 0) + f.minutes); }
  const score = (k: string) => (answers.get(k) ?? 0) + Math.ceil((minutes.get(k) ?? 0) / 5);
  const week = focusLog.filter((f) => Date.now() - Date.parse(f.at) < 7 * DAY).reduce((n, f) => n + f.minutes, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const offset = (today.getDay() + 6) % 7; // thứ Hai là hàng đầu
  const days = calendarDays(today, WEEKS * 7 - 7 + offset, WEEKS * 7);
  // Chỉ các ngày trong khoảng đang hiện (8 tháng), cho cả độ đậm lẫn số ngày có học.
  const shown = days.filter((d) => d <= today).map(dayKey);
  const max = Math.max(1, ...shown.map(score));
  const level = (n: number) => (n === 0 ? 0 : Math.ceil((n / max) * 4));
  const fills = ["bg-raised", "bg-star/25", "bg-star/45", "bg-star/70", "bg-star"];
  const active = shown.filter((k) => score(k) > 0).length;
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
              const d = days[i];
              if (d > today) return <span key={i} />;
              const k = dayKey(d);
              const a = answers.get(k) ?? 0, m = minutes.get(k) ?? 0;
              return <span key={i} title={`${d.toLocaleDateString("vi-VN")}: ${a} câu trả lời${m ? ` · ${m} phút tập trung` : ""}`} className={cn("rounded-[2px]", fills[level(score(k))])} />;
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

/** Một việc trong danh sách hôm nay: mô tả và nút mở đúng việc đó. */
function todayRow(x: TodayItem): { icon: React.ReactNode; what: React.ReactNode; action: string; open: () => Promise<string> } {
  switch (x.kind) {
    case "cards":
      return { icon: <Layers3 />, what: <>Nhớ lại <span className="tabular text-bright">{x.count}</span> thẻ đến hạn</>, action: "Ôn thẻ", open: async () => "/review" };
    case "session_review":
      return { icon: <RotateCcw />, what: <>Ôn lại buổi <span className="text-bright">{x.title}</span></>, action: x.activeReviewId ? "Ôn tiếp" : "Ôn ngay",
        open: async () => `/s/${x.activeReviewId ?? (await api.review(x.sessionId)).id}` };
    case "resolve":
      return { icon: <Dumbbell />, what: <>Tự giải lại {x.texts.length > 1 ? `${x.texts.length} ý` : "ý"} lần trước chưa tự giải được: {x.texts.map((t, i) => <span key={i} className="text-bright">{i ? "; " : ""}<InlineMarkdown>{t}</InlineMarkdown></span>)}</>, action: "Luyện",
        open: async () => `/s/${(await api.practice({ claimIds: x.claimIds, focus: "Bài cùng ý với lần trước nhưng bối cảnh khác, để tự giải được không cần gợi ý." })).id}` };
    case "explain":
      return { icon: <Lightbulb />, what: <>Giải thích lại chỗ từng hiểu sai ở <span className="text-bright"><InlineMarkdown>{x.text}</InlineMarkdown></span>: <span className="text-muted"><InlineMarkdown>{x.mistake}</InlineMarkdown></span></>, action: "Luyện",
        open: async () => `/s/${(await api.practice({ claimIds: [x.claimId], focus: `Trước hết hỏi người học giải thích lại bằng lời của họ, rồi một bài nhỏ nhắm đúng chỗ từng hiểu sai: ${x.mistake}`.slice(0, MAX_PRACTICE_FOCUS) })).id}` };
  }
}

/** Việc học hôm nay: thẻ đến hạn, buổi đến hạn ôn, ý còn yếu. Không có gì thì không hiện. */
function Today({ onError }: { onError: (m: string) => void }) {
  const [plan, setPlan] = useState<TodayPlan | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    // Quay lại cửa sổ thì tải lại: trong lúc để đó có thể đã tới hạn ôn thẻ hay ôn buổi.
    const load = () => { api.today().then(setPlan).catch(() => {}); };
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);
  if (!plan?.items.length) return null;
  return (
    <Card className="animate-rise">
      <CardHeader icon={<Sun />} meta={<>khoảng <span className="tabular text-text">{plan.minutes}</span> phút</>}><CardTitle>Hôm nay</CardTitle></CardHeader>
      <CardContent>
        <ul className="-my-2 flex flex-col divide-y divide-line">
          {plan.items.map((x, i) => {
            const r = todayRow(x);
            return (
              <li key={x.kind} className="flex items-center gap-3 py-2.5 text-[13.5px]">
                <span className="tabular w-12 shrink-0 font-mono text-xs text-muted">{x.minutes} phút</span>
                <span className="shrink-0 text-faint [&>svg]:size-4">{r.icon}</span>
                <p className="min-w-0 flex-1 leading-relaxed">{r.what}</p>
                <Button size="sm" variant={i === 0 ? "primary" : "secondary"} disabled={busy !== null} onClick={async () => {
                  setBusy(i);
                  try { go(await r.open()); } catch (e) { onError((e as Error).message); setBusy(null); }
                }}>{busy === i && <Loader2 className="animate-spin" />}{r.action}</Button>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

export function Overview() {
  const lib = useLibrary();
  const { sessions, subjects, reviews } = lib;
  const [adaptedAt, setAdaptedAt] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.profile().then((p) => setAdaptedAt(p.profile ? p.profile.adaptedAt : undefined)).catch((e) => setError((e as Error).message));
  }, []);

  const today = new Date().toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-4 px-10 pt-6 pb-6">
      <header className="animate-rise flex items-end justify-between gap-6">
        <div>
          <p className="label-caption">{greeting()}</p>
          <h1 className="mt-1 font-serif text-[28px] leading-tight tracking-[-0.01em]">Tổng quan</h1>
        </div>
        <p className="pb-1 font-mono text-[11px] text-faint first-letter:uppercase">{today}</p>
      </header>
      <ErrorNote message={error ?? lib.error} />
      {adaptedAt !== undefined && sessions.filter((x) => x.kind === "learn" && x.phase === "done" && (!adaptedAt || x.updatedAt > adaptedAt)).length >= 3 && (
        <a href="#/profile" className="flex items-center gap-4 rounded-lg border border-nebula/25 bg-[linear-gradient(90deg,var(--color-nebula-dim),transparent_70%)] px-5 py-3.5 text-[13.5px] transition-colors hover:border-nebula/50">
          <FlaskConical className="size-5 shrink-0 text-nebula" />
          <span className="flex-1"><span className="text-bright">Bạn đã học thêm vài buổi.</span> <span className="text-muted">Xem AI đề xuất chỉnh cách dạy dựa trên hành vi học thật của bạn.</span></span>
          <span className="text-xs text-muted">Thử nghiệm cách học</span>
        </a>
      )}
      <Today onError={setError} />
      <div className="animate-rise grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-stretch gap-4 [animation-delay:60ms]">
        <SkyPanel sessions={sessions} subjects={subjects} />
        <Reviews items={reviews} onError={setError} />
      </div>
      <div className="animate-rise [animation-delay:120ms]">
        <Activity sessions={sessions} />
      </div>
      <div className="animate-rise [animation-delay:180ms]">
        <SessionTable sessions={sessions} subjects={subjects} empty="Chưa có buổi học nào. Viết điều bạn muốn học ở thanh nhập trên màn đồ thị để bắt đầu." />
      </div>
    </div>
  );
}
