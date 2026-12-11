import { CalendarClock, CheckCircle2, ChevronDown, Dumbbell, Hand, Layers3, Library, Loader2, Map as MapIcon, Network, PencilLine, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { hasLesson } from "../../../shared/graph";
import type { ReviewItem } from "../../../shared/review";
import type { MethodCard } from "../../../server/methods/catalog";
import type { Answer, Calibration, LearnerInput, Session } from "../../../shared/schemas";
import { wrapupParts } from "../../../shared/wrapup";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { SubjectDialog, SubjectDot } from "../components/SubjectDialog";
import { libraryChanged, useLibrary } from "../library";
import { PlanPanel } from "../components/session/PlanPanel";
import { PracticeDock, PracticePanel } from "../components/session/Practice";
import { BreakOverlay, FocusRitual, FocusTimer, RecallPrompt, useFocus, type FocusState } from "../components/Focus";
import { QuestionDock, WrapupForm } from "../components/session/QuestionDock";
import { ReportCard } from "../components/session/ReportCard";
import { Transcript } from "../components/session/Transcript";
import { TurnStatus } from "../components/session/TurnStatus";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/field";
import { GOAL_TYPE, PHASE, dueLabel } from "../labels";
import { go } from "../router";
import { useSession } from "../useSession";

/** Chọn hoặc đổi môn của buổi học ngay ở đầu trang. */
function SubjectSelect({ s }: { s: Session }) {
  const { sessions, subjects, loaded } = useLibrary(s.id);
  // undefined = chưa đổi (lấy theo thư viện); null = vừa chọn "Chưa xếp môn".
  const [value, setValue] = useState<string | null | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const current = value !== undefined ? value : sessions.find((x) => x.id === s.id)?.subjectId ?? null;
  const sub = subjects.find((x) => x.id === current);
  if (!loaded) return null;
  const set = async (id: string | null) => {
    setValue(id);
    try { await api.setSessionSubject(s.id, id); libraryChanged(); } catch { setValue(undefined); }
  };
  return (
    <>
      <label className="relative flex h-6 items-center gap-1.5 rounded-[5px] border border-line-strong pr-1.5 pl-2 text-[11.5px] text-muted transition-colors hover:border-faint hover:text-text">
        {sub ? <SubjectDot color={sub.color} /> : <Library className="size-3" />}
        <span className="max-w-[160px] truncate">{sub ? sub.name : "Xếp vào môn…"}</span>
        <ChevronDown className="size-3" />
        <select aria-label="Môn học của buổi này" className="absolute inset-0 cursor-pointer opacity-0" value={current ?? ""}
          onChange={(e) => (e.target.value === "__new" ? setCreating(true) : void set(e.target.value || null))}>
          <option value="">Chưa xếp môn</option>
          {subjects.map((x) => <option key={x.id} value={x.id}>{x.field ? `${x.name} (${x.field})` : x.name}</option>)}
          <option value="__new">+ Môn mới…</option>
        </select>
      </label>
      <SubjectDialog open={creating} fields={[...new Set(subjects.map((x) => x.field).filter(Boolean))]} onClose={() => setCreating(false)} onSaved={(n) => { setCreating(false); void set(n.id); }} />
    </>
  );
}

/** Tên buổi; bấm bút chì để đổi (Enter lưu, Esc hủy). */
function TitleEdit({ s }: { s: Session }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(s.title);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const t = v.trim();
    if (!t || t === s.title) return setEditing(false);
    try {
      await api.rename(s.id, t);
      libraryChanged();
      setEditing(false);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (editing) {
    return (
      <div className="flex items-center gap-2">
        <input autoFocus aria-label="Tên buổi học" value={v} maxLength={120} onChange={(e) => setV(e.target.value)} onBlur={() => void save()}
          onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") { setV(s.title); setEditing(false); setErr(null); } }}
          className="min-w-0 flex-1 rounded-md border border-line-strong bg-void/60 px-2 py-0.5 text-[17px] font-semibold tracking-tight text-bright outline-none focus:border-star/60" />
        {err && <span className="shrink-0 text-xs text-bad">{err}</span>}
      </div>
    );
  }
  return (
    <div className="group flex min-w-0 items-center gap-1.5">
      <h1 className="truncate text-[17px] font-semibold tracking-tight" title={s.title}>{s.title}</h1>
      <button type="button" aria-label="Đổi tên buổi học" title={s.turn.status === "running" ? "Chờ lượt AI xong rồi đổi tên" : "Đổi tên buổi học"} disabled={s.turn.status === "running"}
        onClick={() => { setV(s.title); setEditing(true); }}
        className="shrink-0 cursor-pointer rounded p-1 text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-text focus-visible:opacity-100 disabled:cursor-default">
        <PencilLine className="size-3.5" />
      </button>
    </div>
  );
}

function Header({ s, calibration, connected, focus }: { s: Session; calibration: Calibration | null; connected: boolean; focus: FocusState }) {
  const last = s.usage.at(-1);
  const gap = calibration?.gap ?? 0;
  return (
    <header className="flex min-h-14 items-center gap-4 border-b border-line bg-void/85 px-10 py-3 backdrop-blur">
      {/* Tên buổi một hàng riêng để không bị nhãn và ô chọn môn ép còn vài chữ. */}
      <div className="min-w-0 flex-1">
        <TitleEdit s={s} />
        <div className="mt-1 flex min-w-0 items-center gap-2.5">
          <Badge tone={s.phase === "done" ? "good" : "star"}>{PHASE[s.phase]}</Badge>
          {s.kind === "learn" && <Badge>{GOAL_TYPE[s.goalType].label}</Badge>}
          {s.kind !== "profile" && <SubjectSelect s={s} />}
          {!connected && <Badge tone="bad">mất kết nối, đang nối lại</Badge>}
          {s.kind === "learn" && s.goal !== s.title && <p className="min-w-0 truncate text-sm text-muted" title={s.goal}>{s.goal}</p>}
        </div>
      </div>
      {calibration?.answered ? (
        <div className="text-right text-xs text-muted">
          <p>Tự tin <span className="tabular text-nebula">{calibration.avgConfidence}%</span><span className="mx-2 text-faint">/</span>Đúng <span className="tabular text-good">{calibration.accuracy}%</span></p>
          {gap > 15 && <p className="mt-0.5 flex items-center justify-end gap-1 text-star"><TriangleAlert className="size-3" />Cảm giác hiểu chưa chắc là hiểu</p>}
        </div>
      ) : null}
      {s.kind !== "profile" && s.phase !== "done" && <FocusTimer f={focus} />}
      {last && <p className="tabular w-28 text-right text-[11px] leading-relaxed text-faint" title={`Lượt cuối: ${last.model ?? ""} ${last.effort ?? ""}, ${Math.round(last.durationMs / 1000)}s`}>{(last.input + last.output).toLocaleString("vi-VN")} token<br />lượt cuối</p>}
    </header>
  );
}

function PlanReview({ onAccept, onRevise, busy }: { onAccept: () => void; onRevise: (t: string) => void; busy: boolean }) {
  const [text, setText] = useState("");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2"><MapIcon className="size-4 text-star" /><p className="font-medium">Lộ trình ở cột bên phải. Bạn thấy hợp lý chưa?</p></div>
      <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Muốn sửa gì thì viết ở đây, ví dụ: bỏ bớt phần lịch sử, thêm ví dụ về lập trình" />
      <div className="flex justify-end gap-3">
        <Button disabled={!text.trim() || busy} onClick={() => onRevise(text.trim())}><PencilLine />Yêu cầu sửa</Button>
        <Button variant="primary" size="lg" disabled={busy} onClick={onAccept}><CheckCircle2 />Duyệt lộ trình và bắt đầu</Button>
      </div>
    </div>
  );
}

function DonePanel({ s }: { s: Session }) {
  const [item, setItem] = useState<ReviewItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (s.kind !== "learn") return;
    api.reviews().then((all) => setItem(all.find((i) => i.sessionId === (s.reviewOf ?? s.id)) ?? null)).catch(() => {});
  }, [s.id, s.kind, s.reviewOf, s.phase]);
  if (s.kind === "practice") {
    return <div className="flex items-center justify-between gap-4"><p className="text-[13.5px] text-muted">Đã xong buổi luyện. Kết quả đã cập nhật vào mức hiểu trong đồ thị.</p><Button variant="primary" disabled={busy} onClick={async () => {
      setBusy(true);
      try { go(`/s/${(await api.practice({ claimIds: s.practice?.claimIds })).id}`); } catch (e) { setError((e as Error).message); setBusy(false); }
    }}><Dumbbell />Luyện tiếp</Button><ErrorNote message={error} /></div>;
  }
  if (s.kind === "profile") {
    return <div className="flex items-center justify-between"><p>Đã xong phỏng vấn. AI sẽ dùng hồ sơ này từ buổi học tới.</p><Button variant="primary" onClick={() => go("/profile")}>Xem hồ sơ</Button></div>;
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <CalendarClock className="size-5 text-star" />
        <p className="flex-1">{item ? <>Ôn lại lần tới: <span className="font-semibold">{new Date(item.dueAt).toLocaleDateString("vi-VN")}</span> <span className="text-muted">({dueLabel(item.dueAt)})</span></> : "Buổi học đã hoàn thành."}</p>
        <Button variant="primary" disabled={busy} onClick={async () => {
          setBusy(true);
          try { go(`/s/${(await api.review(s.id)).id}`); } catch (e) { setError((e as Error).message); setBusy(false); }
        }}>{busy ? <Loader2 className="animate-spin" /> : <RotateCcw />}Ôn lại buổi này</Button>
      </div>
      {/* Buổi kiểm tra kết thúc ngay sau bảng kết quả không có bài giảng nào để ghi vào đồ thị. */}
      {(s.graphedAt || hasLesson(s)) && <div className="flex items-center gap-4 border-t border-line pt-3">
        <Network className="size-5 text-nebula" />
        <p className="flex-1 text-[13.5px] text-muted">{s.graphedAt ? "Đã ghi các mệnh đề của buổi này vào đồ thị tri thức." : "Buổi này chưa có trong đồ thị tri thức."}</p>
        {s.graphedAt && <Button size="sm" disabled={busy} onClick={async () => {
          setBusy(true);
          try { go(`/s/${(await api.practice({ sessionId: s.id })).id}`); } catch (e) { setError((e as Error).message); setBusy(false); }
        }}><Dumbbell />Luyện các bước vừa học</Button>}
        {s.graphedAt && <Button size="sm" onClick={() => go(`/cards?s=${s.id}`)}><Layers3 />Viết thẻ ôn</Button>}
        {s.graphedAt
          ? <Button size="sm" onClick={() => go("/graph")}>Xem đồ thị</Button>
          : <Button size="sm" disabled={busy} onClick={async () => { setBusy(true); try { await api.extract(s.id); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}><Network />Ghi vào đồ thị</Button>}
      </div>}
      <ErrorNote message={error} />
    </div>
  );
}

export function SessionPage({ id, eventId }: { id: string; eventId?: string | null }) {
  const { session: s, connected, draft, error: loadError } = useSession(id);
  const [focusCfg, setFocusCfg] = useState<{ enabled: boolean; workMinutes: number; breakMinutes: number } | null>(null);
  // Phần nào của bước tự tổng kết cuối buổi hiện ra, theo công tắc phương pháp. Chưa tải được Cài đặt thì hiện đủ cả hai.
  const [wrapup, setWrapup] = useState({ explain: true, reflect: true });
  useEffect(() => { api.settings().then((x) => { setFocusCfg(x.focus); setWrapup(wrapupParts(x.enabledMethods)); }).catch(() => {}); }, []);
  const focus = useFocus(id, focusCfg, !!s && s.kind !== "profile" && s.phase !== "done" && !eventId);
  const [methods, setMethods] = useState(new Map<string, MethodCard>());
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const answered = s?.events.filter((e) => e.type === "answer").length ?? 0;

  useEffect(() => { api.methods().then((ms) => setMethods(new Map(ms.map((m) => [m.id, m])))).catch(() => {}); }, []);
  useEffect(() => { api.profile().then((p) => setCalibration(p.calibration)).catch(() => {}); }, [answered]);
  // Mở từ đồ thị tri thức: cuộn tới đúng đoạn đã học thay vì xuống cuối.
  // Nhớ neo đã cuộn tới, để mở neo khác trong cùng buổi (cùng component) vẫn cuộn.
  const anchored = useRef<string | null>(null);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!s) return;
    if (eventId && anchored.current !== eventId) {
      anchored.current = eventId;
      setTimeout(() => document.getElementById(`ev-${eventId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
      return;
    }
    if (eventId) return;
    // Đã bỏ neo khỏi địa chỉ (trang không mount lại): quên neo cũ, để quay lại đúng neo đó (nút Back) vẫn cuộn tới.
    anchored.current = null;
    // Có bài giảng / bài luyện / tổng kết mới: cuộn tới đầu của nó để đọc từ trên xuống, không đẩy nó trôi lên.
    const prev = seen.current;
    seen.current = s.events.length;
    const fresh = prev !== null && s.events.length > prev ? s.events.slice(prev).find((e) => e.type === "explanation" || e.type === "exercise" || e.type === "finish") : undefined;
    if (fresh) {
      setTimeout(() => document.getElementById(`ev-${fresh.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
      return;
    }
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [s?.events.length, s?.turn.status, eventId]);
  // Chữ bắt đầu hiện thì cuộn tới đầu bản nháp một lần; sau đó để người học tự đọc theo nhịp của mình.
  const drafting = !!draft;
  useEffect(() => {
    if (drafting && !eventId) document.getElementById("draft")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [drafting, eventId]);

  if (!s && loadError) return <div className="flex h-screen flex-col items-center justify-center gap-3 text-muted"><p>{loadError}</p><a href="#/" className="text-sm underline">Về trang chủ</a></div>;
  if (!s) return <div className="flex h-screen items-center justify-center text-muted"><Loader2 className="mr-2 size-5 animate-spin" />Đang mở buổi học…</div>;

  /** Gửi một thao tác; trả false nếu server từ chối hoặc mất mạng (lỗi đã hiện), để nơi gọi giữ nguyên chữ đang viết. */
  const send = async (input: LearnerInput): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await api.input(s.id, input);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const answer = (a: Answer[]) => send({ type: "answers", answers: a });
  const running = s.turn.status === "running";

  let dock: React.ReactNode = null;
  if (s.turn.status !== "idle") {
    dock = <TurnStatus turn={s.turn} busy={busy} onAbort={() => void api.abort(s.id)} onRetry={() => send({ type: "retry" })} />;
  } else if (s.pending) {
    const p = s.pending;
    dock = (
      <div className="rounded-xl border border-star/30 bg-surface p-6">
        {p.role === "explain_back" ? <WrapupForm question={p.questions[0]} parts={wrapup} onSubmit={answer} busy={busy} /> : <QuestionDock role={p.role} questions={p.questions} onSubmit={answer} busy={busy} />}
        {/* Dò hiểu biết ở buổi học thì dừng ngay cũng được (bỏ qua bước dò). Phỏng vấn hồ sơ và kiểm tra mức độ cần ít nhất
            một câu trả lời để tổng hợp, server từ chối nếu chưa có, nên chỉ hiện nút khi đã trả lời. */}
        {((p.role === "probe" && s.goalType !== "check") || ((p.role === "probe" || p.role === "profile") && answered > 0)) && (
          <div className="mt-4 flex items-center justify-between border-t border-line pt-4 text-sm text-muted">
            <span>{p.role === "probe" ? "Đủ để AI hiểu bạn đang ở đâu rồi?" : "Muốn dừng phỏng vấn ở đây?"}</span>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => send({ type: p.role === "probe" ? "stop_probe" : "stop_interview" })}><Hand />Đủ rồi</Button>
          </div>
        )}
      </div>
    );
  } else if (s.phase === "plan" && s.plan && !s.planAccepted) {
    dock = <div className="rounded-xl border border-star/30 bg-surface p-6"><PlanReview busy={busy} onAccept={() => send({ type: "plan_accept" })} onRevise={(t) => send({ type: "plan_revise", feedback: t })} /></div>;
  } else if (s.phase === "report" && s.assessment) {
    dock = (
      <div className="flex flex-col gap-4">
        {!s.events.some((e) => e.type === "assessment") && <ReportCard a={s.assessment} />}
        <div className="flex justify-end gap-3">
          <Button disabled={busy} onClick={() => send({ type: "end_session" })}>Kết thúc</Button>
          <Button variant="primary" size="lg" disabled={busy} onClick={() => send({ type: "continue_learning" })}>Học tiếp từ chỗ này</Button>
        </div>
      </div>
    );
  } else if (s.kind === "practice" && s.phase === "practice") {
    dock = <PracticeDock s={s} send={send} busy={busy} />;
  } else if (s.phase === "done") {
    dock = <div className="rounded-xl border border-good/30 bg-surface p-6"><DonePanel s={s} /></div>;
  }

  return (
    <div className="flex">
      <div className="flex h-screen min-w-0 flex-1 flex-col">
        <Header s={s} calibration={calibration} connected={connected} focus={focus} />
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[820px] flex-col gap-5 px-10 py-8">
            <Transcript s={s} methods={methods} highlight={eventId} draft={draft?.text ?? null} />
            {error && <ErrorNote message={error} />}
            <RecallPrompt f={focus} onSave={(text) => send({ type: "reflection", text })} />
            {dock && <div className={running ? "" : "animate-rise"}>{dock}</div>}
            <div ref={bottom} className="h-4" />
          </div>
        </div>
      </div>
      {s.kind === "practice" ? <PracticePanel s={s} /> : <PlanPanel s={s} />}
      <FocusRitual f={focus} />
      <BreakOverlay f={focus} />
    </div>
  );
}
