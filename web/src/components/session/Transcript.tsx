import { Check, Flag, MessageCircleQuestion, Paperclip, Sparkles, Star, X } from "lucide-react";
import type { MethodCard } from "../../../../server/methods/catalog";
import type { Question, Session, SessionEvent } from "../../../../shared/schemas";
import { cn } from "../../lib/cn";
import { InlineMarkdown, Markdown } from "../Markdown";
import { ReportCard } from "./ReportCard";
import { ROLE_LABEL } from "./QuestionDock";
import { Contrast, Dumbbell, Eye, Flag as FlagIcon, ImageIcon, Lightbulb, Loader2, ShieldCheck } from "lucide-react";
import { api } from "../../api";
import { useEffect, useState, type ReactNode } from "react";
import type { LectureReview } from "../../../../shared/schemas";
import { EXERCISE_KIND } from "./Practice";
import { SpeakButton } from "./Voice";
import { type ClaimTexts, lookupStart, targetLabel } from "../../claimTexts";
import { exerciseTried } from "../../sessionView";

type Methods = Map<string, MethodCard>;

/**
 * Chữ của mọi mệnh đề các bài luyện trong buổi nhắm tới: tải đồ thị một lần cho cả bản ghi, tải lại chỉ khi có mệnh đề mới
 * (buổi luyện dài trước đây tải lại cả đồ thị cho từng bài).
 */
function useClaimTexts(s: Session): ClaimTexts {
  const [t, setT] = useState<ClaimTexts>({ status: "loading" });
  const key = [...new Set(s.events.flatMap((e) => (e.type === "exercise" ? e.claimIds : [])))].sort().join(",");
  useEffect(() => {
    if (!key) return;
    let live = true;
    const ids = new Set(key.split(","));
    api.graph().then(
      (g) => { if (live) setT({ status: "ready", texts: new Map(g.claims.filter((c) => ids.has(c.id)).map((c) => [c.id, c.text])), looked: ids }); },
      () => { if (live) setT((old) => (old.status === "ready" ? { ...old, failedKey: key } : { status: "error", failedKey: key })); },
    );
    return () => { live = false; };
  }, [key]);
  return lookupStart(t, key);
}

/** Các mệnh đề một bài luyện nhắm tới; bấm để mở trên đồ thị. */
function ExerciseTargets({ ids, texts }: { ids: string[]; texts: ClaimTexts }) {
  if (!ids.length) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
      <span className="text-[11px] text-faint">Bài này luyện:</span>
      {ids.map((id) => (
        <a key={id} href={`#/graph?c=${id}`} className="max-w-[40ch] truncate rounded-full border border-line px-2 py-0.5 text-[11.5px] text-muted hover:border-star/50 hover:text-text">
          <InlineMarkdown>{targetLabel(texts, id)}</InlineMarkdown>
        </a>
      ))}
    </div>
  );
}
type AnswerEv = Extract<SessionEvent, { type: "answer" }>;
const LETTER = "ABCDEF";

function MethodBadge({ id, methods }: { id: string | null; methods: Methods }) {
  const m = id ? methods.get(id) : null;
  if (!m) return null;
  return <span title={`${m.author}: ${m.idea}`} className="cursor-help rounded-full border border-nebula/40 bg-nebula-dim px-2 py-0.5 text-xs text-nebula">Phương pháp: {m.name}</span>;
}

