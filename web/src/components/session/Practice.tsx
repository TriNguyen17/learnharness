import { Dumbbell, Eye, Flag, Lightbulb, Loader2, Send, SkipForward } from "lucide-react";
import { useEffect, useState } from "react";
import { LEVEL_LABEL, level, type Claim } from "../../../../shared/graph";
import type { LearnerInput, Session } from "../../../../shared/schemas";
import { api } from "../../api";
import { useDropTarget } from "../../drop";
import { cn } from "../../lib/cn";
import { InlineMarkdown } from "../Markdown";
import { Button } from "../ui/button";
import { Textarea } from "../ui/field";
import { MicButton } from "./Voice";
import { askConfirm } from "../ConfirmDialog";
import { useStoredState } from "../../lib/stored";
import { exerciseTried } from "../../sessionView";
import { SidePanel } from "./SidePanel";

/** Số ảnh bài làm chép vào ô suy nghĩ mỗi lần thả. */
const MAX_PHOTOS = 3;

export const EXERCISE_KIND = { apply: "Vận dụng", find_bug: "Tìm lỗi", counterexample: "Phá khái niệm", reinvent: "Phát minh lại" } as const;

/** Khung nộp suy nghĩ của buổi luyện: gửi từng đoạn, xin gợi ý, xem lời giải, sang bài khác, kết thúc. */
export function PracticeDock({ s, send, busy }: { s: Session; send: (i: LearnerInput) => Promise<boolean>; busy: boolean }) {
  const current = s.events.findLast((e) => e.type === "exercise")?.id;
  const exerciseId = current ?? "none";
  // Bài đang viết lưu theo bài luyện: lỡ bấm sang trang khác vẫn còn.
  const [text, setText, clearText] = useStoredState(`lh.draft.practice.${s.id}.${exerciseId}`, "");
  // Số lần thả ảnh đang chép: thả ảnh B trong lúc ảnh A còn chép thì xong A chưa mở lại nút gửi.
  const [readingCount, setReadingCount] = useState(0);
  const reading = readingCount > 0;
  const [error, setError] = useState<string | null>(null);
  const last = s.events.findLast((e) => e.type === "exercise" || e.type === "coach");
  const finished = last?.type === "coach" && (last.verdict === "solved" || last.verdict === "gave_up");
  const submit = async (wantHint: boolean) => {
    // Chỉ xóa ô khi đã gửi được: lỗi 409/mất mạng thì bài viết vẫn còn nguyên.
    if (await send({ type: "practice_attempt", text, wantHint, exerciseId: current })) clearText();
  };
  // Thả ảnh bài làm viết tay: AI chép thành chữ rồi chèn vào ô suy nghĩ.
  useDropTarget(finished ? null : {
    label: "Thả ảnh hoặc file bài làm để chép vào ô suy nghĩ",
    owner: `practice:${s.id}:${exerciseId}`,
    limit: MAX_PHOTOS,
    onFiles: (files) => void (async () => {
      setReadingCount((n) => n + 1);
      setError(null);
      try {
        for (const f of files.slice(0, MAX_PHOTOS)) {
          const { text: t } = await api.transcribe(f);
          setText((old) => (old ? `${old}\n\n${t}` : t));
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setReadingCount((n) => n - 1);
      }
    })(),
  });

  if (finished) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-line bg-surface p-5">
        <p className="flex-1 text-[13.5px] text-muted">{last.verdict === "solved" ? "Giải được rồi. Làm tiếp một bài khó hơn?" : "Đọc kỹ lời giải ở trên, rồi thử một bài tương tự."}</p>
        <Button disabled={busy} onClick={() => send({ type: "practice_end", exerciseId: current })}><Flag />Kết thúc buổi luyện</Button>
        <Button variant="primary" disabled={busy} onClick={() => send({ type: "practice_next", exerciseId: current })}><SkipForward />Bài tiếp theo</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line-strong bg-surface p-5">
      <div className="flex items-center gap-2"><Dumbbell className="size-3.5 text-faint" /><span className="label-caption">Bài luyện · suy nghĩ của bạn</span><span className="text-[12px] text-faint">gửi từng đoạn; AI chỉ gợi ý khi cần</span></div>
      <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Làm ở đây, nghĩ thành lời… (thả ảnh bài làm viết tay vào đây để chép thành chữ)"
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim() && !busy && !reading) void submit(false); } }} />
      <p className="-mt-2 font-mono text-[10px] text-faint">↵ gửi · ⇧↵ xuống dòng</p>
      {reading && <p className="flex items-center gap-2 text-xs text-muted"><Loader2 className="size-3.5 animate-spin" />Claude đang chép bài làm…</p>}
      {error && <p className="text-xs text-bad">{error}</p>}
      <div className="flex items-center gap-2">
        <MicButton onText={(t) => setText((old) => (old ? `${old} ${t}` : t))} disabled={busy} />
        <span className="flex-1" />
        <Button variant="ghost" size="sm" disabled={busy || reading} onClick={async () => { if (await askConfirm("Xem lời giải? Bài này sẽ tính là chưa giải được.", { confirmLabel: "Xem lời giải" })) void send({ type: "practice_solution", exerciseId: current }); }}><Eye />Xem lời giải</Button>
        <Button size="sm" disabled={busy || reading} onClick={() => submit(true)}><Lightbulb />Xin gợi ý</Button>
        <Button variant="primary" disabled={busy || reading || !text.trim()} onClick={() => submit(false)}><Send />Gửi suy nghĩ</Button>
      </div>
    </div>
  );
}

