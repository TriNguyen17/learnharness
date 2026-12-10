import { CalendarClock, FileText, Loader2, Paperclip, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ReviewItem } from "../../../shared/review";
import type { GoalType } from "../../../shared/schemas";
import type { SessionSummary } from "../../../server/store/sessions";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { Starfield } from "../components/Starfield";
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
    <div className="flex items-center gap-5 rounded-2xl border border-nebula/40 bg-nebula-dim px-6 py-4">
      <div className="flex-1">
        <p className="font-semibold">Chưa có hồ sơ. Khám phá cách bạn học (~10 phút)</p>
        <p className="mt-0.5 text-sm text-muted">AI hỏi vài câu về mục tiêu, nhịp độ và thói quen của bạn để dạy hợp với bạn hơn.</p>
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
    <form onSubmit={submit} className="flex flex-col gap-5">
      <Textarea
        aria-label="Điều bạn muốn học"
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        maxLength={2000}
        rows={2}
        placeholder="Ví dụ: Hiểu đạo hàm đủ để đọc bài báo về học máy"
        className="min-h-[76px] rounded-xl border-line/80 bg-surface/80 px-4 py-3.5 text-lg backdrop-blur"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void submit(e);
        }}
      />
      <div role="radiogroup" aria-label="Kiểu mục tiêu" className="grid grid-cols-4 gap-2">
        {(Object.keys(GOAL_TYPE) as GoalType[]).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={goalType === t}
            onClick={() => setGoalType(t)}
            className={cn(
              "rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer",
              goalType === t ? "border-star/70 bg-star-dim" : "border-line bg-surface/70 hover:border-muted",
            )}
          >
            <span className={cn("block text-sm font-semibold", goalType === t && "text-star")}>{GOAL_TYPE[t].label}</span>
            <span className="mt-0.5 block text-xs leading-snug text-muted">{GOAL_TYPE[t].hint}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[1fr_auto] items-end gap-3">
        <div>
          <Label htmlFor="ctx">Bối cảnh <span className="font-normal text-muted">(không bắt buộc)</span></Label>
          <Input id="ctx" value={context} onChange={(e) => setContext(e.target.value)} maxLength={4000} placeholder="Bạn đã biết gì, học để làm gì" className="bg-surface/70" />
        </div>
        <Button variant="secondary" onClick={() => fileInput.current?.click()} className="h-10">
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
            <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-full border border-line bg-surface py-1 pr-1.5 pl-3 text-sm">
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
      <div className="flex items-center gap-4">
        <Button type="submit" variant="primary" size="lg" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />}
          {busy ? (files.length ? "Đang đọc tài liệu…" : "Đang tạo…") : "Bắt đầu học"}
        </Button>
        <span className="text-xs text-muted">Ctrl + Enter</span>
      </div>
    </form>
  );
}

function Reviews({ items, onError }: { items: ReviewItem[]; onError: (m: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const due = items.filter((i) => Date.parse(i.dueAt) <= Date.now() + 86_400_000);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2">
        <CalendarClock className="size-[18px] text-star" />
        <CardTitle>Đến hạn ôn tập</CardTitle>
      </CardHeader>
      <CardContent>
        {due.length === 0 ? (
          <p className="text-sm text-muted">
            {items.length ? `Chưa có buổi nào đến hạn. Lần ôn gần nhất: ${dueLabel(items[0].dueAt)}.` : "Học xong một buổi thì app sẽ hẹn lịch ôn sau 1, 3, 7, 16 và 35 ngày."}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {due.map((i) => (
              <li key={i.sessionId} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{i.title}</p>
                  <p className={cn("text-xs", i.overdue ? "text-bad" : "text-muted")}>{dueLabel(i.dueAt)} · lần ôn thứ {i.step + 1}</p>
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

function SessionList({ sessions }: { sessions: SessionSummary[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Các buổi học</CardTitle>
      </CardHeader>
      <CardContent>
        {sessions.length === 0 ? (
          <p className="text-sm text-muted">Chưa có buổi học nào. Viết điều bạn muốn học ở phía trên để bắt đầu.</p>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {sessions.map((s) => (
              <li key={s.id}>
                <a href={`#/s/${s.id}`} className="flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-raised">
                  <span className={cn("size-2 shrink-0 rounded-full", s.phase === "done" ? "bg-good" : "bg-star shadow-[0_0_8px_var(--color-star)]")} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{s.title}</span>
                  <Badge tone={s.phase === "done" ? "good" : s.kind === "profile" ? "nebula" : "star"}>{PHASE[s.phase]}</Badge>
                  <span className="w-28 shrink-0 text-right text-xs text-muted">{relTime(s.updatedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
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

  return (
    <div>
      <section className="relative overflow-hidden border-b border-line">
        <Starfield className="absolute inset-0 size-full" />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_70%_0%,#8b7cf61f,transparent_60%)]" />
        <div className="relative mx-auto max-w-[1200px] px-12 pt-16 pb-12">
          <h1 className="animate-rise max-w-[18ch] text-[44px] leading-[1.08] font-bold tracking-[-0.025em]">Hôm nay bạn muốn hiểu điều gì?</h1>
          <p className="animate-rise mt-3 max-w-[60ch] text-muted [animation-delay:80ms]">
            AI đo xem bạn đã biết gì, vẽ lộ trình nối các mảng kiến thức, rồi dạy từng bước: bạn đoán trước, nghe giảng, tự kiểm tra.
          </p>
          <div className="animate-rise mt-8 max-w-[880px] [animation-delay:160ms]">
            <NewSessionForm />
          </div>
        </div>
      </section>
      <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-12 py-10">
        {!hasProfile && !skipped && (
          <ProfileBanner onSkip={() => { localStorage.setItem("lh.skipProfile", "1"); setSkipped(true); }} />
        )}
        <ErrorNote message={error} />
        <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-start gap-6">
          <Reviews items={reviews} onError={setError} />
          <SessionList sessions={sessions} />
        </div>
      </div>
    </div>
  );
}
