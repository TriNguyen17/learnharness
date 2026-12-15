import { ArrowLeft, ArrowRight, Loader2, Plus, Send } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Answer, Question, QuestionRole } from "../../../../shared/schemas";
import { cn } from "../../lib/cn";
import { radioStep } from "../../lib/keys";
import { parseChoice } from "../../voice";
import { InlineMarkdown } from "../Markdown";
import { Button } from "../ui/button";
import { Textarea } from "../ui/field";
import { MicButton } from "./Voice";
import { useStoredState } from "../../lib/stored";
import { Slider } from "../ui/slider";
import { confidenceColor } from "../../sessionView";

type Draft = { choiceIndex: number | null; dontKnow: boolean; text: string; confidence: number | null; thinking: string; readingNotes: string; myQuestions: string };
const EMPTY: Draft = { choiceIndex: null, dontKnow: false, text: "", confidence: null, thinking: "", readingNotes: "", myQuestions: "" };
const LETTER = "ABCDEF";

export const ROLE_LABEL: Record<QuestionRole, string> = {
  profile: "Câu hỏi về bạn", probe: "Đo hiểu biết", predict: "Đoán trước khi học", check: "Kiểm tra nhanh", explain_back: "Tổng kết",
};

const appendText = (old: string, add: string) => (old.trim() ? `${old.trimEnd()} ${add}` : add);

/** Thanh "Độ tự tin" như video: màu đổi theo giá trị (hổ phách khi chưa chắc, xanh khi chắc), % bên phải. */
function ConfidenceSlider({ value, onChange }: { value: number | null; onChange: (v: number) => void }) {
  const color = confidenceColor(value);
  return (
    <div className="flex items-center gap-3">
      <span className="label-caption shrink-0">Độ tự tin</span>
      <Slider aria-label="Độ tự tin" min={0} max={100} step={5} value={[value ?? 50]} onValueChange={([v]) => onChange(v)}
        className={cn("flex-1 cursor-pointer [&_[data-slot=slider-range]]:bg-(--conf) [&_[data-slot=slider-thumb]]:border-(--conf)", value === null && "opacity-40")}
        style={{ "--conf": color } as React.CSSProperties} />
      <span className="tabular w-16 text-right text-[12px] whitespace-nowrap" style={{ color: value === null ? undefined : color }}>{value === null ? "chưa chọn" : `${value}%`}</span>
    </div>
  );
}

/** Ô nhập có nhãn và nút mic. onEnter: Enter làm việc `enterHint` (gửi, sang câu tiếp…), Shift+Enter xuống dòng. */
function Field({ label, value, onChange, rows = 2, placeholder, onEnter, enterHint = "gửi" }: { label: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string; onEnter?: () => void; enterHint?: string }) {
  const id = useId();
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label htmlFor={id} className="label-caption">{label}</label>
        <MicButton onText={(t) => onChange(appendText(value, t))} />
      </div>
      <Textarea id={id} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="text-sm"
        onKeyDown={onEnter ? (e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } } : undefined} />
      {onEnter && <p className="mt-1 font-mono text-[10px] text-faint">↵ {enterHint} · ⇧↵ xuống dòng</p>}
    </div>
  );
}

/**
 * Ô nhập phụ (ghi chú khi đọc, câu hỏi của tôi): thu thành nút "＋" cho tới khi cần; bản nháp có nội dung thì mở sẵn. Đã mở
 * thì giữ mở, kể cả khi xóa hết chữ để viết lại.
 */