/** Cột phải của buổi luyện: level, số bài giải được và các mệnh đề đang luyện. */
export function PracticePanel({ s }: { s: Session }) {
  const [claims, setClaims] = useState<Claim[]>([]);
  const ids = s.practice?.claimIds.join(",") ?? "";
  // Tải lại sau mỗi lượt chấm để thấy mức hiểu trong đồ thị thay đổi, kể cả khi xem lời giải (không tăng số lần nộp hay số bài giải được).
  const graded = s.events.filter((e) => e.type === "coach").length;
  useEffect(() => {
    api.graph().then((g) => setClaims(g.claims.filter((c) => ids.split(",").includes(c.id)))).catch(() => {});
  }, [ids, graded]);
  const p = s.practice;
  const exercise = s.events.findLast((e) => e.type === "exercise");
  const tried = !exercise || exerciseTried(s.events, exercise.id);
  if (!p) return null;
  return (
    <SidePanel label="số liệu buổi luyện">
      <section className="border-b border-line px-5 py-4">
        <h3 className="label-caption mb-3">Độ khó</h3>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => <span key={n} className={cn("h-1.5 flex-1 rounded-full", n <= p.level ? "bg-star" : "bg-raised")} />)}
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          {([["Giải được", p.solved], ["Lần nộp", p.attempts], ["Gợi ý", p.hintsUsed]] as const).map(([l, v]) => (
            <div key={l} className="rounded-md border border-line py-2"><p className="tabular text-[18px] text-bright">{v}</p><p className="text-[11px] text-muted">{l}</p></div>
          ))}
        </div>
      </section>
      <section className="px-5 py-4">
        <h3 className="label-caption mb-2.5">Đang luyện</h3>
        {!tried ? <p className="text-[12.5px] text-muted">Ẩn cho tới khi bạn thử bài này lần đầu: biết trước kiến thức cần dùng là đã được gợi ý mất một nửa.</p> : <ul className="flex flex-col gap-2">
          {claims.map((c) => (
            <li key={c.id}>
              <a href={`#/graph?c=${c.id}`} className="block rounded-md px-2 py-1.5 text-[13px] hover:bg-raised">
                <InlineMarkdown>{c.text}</InlineMarkdown>
                <span className="mt-0.5 block text-[11px] text-muted">{LEVEL_LABEL[level(c)]}{c.evidence.total ? `, đúng ${c.evidence.correct}/${c.evidence.total}` : ""}</span>
              </a>
            </li>
          ))}
        </ul>}
      </section>
    </SidePanel>
  );
}