function Divider({ icon, children, tone = "muted" }: { icon: React.ReactNode; children: React.ReactNode; tone?: "muted" | "star" | "good" }) {
  return (
    <div className={cn("flex items-center gap-3 text-sm [&_svg]:size-4", tone === "star" ? "text-star" : tone === "good" ? "text-good" : "text-muted")}>
      <span className="h-px flex-1 bg-line" />
      {icon}
      <span className="max-w-[60ch] text-center">{children}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

const VERDICT_LABEL = { correct: "Đúng", partial: "Đúng một phần", incorrect: "Chưa đúng", unclear: "Chưa rõ ý" } as const;

function QA({ q, label, a, methods, review = null, action }: { q: Question; label: string; a: AnswerEv | null; methods: Methods; review?: LectureReview | null; action?: ReactNode }) {
  const ans = a?.answer;
  return (
    <div className="rounded-lg border border-line bg-surface p-5">
      <div className="mb-2 flex items-center gap-2">
        <span className="label-caption">{label}</span>
        <MethodBadge id={q.method} methods={methods} />
        <ReviewBadge review={review} />
        {action && <span className="ml-auto">{action}</span>}
      </div>
      <p className="font-medium leading-relaxed"><InlineMarkdown>{q.prompt}</InlineMarkdown></p>
      {!ans && <p className="mt-2 text-xs text-muted">Đã bỏ qua</p>}
      {ans && (
        <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            {a!.correct === true && <Check className="size-4 text-good" />}
            {a!.correct === false && <X className="size-4 text-bad" />}
            <span className={cn(a!.correct === true && "text-good", a!.correct === false && "text-bad")}>
              {ans.dontKnow ? "Không biết" : q.kind === "choice" ? <>{LETTER[ans.choiceIndex ?? 0]}. <InlineMarkdown>{q.options?.[ans.choiceIndex ?? 0] ?? ""}</InlineMarkdown></> : a!.assessment ? VERDICT_LABEL[a!.assessment.verdict] : null}
            </span>
            {ans.confidence !== null && <span className="text-xs text-muted">tự tin {ans.confidence}%</span>}
          </div>
          {q.kind === "open" && ans.text && <div className="rounded-lg bg-void/50 p-3"><Markdown className="text-[15px]">{ans.text}</Markdown></div>}
          {ans.thinking && <p className="text-muted"><span className="text-xs">Suy nghĩ: </span>{ans.thinking}</p>}
          {ans.readingNotes && <p className="text-muted"><span className="text-xs">Khi đọc: </span>{ans.readingNotes}</p>}
          {a!.correct === false && q.correctIndex !== null && (
            <p className="text-muted">Đáp án đúng: <span className="text-text">{LETTER[q.correctIndex]}. <InlineMarkdown>{q.options?.[q.correctIndex] ?? ""}</InlineMarkdown></span>{q.explanation && <> · <InlineMarkdown>{q.explanation}</InlineMarkdown></>}</p>
          )}
          {a!.correct === true && q.explanation && <p className="text-muted"><InlineMarkdown>{q.explanation}</InlineMarkdown></p>}
          {a!.assessment?.misconception && <p className="text-muted"><span className="text-xs">Chỗ cần sửa: </span><InlineMarkdown>{a!.assessment.misconception}</InlineMarkdown></p>}
        </div>
      )}
    </div>
  );
}

/** Hình minh họa gắn với một bài giảng: SVG (đã lọc ở server) hoặc demo tương tác trong iframe sandbox không có mạng. */
/**
 * SVG do AI vẽ (đã lọc ở server) đặt trong iframe sandbox rỗng: không chạy được script, không chạm được trang,
 * và id bên trong (#arrow, #glow…) không đụng id của hình khác. Tỉ lệ khung lấy theo viewBox.
 */
function SvgFrame({ title, svg }: { title: string; svg: string }) {
  const vb = svg.match(/viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/);
  const ratio = vb && Number(vb[1]) > 0 && Number(vb[2]) > 0 ? `${vb[1]} / ${vb[2]}` : "16 / 9";
  const doc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><meta name="color-scheme" content="dark"><style>html,body{margin:0;height:100%;background:#090a0d;overflow:hidden}svg{display:block;width:100%;height:100%}</style></head><body>${svg}</body></html>`;
  return (
    <div className="flex justify-center">
      <iframe title={title} sandbox="" srcDoc={doc} className="max-h-[420px] w-full max-w-[640px] border-0" style={{ aspectRatio: ratio }} />
    </div>
  );
}

/** Minh họa nào đang đảo màu (demo nền trắng quá chói trên giao diện tối); nhớ trong trình duyệt. */
const INVERT_KEY = "lh.illustration.invert";
function useInverted(id: string): [boolean, () => void] {
  const read = (): string[] => { try { return JSON.parse(localStorage.getItem(INVERT_KEY) ?? "[]") as string[]; } catch { return []; } };
  const [on, setOn] = useState(() => read().includes(id));
  return [on, () => {
    const next = !on;
    setOn(next);
    try {
      const all = read().filter((x) => x !== id);
      localStorage.setItem(INVERT_KEY, JSON.stringify(next ? [...all, id].slice(-500) : all));
    } catch { /* không lưu được thì thôi */ }
  }];
}

function Figure({ x }: { x: Extract<Session["events"][number], { type: "illustration" }> }) {
  const [inverted, toggle] = useInverted(x.id);
  return (
    <figure className="rounded-lg border border-line bg-[#090a0d] p-4">
      <figcaption className="mb-2 flex items-center gap-2 text-xs text-muted">
        <ImageIcon className="size-3.5 text-nebula" /><span className="text-text">{x.title}</span>{x.kind === "interactive" && <span className="text-faint">· tương tác</span>}
        <button type="button" aria-pressed={inverted} onClick={toggle} title="Đảo màu (khi minh họa nền trắng quá chói)"
          className={cn("ml-auto flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] hover:bg-raised", inverted ? "text-star" : "text-muted hover:text-text")}>
          <Contrast className="size-3.5" />Đảo màu
        </button>
      </figcaption>
      {/* Đảo màu rồi xoay sắc độ 180°: nền trắng thành tối mà màu vẫn gần như cũ. */}
      <div style={inverted ? { filter: "invert(1) hue-rotate(180deg)" } : undefined}>
        {x.kind === "svg"
          ? <SvgFrame title={x.title} svg={x.content} />
          : <iframe title={x.title} sandbox="allow-scripts" srcDoc={x.content} className="h-[380px] w-full rounded-md border-0" />}
      </div>
      {x.caption && <p className="mt-2 text-[13px] text-muted"><InlineMarkdown>{x.caption}</InlineMarkdown></p>}
    </figure>
  );
}

function Illustrations({ items, drawing }: { items: Extract<Session["events"][number], { type: "illustration" }>[]; drawing?: boolean }) {
  if (!items.length && !drawing) return null;
  return (
    <div className="mt-4 flex flex-col gap-4">
      {items.map((x) => <Figure key={x.id} x={x} />)}
      {drawing && <p role="status" className="flex items-center gap-1.5 text-[12.5px] text-muted"><Loader2 className="size-3.5 animate-spin" />Đang vẽ minh họa cho đoạn này… bạn cứ học tiếp.</p>}
    </div>
  );
}

/** Nút nhờ AI vẽ minh họa cho đoạn này. */
/**
 * "Báo sai": người học thấy nội dung AI viết sai (lọt qua lớp soát). Lưu kèm bản chụp nội dung, để thành mẫu mới cho bộ đo
 * ảo giác (npm run reports). reported: nội dung này đã được báo.
 */
function ReportButton({ sessionId, eventId, reported, onReported }: { sessionId: string; eventId: string; reported: boolean; onReported: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (reported) return <span className="flex items-center gap-1 px-1.5 py-0.5 text-[11px] text-bad/80"><FlagIcon className="size-3.5" />Đã báo sai</span>;
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.reportError(sessionId, eventId, note.trim());
      setOpen(false);
      onReported(eventId);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <span className="relative flex items-center gap-1.5">
      <button type="button" title="Báo nội dung này sai (công thức, sự kiện, đáp án…)" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap text-muted hover:bg-raised hover:text-text">
        <FlagIcon className="size-3.5" />Báo sai
      </button>
      {open && (
        <span className="absolute top-full right-0 z-20 mt-1 flex w-80 flex-col gap-2 rounded-lg border border-line-strong bg-surface p-3 shadow-[0_20px_50px_-20px_#000]">
          <textarea autoFocus rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Sai ở đâu?"
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void send(); if (e.key === "Escape") setOpen(false); }}
            placeholder="Sai ở đâu, đúng phải là gì? (có thể để trống)"
            className="w-full resize-none rounded-md border border-line bg-void/60 px-2 py-1.5 text-[12.5px] text-text outline-none focus:border-star/50" />
          {error && <span className="text-[11px] text-bad">{error}</span>}
          <span className="flex items-center gap-1">
            <button type="button" onClick={() => setOpen(false)} className="cursor-pointer rounded px-2 py-0.5 text-[11px] text-muted hover:text-text">Hủy</button>
            <button type="button" disabled={busy} onClick={() => void send()} className="ml-auto cursor-pointer rounded bg-star px-2.5 py-1 text-[11px] font-medium text-void hover:brightness-110 disabled:opacity-50">{busy ? "Đang gửi…" : "Gửi"}</button>
          </span>
        </span>
      )}
    </span>
  );
}

function IllustrateButton({ sessionId, eventId, disabled }: { sessionId: string; eventId: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [idea, setIdea] = useState("");
  const [kind, setKind] = useState<"svg" | "demo" | null>(null);
  const run = async () => {
    setBusy(true);
    setOpen(false);
    setError(null);
    try {
      await api.illustrate(sessionId, eventId, idea.trim() || kind ? { kind, idea: idea.trim() } : undefined);
      setIdea("");
      setKind(null);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <span className="relative flex items-center gap-1.5">
      {error && <span className="max-w-[260px] truncate text-[11px] text-bad" title={error}>{error}</span>}
      <button type="button" disabled={busy || disabled} title="Nhờ AI vẽ minh họa (sơ đồ hoặc demo tương tác)" aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap text-muted hover:bg-raised hover:text-text disabled:cursor-default disabled:opacity-40">
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ImageIcon className="size-3.5" />}{busy ? "Đang vẽ…" : "Minh họa"}
      </button>
      {open && (
        <span className="absolute top-full right-0 z-20 mt-1 flex w-80 flex-col gap-2 rounded-lg border border-line-strong bg-surface p-3 shadow-[0_20px_50px_-20px_#000]">
          <textarea autoFocus rows={3} maxLength={500} value={idea} onChange={(e) => setIdea(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void run(); if (e.key === "Escape") setOpen(false); }}
            placeholder="Muốn minh họa gì? Ví dụ: demo SGD chỉnh được điểm xuất phát và learning rate. Để trống thì AI tự chọn."
            className="w-full resize-none rounded-md border border-line bg-void/60 px-2 py-1.5 text-[12.5px] text-text outline-none focus:border-star/50" />
          <span className="flex items-center gap-1">
            {([[null, "AI chọn"], ["svg", "Sơ đồ"], ["demo", "Demo tương tác"]] as const).map(([k, label]) => (
              <button key={label} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
                className={cn("cursor-pointer rounded px-2 py-0.5 text-[11px]", kind === k ? "bg-raised text-bright" : "text-muted hover:text-text")}>{label}</button>
            ))}
            <button type="button" onClick={() => void run()} className="ml-auto cursor-pointer rounded bg-star px-2.5 py-1 text-[11px] font-medium text-void hover:brightness-110">Vẽ</button>
          </span>
        </span>
      )}
    </span>
  );
}

/** Ai đã soát: model, và có độc lập với model viết ra nội dung không. Bản soát cũ không ghi thì nói chung chung. */
function reviewer(r: LectureReview): string {
  if (!r.by) return "Một model đã đọc soát";
  return r.independent === false ? `Soát bởi ${r.by}, cùng model với người viết nên soát không độc lập` : `Soát bởi ${r.by}, khác model với người viết`;
}

/** Nhãn kết quả AI soát (bài giảng, câu hỏi, lời giải); bấm để xem các chỗ đã sửa. */
function ReviewBadge({ review }: { review: LectureReview | null }) {
  const [open, setOpen] = useState(false);
  if (!review) return null;
  if (review.status === "failed") return <span className="text-[11px] whitespace-nowrap text-faint" title="Model soát gặp lỗi; nội dung giữ nguyên bản gốc.">chưa soát được</span>;
  // Tên model hiện thẳng trên nhãn (không chỉ khi rê chuột): trên màn hình cảm ứng vẫn thấy ai soát.
  const model = review.by ? ` · ${review.by.split(" · ").at(-1)}` : "";
  const same = `${model}${review.independent === false ? ", cùng model" : ""}`;
  if (review.status === "ok") return <span className="flex items-center gap-1 text-[11px] whitespace-nowrap text-good/80" title={`${reviewer(review)}, không thấy lỗi kiến thức.`}><ShieldCheck className="size-3" />đã soát{same}</span>;
  return (
    <span className="relative">
      <button type="button" onClick={() => setOpen(!open)} title={reviewer(review)} className="flex cursor-pointer items-center gap-1 text-[11px] whitespace-nowrap text-star hover:underline"><ShieldCheck className="size-3" />đã sửa {review.issues.length} chỗ{same}</button>
      {open && (
        <span className="absolute top-6 left-0 z-10 block w-[420px] rounded-lg border border-line-strong bg-surface p-3 text-xs shadow-[0_20px_40px_-20px_#000]">
          {review.issues.map((x, i) => <span key={i} className="mb-2 block last:mb-0"><span className="text-muted line-through">{x.quote}</span><span className="mt-0.5 block text-text"><InlineMarkdown>{x.problem}</InlineMarkdown></span></span>)}
        </span>
      )}
    </span>
  );
}

/** Bài giảng hoặc phản hồi AI đang viết dở; bản đã lưu (có thể đã được soát) sẽ thay vào khi lượt xong. */
const DRAFT_LABEL: Partial<Record<string, string>> = {
  predict: "AI đang soạn câu đoán", explain: "AI đang viết bài giảng", explain_or_advance: "AI đang viết", finish: "AI đang viết phần tổng kết",
};

function DraftCard({ text, coach, label }: { text: string; coach: boolean; label: string }) {
  return (
    <article id="draft" aria-live="off" aria-busy="true" className="relative scroll-mb-32 rounded-lg border border-line bg-surface/60 p-6">
      <p className={cn("label-caption mb-2 flex items-center gap-2", coach ? "text-star" : "text-muted")}>
        <Loader2 className="size-3.5 animate-spin" />{label}
      </p>
      <Markdown className="draft-caret">{text}</Markdown>
    </article>
  );
}

export function Transcript({ s, methods, highlight, draft, drawing = [] }: { s: Session; methods: Methods; highlight?: string | null; draft?: string | null; drawing?: string[] }) {
  const answers = new Map<string, AnswerEv>();
  for (const e of s.events) if (e.type === "answer") answers.set(e.answer.questionId, e);
  const pendingIds = new Set(s.pending?.questions.map((q) => q.id) ?? []);
  const title = (id: string) => s.plan?.nodes.find((n) => n.id === id)?.title ?? id;
  const claimTexts = useClaimTexts(s);
  // Nội dung đã báo sai trong buổi này (giữ khi tải lại trang).
  const [reported, setReported] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    api.reports(s.id).then((rs) => { if (live) setReported(new Set(rs.map((r) => r.eventId))); }, () => {});
    return () => { live = false; };
  }, [s.id]);
  const report = (eventId: string) => (
    <ReportButton sessionId={s.id} eventId={eventId} reported={reported.has(eventId)} onReported={(id) => setReported((r) => new Set([...r, id]))} />
  );

  // Minh họa hiện ngay dưới đoạn được minh họa, không theo thứ tự thời gian.
  const pics = new Map<string, Extract<Session["events"][number], { type: "illustration" }>[]>();
  for (const e of s.events) if (e.type === "illustration") pics.set(e.forEventId, [...(pics.get(e.forEventId) ?? []), e]);
  const items = s.events.map((e) => {
    switch (e.type) {
      case "illustration":
        return null;
      case "reflection":
        return <div key={e.id} className="ml-auto max-w-[80%] rounded-xl rounded-br-md border border-good/30 px-4 py-2.5 text-[14px]"><span className="mb-0.5 block text-[11px] text-good">Bạn tự nhắc lại sau giờ nghỉ</span>{e.text}</div>;
      case "goal":
        return null;
      case "material_added":
        return <Divider key={e.id} icon={<Paperclip />}>Đã đính kèm {e.material.name}</Divider>;
      case "question":
        if (pendingIds.has(e.question.id) && !answers.has(e.question.id)) return null;
        return <QA key={e.id} q={e.question} label={e.transfer ? "Câu vận dụng" : ROLE_LABEL[e.role]} a={answers.get(e.question.id) ?? null} methods={methods} review={e.review ?? null} action={answers.has(e.question.id) ? report(e.id) : undefined} />;
      case "agent_note":
        // Suy nghĩ của AI về người học sau lượt này (như "AGENT'S THINKING" trong video): đóng sẵn, mở khi cần.
        return (
          <details key={e.id} className="group px-1">
            <summary className="label-caption flex cursor-pointer list-none items-center gap-1.5 select-none hover:text-muted [&::-webkit-details-marker]:hidden">
              Suy nghĩ của AI<span className="inline-block transition-transform group-open:rotate-180">⌄</span>
            </summary>
            <p className="mt-2 border-l border-line pl-3 text-[13px] leading-relaxed whitespace-pre-wrap text-muted">{e.text}</p>
          </details>
        );
      case "learner_message":
        return (
          <div key={e.id} className="ml-auto max-w-[80%] rounded-lg rounded-br-sm border border-line-strong bg-raised px-4 py-2.5 text-[14px] whitespace-pre-wrap">
            <span className="label-caption mb-0.5 block">Bạn nhắn</span>{e.text}
          </div>
        );
      case "teacher_reply":
        return (
          <article key={e.id} className="rounded-lg border border-line bg-surface/60 p-5">
            <div className="mb-2 flex items-center gap-2">
              <span className="label-caption text-muted">Trả lời</span>
              <span className="ml-auto flex items-center gap-1">{report(e.id)}<IllustrateButton sessionId={s.id} eventId={e.id} disabled={s.turn.status === "running"} /><SpeakButton markdown={e.markdown} /></span>
            </div>
            <Markdown>{e.markdown}</Markdown>
            <Illustrations items={pics.get(e.id) ?? []} drawing={drawing.includes(e.id)} />
          </article>
        );
      case "explanation":
        return (
          <article key={e.id} className="rounded-lg border border-line bg-surface/60 p-6">
            <div className="mb-2 flex items-center gap-2">
              <span className="label-caption text-muted">{e.isRepair ? "Giảng lại từ góc khác" : `Bài giảng · ${title(e.nodeId)}`}</span>
              <MethodBadge id={e.method} methods={methods} />
              <ReviewBadge review={e.review ?? null} />
              <span className="ml-auto flex items-center gap-1">{report(e.id)}<IllustrateButton sessionId={s.id} eventId={e.id} disabled={s.turn.status === "running"} /><SpeakButton markdown={e.markdown} /></span>
            </div>
            <Markdown>{e.markdown}</Markdown>
            {e.quotes?.length ? (
              // App đã kiểm từng đoạn có nguyên văn trong tài liệu: người học tự đối chiếu được chỗ bài giảng dựa vào.
              <details className="mt-3">
                <summary className="cursor-pointer text-xs text-faint">Trích từ tài liệu ({e.quotes.length})</summary>
                <ul className="mt-2 flex flex-col gap-2">
                  {e.quotes.map((q, i) => (
                    <li key={i}>
                      <blockquote className="border-l-2 border-star/50 pl-3 font-serif text-[14px] text-text/90">{q.text}</blockquote>
                      <p className="mt-0.5 pl-3 text-[11.5px] text-faint">{q.material}</p>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <Illustrations items={pics.get(e.id) ?? []} drawing={drawing.includes(e.id)} />
          </article>
        );
      case "feedback":
        return <div key={e.id} className="border-l-2 border-good/60 pl-4 font-serif text-[15px] leading-relaxed text-text/90"><Markdown>{e.text}</Markdown></div>;
      case "plan":
        return <Divider key={e.id} icon={<Sparkles />} tone="star">Lộ trình {e.nodes.length} bước đã sẵn sàng: <InlineMarkdown>{e.message}</InlineMarkdown></Divider>;
      case "plan_feedback":
        return <div key={e.id} className="ml-auto max-w-[70%] rounded-xl rounded-br-md bg-raised px-4 py-2.5 text-sm">{e.text}</div>;
      case "plan_accepted":
        return <Divider key={e.id} icon={<Flag />} tone="star">Bắt đầu học</Divider>;
      case "probe_done":
        // Tóm tắt dò có thể dài (Biết chắc / Lung lay / Hiểu sai…): gấp lại dưới dòng ngăn cách, mở ra khi cần.
        return (
          <div key={e.id} className="flex flex-col gap-2">
            <Divider icon={<Check />}>{e.stoppedByLearner ? "Bạn đã dừng phần đo hiểu biết" : "Đã đo xong hiểu biết"}</Divider>
            {e.summary && (
              <details className="mx-auto max-w-[70ch] text-[13.5px] text-muted">
                <summary className="cursor-pointer text-center text-xs text-faint">Xem AI đánh giá bạn đang ở đâu</summary>
                <Markdown className="mt-2">{e.summary}</Markdown>
              </details>
            )}
          </div>
        );
      case "node_done":
        return <Divider key={e.id} icon={<Star />} tone="good">Xong bước: {title(e.nodeId)}</Divider>;
      case "learner_questions":
        return <Divider key={e.id} icon={<MessageCircleQuestion />}>Đã ghi {e.questionIds.length} câu hỏi của bạn</Divider>;
      case "assessment":
        return <ReportCard key={e.id} a={e.assessment} />;
      case "finish":
        return (
          <div key={e.id} className="rounded-xl border border-good/30 bg-[linear-gradient(160deg,#5bbf9a12,transparent_55%)] p-6">
            <p className="text-sm text-good">Tổng kết</p>
            <div className="mt-2 font-serif text-[17px] leading-relaxed"><Markdown>{e.feedback}</Markdown></div>
            <div className="mt-4 grid grid-cols-2 gap-5 text-sm">
              {e.gaps.length > 0 && <div><p className="text-xs text-muted">Chỗ còn hổng</p><ul className="mt-1 list-disc pl-4">{e.gaps.map((g) => <li key={g}><InlineMarkdown>{g}</InlineMarkdown></li>)}</ul></div>}
              {e.nextSteps.length > 0 && <div><p className="text-xs text-muted">Bước tiếp</p><ul className="mt-1 list-disc pl-4">{e.nextSteps.map((g) => <li key={g}><InlineMarkdown>{g}</InlineMarkdown></li>)}</ul></div>}
            </div>
          </div>
        );
      case "exercise":
        return (
          <article key={e.id} className="rounded-lg border border-line bg-surface/60 p-6">
            <p className="label-caption mb-3 flex items-center gap-2 text-muted"><Dumbbell className="size-3.5" />Bài luyện · {EXERCISE_KIND[e.exerciseKind]} · độ khó {e.level}/5<span className="ml-auto normal-case tracking-normal"><IllustrateButton sessionId={s.id} eventId={e.id} disabled={s.turn.status === "running"} /></span></p>
            <Markdown className="prose-lesson">{e.markdown}</Markdown>
            <Illustrations items={pics.get(e.id) ?? []} drawing={drawing.includes(e.id)} />
            {exerciseTried(s.events, e.id)
              ? <ExerciseTargets ids={e.claimIds} texts={claimTexts} />
              : e.claimIds.length > 0 && <p className="mt-4 border-t border-line pt-3 text-[11px] text-faint">Mệnh đề bài này luyện sẽ hiện sau khi bạn thử lần đầu.</p>}
          </article>
        );
      case "attempt":
        return e.solution
          ? <Divider key={e.id} icon={<Eye />}>Bạn xin xem lời giải</Divider>
          : <div key={e.id} className="ml-auto max-w-[80%] rounded-xl rounded-br-md bg-raised px-4 py-3 text-[14px] whitespace-pre-wrap">{e.text || "(xin gợi ý)"}{e.wantHint && e.text && <span className="mt-1.5 block text-xs text-muted">kèm xin gợi ý</span>}</div>;
      case "coach":
        return (
          <div key={e.id} className={cn("rounded-xl border p-5", e.verdict === "solved" ? "border-good/40" : e.verdict === "off_track" ? "border-bad/30" : "border-line")}>
            <div className="mb-1.5 flex items-center">
              <p className={cn("text-xs", e.verdict === "solved" ? "text-good" : e.verdict === "off_track" ? "text-bad" : "text-muted")}>
                {{ solved: "Giải được", progress: "Đang đi đúng hướng", off_track: "Hướng này đang kẹt", gave_up: "Lời giải" }[e.verdict]}
              </p>
              <span className="ml-auto">{report(e.id)}</span>
            </div>
            <p className="font-serif text-[15px] leading-relaxed"><InlineMarkdown>{e.feedback}</InlineMarkdown></p>
            {e.hint && <p className="mt-3 flex gap-2 rounded-lg bg-star-dim px-3 py-2 text-[13.5px]"><Lightbulb className="mt-0.5 size-4 shrink-0 text-star" /><span><InlineMarkdown>{e.hint}</InlineMarkdown></span></p>}
            {e.solution && <div className="mt-3 border-t border-line pt-3"><div className="mb-1.5 flex"><ReviewBadge review={e.review ?? null} /></div><Markdown className="prose-lesson">{e.solution}</Markdown></div>}
          </div>
        );
      case "practice_end":
        return (
          <div key={e.id} className="rounded-xl border border-good/30 bg-[linear-gradient(160deg,#5bbf9a12,transparent_55%)] p-6">
            <p className="text-sm text-good">Tổng kết buổi luyện</p>
            <p className="mt-2 font-serif text-[16px] leading-relaxed"><InlineMarkdown>{e.summary}</InlineMarkdown></p>
            <p className="mt-4 text-xs text-muted">Dự án nhỏ để làm</p>
            <p className="mt-1 text-[14px]"><InlineMarkdown>{e.project}</InlineMarkdown></p>
          </div>
        );
      case "profile_done":
        return <Divider key={e.id} icon={<Check />} tone="good">Hồ sơ đã lưu. <a href="#/profile" className="underline">Xem hồ sơ</a></Divider>;
    }
  });

  // Mỗi đoạn có mốc #ev-<id> để đồ thị tri thức mở đúng chỗ đã học.
  return (
    <div className="flex flex-col gap-5">
      {items.map((el, i) => el && (
        <div key={s.events[i].id} id={`ev-${s.events[i].id}`} className={cn("scroll-mt-24 rounded-xl transition-shadow duration-700", highlight === s.events[i].id && "shadow-[0_0_0_2px_var(--color-star),0_0_40px_-10px_var(--color-star)]")}>
          {el}
        </div>
      ))}
      {draft && <DraftCard text={draft} coach={s.turn.role === "coach"} label={(s.turn.expect && DRAFT_LABEL[s.turn.expect]) ?? "AI đang viết"} />}
    </div>
  );
}
