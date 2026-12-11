import { Loader2, Send } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Answer, Question, QuestionRole } from "../../../../shared/schemas";
import { cn } from "../../lib/cn";
import { parseChoice } from "../../voice";
import { InlineMarkdown } from "../Markdown";
import { Button } from "../ui/button";
import { Textarea } from "../ui/field";
import { MicButton } from "./Voice";
import { useStoredState } from "../../lib/stored";

type Draft = { choiceIndex: number | null; dontKnow: boolean; text: string; confidence: number | null; thinking: string; readingNotes: string; myQuestions: string };
const EMPTY: Draft = { choiceIndex: null, dontKnow: false, text: "", confidence: null, thinking: "", readingNotes: "", myQuestions: "" };
const LETTER = "ABCDEF";

export const ROLE_LABEL: Record<QuestionRole, string> = {
  profile: "Câu hỏi về bạn", probe: "Đo hiểu biết", predict: "Đoán trước khi học", check: "Kiểm tra nhanh", explain_back: "Tổng kết",
};

const appendText = (old: string, add: string) => (old.trim() ? `${old.trimEnd()} ${add}` : add);

function ConfidenceSlider({ value, onChange }: { value: number | null; onChange: (v: number) => void }) {
  return (
    <div className="flex items-center gap-3">
      <span className="shrink-0 text-xs whitespace-nowrap text-muted">Bạn chắc bao nhiêu?</span>
      <input type="range" min={0} max={100} step={10} value={value ?? 50} onChange={(e) => onChange(Number(e.target.value))} aria-label="Độ tự tin" className={cn("h-1.5 flex-1 cursor-pointer accent-[#8b9be8]", value === null && "opacity-40")} />
      <span className={cn("w-20 text-right text-sm whitespace-nowrap tabular-nums", value === null ? "text-muted" : "font-semibold text-nebula")}>{value === null ? "chưa chọn" : `${value}%`}</span>
    </div>
  );
}

function Field({ label, value, onChange, rows = 2, placeholder }: { label: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-xs text-muted">{label}</span>
        <MicButton onText={(t) => onChange(appendText(value, t))} />
      </div>
      <Textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="text-sm" />
    </div>
  );
}

function QuestionCard({ q, role, d, set }: { q: Question; role: QuestionRole; d: Draft; set: (p: Partial<Draft>) => void }) {
  const isProfile = role === "profile";
  const [heard, setHeard] = useState<string | null>(null);
  const opts = q.options ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <p className="flex-1 text-[17px] leading-relaxed font-medium"><InlineMarkdown>{q.prompt}</InlineMarkdown></p>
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
        <div role="radiogroup" className="grid gap-2">
          {opts.map((o, i) => {
            const sel = d.choiceIndex === i && !d.dontKnow;
            return (
              <button key={i} type="button" role="radio" aria-checked={sel} onClick={() => set({ choiceIndex: i, dontKnow: false })}
                className={cn("flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer", sel ? "border-star/70 bg-star-dim" : "border-line bg-void/40 hover:border-muted")}>
                <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold", sel ? "border-star bg-star text-void" : "border-line text-muted")}>{LETTER[i]}</span>
                <span className="text-[15px]"><InlineMarkdown>{o}</InlineMarkdown></span>
              </button>
            );
          })}
          {!isProfile && (
            <button type="button" role="radio" aria-checked={d.dontKnow} onClick={() => set({ dontKnow: true, choiceIndex: null, confidence: null })}
              className={cn("rounded-xl border border-dashed px-4 py-2.5 text-left text-sm transition-colors cursor-pointer", d.dontKnow ? "border-muted bg-raised text-text" : "border-line text-muted hover:text-text")}>
              Không biết
            </button>
          )}
        </div>
      ) : (
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs text-muted">Câu trả lời của bạn</span>
            <MicButton onText={(t) => set({ text: appendText(d.text, t), dontKnow: false })} />
          </div>
          <Textarea rows={4} value={d.text} onChange={(e) => set({ text: e.target.value, dontKnow: false })} className="font-serif text-base" />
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
      <Field label={isProfile ? "Kể thêm (không bắt buộc)" : "Suy nghĩ của bạn (gõ thoải mái)"} value={d.thinking} onChange={(v) => set({ thinking: v })} />
      {role === "check" && <Field label="Suy nghĩ khi đọc bài giảng" value={d.readingNotes} onChange={(v) => set({ readingNotes: v })} placeholder="Chỗ nào làm bạn khựng lại, chỗ nào thấy lạ?" />}
      {(role === "predict" || role === "check" || role === "explain_back") && (
        <Field label="Câu hỏi của tôi (mỗi dòng một câu)" value={d.myQuestions} onChange={(v) => set({ myQuestions: v })} rows={2} />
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

/** onSubmit trả true khi server đã nhận: lúc đó mới xóa bản nháp. */
export function QuestionDock({ role, questions, onSubmit, busy }: { role: QuestionRole; questions: Question[]; onSubmit: (a: Answer[]) => Promise<boolean>; busy: boolean }) {
  const key = questions.map((q) => q.id).join(",");
  // Bản nháp lưu theo bộ câu hỏi: lỡ rời trang vẫn còn; tới câu hỏi mới thì bản cũ được xóa.
  const [drafts, setDrafts, clearDrafts] = useStoredState<Record<string, Draft>>(`lh.draft.q.${key}`, {});
  const get = (id: string) => drafts[id] ?? EMPTY;
  const ready = questions.every((q) => {
    const d = get(q.id);
    return d.dontKnow || (q.kind === "choice" ? d.choiceIndex !== null : d.text.trim().length > 0);
  });
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm font-medium text-star">{ROLE_LABEL[role]}{questions.length > 1 ? ` · ${questions.length} câu` : ""}</p>
      {questions.map((q, i) => (
        <div key={q.id} className={cn(i > 0 && "border-t border-line pt-6")}>
          <QuestionCard q={q} role={role} d={get(q.id)} set={(p) => setDrafts((all) => ({ ...all, [q.id]: { ...(all[q.id] ?? EMPTY), ...p } }))} />
        </div>
      ))}
      <div className="flex justify-end">
        <Button variant="primary" size="lg" disabled={!ready || busy} onClick={async () => { if (await onSubmit(questions.map((q) => toAnswer(q, get(q.id))))) clearDrafts(); }}>
          {busy ? <Loader2 className="animate-spin" /> : <Send />}
          Gửi câu trả lời
        </Button>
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