function Optional({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(() => !!value.trim());
  const box = useRef<HTMLDivElement>(null);
  if (open || value.trim()) return <div ref={box}>{children}</div>;
  return (
    <button type="button" onClick={() => { flushSync(() => setOpen(true)); box.current?.querySelector("textarea")?.focus(); }}
      className="-my-1 flex cursor-pointer items-center gap-1.5 self-start text-[13px] text-muted hover:text-text">
      <Plus className="size-3.5" />{label}
    </button>
  );
}

function QuestionCard({ q, role, d, set, onEnter, enterHint }: { q: Question; role: QuestionRole; d: Draft; set: (p: Partial<Draft>) => void; onEnter?: () => void; enterHint?: string }) {
  const isProfile = role === "profile";
  const [heard, setHeard] = useState<string | null>(null);
  const opts = q.options ?? [];
  const id = useId();
  // Lựa chọn tự dựng hoạt động như radio gốc: chỉ ô đang chọn (hoặc ô đầu) nhận Tab, phím mũi tên đi qua các ô và chọn luôn.
  const radios = useRef<(HTMLButtonElement | null)[]>([]);
  const count = opts.length + (isProfile ? 0 : 1);
  const current = d.dontKnow && !isProfile ? opts.length : d.choiceIndex ?? 0;
  const choose = (i: number) => set(i < opts.length ? { choiceIndex: i, dontKnow: false } : { dontKnow: true, choiceIndex: null, confidence: null });
  const onRadioKey = (e: React.KeyboardEvent, i: number) => {
    const next = radioStep(e.key, i, count);
    if (next === null) return;
    e.preventDefault();
    choose(next);
    radios.current[next]?.focus();
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <p id={`${id}-q`} className="flex-1 text-[17px] leading-relaxed font-medium"><InlineMarkdown>{q.prompt}</InlineMarkdown></p>
        {q.kind === "choice" && (
          <MicButton
            label="Trả lời bằng giọng (nói A, B, hai, ba… hoặc không biết)"
            onText={(t) => {
              const c = parseChoice(t, opts.length);
              if (c === null) return setHeard(t);
              setHeard(null);
              set(c === "dontKnow" ? { dontKnow: true, choiceIndex: null, confidence: null } : { choiceIndex: c, dontKnow: false });
            }}
          />
        )}
      </div>
      {heard && <p className="-mt-2 text-xs text-star">Nghe được "{heard}" nhưng chưa rõ bạn chọn câu nào. Thử nói lại, ví dụ "đáp án B".</p>}
      {q.kind === "choice" ? (
        <div role="radiogroup" aria-labelledby={`${id}-q`} className="grid gap-2">
          {opts.map((o, i) => {
            const sel = d.choiceIndex === i && !d.dontKnow;
            return (
              <button key={i} ref={(el) => { radios.current[i] = el; }} type="button" role="radio" aria-checked={sel} tabIndex={i === current ? 0 : -1}
                onClick={() => choose(i)} onKeyDown={(e) => onRadioKey(e, i)}
                className={cn("flex items-center gap-3 rounded-md border px-3.5 py-2.5 text-left transition-colors cursor-pointer", sel ? "border-bright/40 bg-raised" : "border-line bg-void/40 hover:border-line-strong")}>
                <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border font-mono text-[10.5px]", sel ? "border-bright bg-bright text-void" : "border-line-strong text-faint")}>{LETTER[i]}</span>
                <span className="text-[15px]"><InlineMarkdown>{o}</InlineMarkdown></span>
              </button>
            );
          })}
          {!isProfile && (
            <button ref={(el) => { radios.current[opts.length] = el; }} type="button" role="radio" aria-checked={d.dontKnow} tabIndex={current === opts.length ? 0 : -1}
              onClick={() => choose(opts.length)} onKeyDown={(e) => onRadioKey(e, opts.length)}
              className={cn("rounded-md border px-3.5 py-2 text-left font-mono text-[12px] transition-colors cursor-pointer", d.dontKnow ? "border-bright/40 bg-raised text-text" : "border-line text-faint hover:text-muted")}>
              Không biết
            </button>
          )}
        </div>
      ) : (
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor={`${id}-a`} className="text-xs text-muted">Câu trả lời của bạn</label>
            <MicButton onText={(t) => set({ text: appendText(d.text, t), dontKnow: false })} />
          </div>
          <Textarea id={`${id}-a`} rows={4} value={d.text} onChange={(e) => set({ text: e.target.value, dontKnow: false })} className="font-serif text-base" />
          {!isProfile && (
            <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={d.dontKnow} onChange={(e) => set(e.target.checked ? { dontKnow: true, confidence: null } : { dontKnow: false })} className="accent-[#8b9be8]" />
              Không biết
            </label>
          )}
        </div>
      )}
      {/* "Không biết" thì không có độ tự tin để so với kết quả. */}
      {!isProfile && !d.dontKnow && <ConfidenceSlider value={d.confidence} onChange={(v) => set({ confidence: v })} />}
      <Field label={isProfile ? "Kể thêm (không bắt buộc)" : "Suy nghĩ của bạn"} value={d.thinking} onChange={(v) => set({ thinking: v })} placeholder={isProfile ? undefined : "Vì sao chọn vậy? Nghĩ gì viết nấy."} onEnter={onEnter} enterHint={enterHint} />
      {(role === "check" || role === "predict" || role === "explain_back") && (
        <div className="flex flex-wrap gap-x-5 gap-y-4 [&>div]:basis-full">
          {role === "check" && (
            <Optional label="Ghi chú khi đọc" value={d.readingNotes}>
              <Field label="Suy nghĩ khi đọc bài giảng" value={d.readingNotes} onChange={(v) => set({ readingNotes: v })} placeholder="Chỗ nào làm bạn khựng lại, chỗ nào thấy lạ?" />
            </Optional>
          )}
          <Optional label="Tôi còn thắc mắc" value={d.myQuestions}>
            <Field label="Câu hỏi của tôi (mỗi dòng một câu)" value={d.myQuestions} onChange={(v) => set({ myQuestions: v })} rows={2} />
          </Optional>
        </div>
      )}
    </div>
  );
}

const toAnswer = (q: Question, d: Draft, text?: string): Answer => ({
  questionId: q.id,
  choiceIndex: q.kind === "choice" && !d.dontKnow ? d.choiceIndex : null,
  dontKnow: d.dontKnow,
  text: q.kind === "open" && !d.dontKnow ? (text ?? d.text).trim() || null : null,
  confidence: d.dontKnow ? null : d.confidence,
  thinking: d.thinking.trim(),
  readingNotes: d.readingNotes.trim() || null,
  myQuestions: d.myQuestions.split("\n").map((x) => x.trim()).filter(Boolean),
});

const draftKey = (questions: Question[]) => `lh.draft.q.${questions.map((q) => q.id).join(",")}`;
const isAnswered = (q: Question, d: Draft) => d.dontKnow || (q.kind === "choice" ? d.choiceIndex !== null : d.text.trim().length > 0);

/** Số câu đã trả lời mà chưa gửi (bản nháp còn lưu), để hỏi lại trước khi dừng lượt dò và bỏ cả bộ câu. */
export function unsentAnswers(questions: Question[]): number {
  try {
    const d = JSON.parse(sessionStorage.getItem(draftKey(questions)) ?? "{}") as Record<string, Draft>;
    return questions.filter((q) => d[q.id] && isAnswered(q, { ...EMPTY, ...d[q.id] })).length;
  } catch {
    return 0;
  }
}

/** onSubmit trả true khi server đã nhận: lúc đó mới xóa bản nháp. */
export function QuestionDock({ role, questions, onSubmit, busy, label }: { role: QuestionRole; questions: Question[]; onSubmit: (a: Answer[]) => Promise<boolean>; busy: boolean; label?: string }) {
  const key = questions.map((q) => q.id).join(",");
  // Bản nháp lưu theo bộ câu hỏi: lỡ rời trang vẫn còn; tới câu hỏi mới thì bản cũ được xóa.
  const [drafts, setDrafts, clearDrafts] = useStoredState<Record<string, Draft>>(draftKey(questions), {});
  const get = (id: string) => drafts[id] ?? EMPTY;
  const answered = (q: Question) => isAnswered(q, get(q.id));
  const ready = questions.every(answered);
  // Nhiều câu một lượt thì hiện từng câu một (như video): nút gửi luôn ở gần, đáp án tạm vẫn lưu theo từng câu.
  const [at, setAt] = useState(0);
  useEffect(() => setAt(0), [key]);
  // Đổi câu bằng nút thì đưa focus vào câu mới (sau khi nó đã hiện), để người dùng bàn phím không rơi về đầu trang.
  const cards = useRef<(HTMLDivElement | null)[]>([]);
  const move = (n: number) => { flushSync(() => setAt(n)); cards.current[n]?.focus(); };
  const i = Math.min(at, questions.length - 1);
  const q = questions[i];
  if (!q) return null;
  const last = i === questions.length - 1;
  const submit = async () => {
    if (!ready || busy) return;
    if (await onSubmit(questions.map((x) => toAnswer(x, get(x.id))))) clearDrafts();
  };
  const next = () => { if (answered(q)) move(i + 1); };
  return (
    <div className="flex flex-col gap-6">
      <p className="label-caption text-muted">{label ?? ROLE_LABEL[role]}{questions.length > 1 ? ` · Câu ${i + 1} / ${questions.length}` : ""}</p>
      {/* Mọi câu đều nằm trên trang, chỉ ẩn câu không xem: micro đang nghe ở một câu vẫn ghi đúng vào câu đó khi đã chuyển câu.
          Đang gửi thì khóa cả bộ câu: sửa lúc này sẽ không được gửi, rồi bị xóa cùng bản nháp. */}
      <div inert={busy}>
        {questions.map((x, n) => (
          <div key={x.id} ref={(el) => { cards.current[n] = el; }} hidden={n !== i} role="group" aria-label={`Câu ${n + 1} / ${questions.length}`} tabIndex={-1} className="outline-none">
            <QuestionCard q={x} role={role} d={get(x.id)} set={(p) => setDrafts((all) => ({ ...all, [x.id]: { ...(all[x.id] ?? EMPTY), ...p } }))}
              onEnter={() => (last ? void submit() : next())} enterHint={last ? "gửi" : "câu tiếp theo"} />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2">
        {i > 0 && <Button variant="ghost" disabled={busy} onClick={() => move(i - 1)}><ArrowLeft />Câu trước</Button>}
        <span className="flex-1" />
        {last ? (
          <Button variant="primary" disabled={!ready || busy} onClick={() => void submit()}>
            {busy ? <Loader2 className="animate-spin" /> : <Send />}
            Gửi câu trả lời
          </Button>
        ) : (
          <Button variant="primary" disabled={!answered(q) || busy} onClick={next}>Câu tiếp theo<ArrowRight /></Button>
        )}
      </div>
    </div>
  );
}

/** Tự tổng kết cuối buổi: giải thích lại kiểu Feynman, 3 điều rút ra và 3 bước tiếp, phần nào hiện tùy công tắc trong Cài đặt. */
export function WrapupForm({ question, parts, onSubmit, busy }: {
  question: Question; parts: { explain: boolean; reflect: boolean }; onSubmit: (a: Answer[]) => Promise<boolean>; busy: boolean;
}) {
  // Câu tổng kết được hỏi lúc còn bật ít nhất một phần. Nếu sau đó người học tắt cả hai, vẫn hiện đủ để gửi được.
  const show = parts.explain || parts.reflect ? parts : { explain: true, reflect: true };
  const k = `lh.draft.wrap.${question.id}`;
  const [explain, setExplain, clearExplain] = useStoredState(`${k}.explain`, "");
  const [lessons, setLessons, clearLessons] = useStoredState(`${k}.lessons`, "");
  const [next, setNext, clearNext] = useStoredState(`${k}.next`, "");
  const [confidence, setConfidence, clearConfidence] = useStoredState<number | null>(`${k}.confidence`, null);
  const [myQuestions, setMyQuestions, clearQuestions] = useStoredState(`${k}.questions`, "");
  const submit = async () => {
    if (!(await onSubmit([toAnswer(question, { ...EMPTY, text, confidence, myQuestions })]))) return;
    for (const clear of [clearExplain, clearLessons, clearNext, clearConfidence, clearQuestions]) clear();
  };
  const text = useMemo(() => [
    show.explain ? `## Giải thích lại\n${explain.trim()}` : "",
    show.reflect ? `## 3 điều rút ra\n${lessons.trim()}\n\n## 3 bước tiếp theo\n${next.trim()}` : "",
  ].filter(Boolean).join("\n\n"), [show.explain, show.reflect, explain, lessons, next]);
  // Có phần giải thích lại thì phải viết nó; chỉ có 3 điều rút ra và 3 bước tiếp thì cần ít nhất một ô.
  const ready = show.explain ? !!explain.trim() : !!(lessons.trim() || next.trim());
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="text-sm font-medium text-star">Tổng kết</p>
        <p className="mt-1.5 text-[17px] leading-relaxed font-medium"><InlineMarkdown>{question.prompt}</InlineMarkdown></p>
      </div>
      {show.explain && <Field label="Giải thích lại bằng lời của bạn, như cho một người chưa học" value={explain} onChange={setExplain} rows={6} />}
      {show.reflect && (
        <div className="grid grid-cols-2 gap-4">
          <Field label="3 điều rút ra" value={lessons} onChange={setLessons} rows={4} placeholder={"1.\n2.\n3."} />
          <Field label="3 bước tiếp theo" value={next} onChange={setNext} rows={4} placeholder={"1.\n2.\n3."} />
        </div>
      )}
      <ConfidenceSlider value={confidence} onChange={setConfidence} />
      <Field label="Câu hỏi của tôi (mỗi dòng một câu)" value={myQuestions} onChange={setMyQuestions} />
      <div className="flex justify-end">
        <Button variant="primary" size="lg" disabled={!ready || busy} onClick={() => void submit()}>
          {busy ? <Loader2 className="animate-spin" /> : <Send />}
          Gửi tổng kết
        </Button>
      </div>
    </div>
  );
}
