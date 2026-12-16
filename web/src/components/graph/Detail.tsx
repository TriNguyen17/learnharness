import { ArrowRight, BookOpen, Dumbbell, Layers3, NotebookPen } from "lucide-react";
import { useState } from "react";
import { LEVEL_LABEL, byTime, conclusionsOf, inferencesOf, level, mastery, type Claim, type EvidenceEntry, type GraphData } from "../../../../shared/graph";
import { api } from "@/api";
import { CardEditor } from "@/components/CardEditor";
import { ErrorNote } from "@/components/ErrorNote";
import { InlineMarkdown } from "@/components/Markdown";
import { SubjectDot } from "@/components/SubjectDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { libraryChanged } from "@/library";
import { relTime } from "@/labels";
import { cn } from "@/lib/cn";
import { go } from "@/router";

const KIND = { concept: "Khái niệm", fact: "Điều cần nhớ", procedure: "Cách làm" } as const;
// "Ôn lại": lần nhớ lại sau khi học (ôn thẻ; bằng chứng cũ có cả câu kiểm tra trong buổi ôn). Câu kiểm tra ngay sau bài giảng
// lại trong buổi ôn nay ghi là "check".
const SOURCE: Record<EvidenceEntry["source"], string> = { check: "Câu kiểm tra", practice: "Bài luyện", review: "Ôn lại" };
const RESULT: Record<EvidenceEntry["result"], { label: string; dot: string }> = {
  correct: { label: "đúng", dot: "bg-good" }, partial: { label: "đúng một phần", dot: "bg-star" }, incorrect: { label: "sai", dot: "bg-bad" },
};
const SHOWN = 8;

/** Các lần kiểm tra mệnh đề, mới nhất trước: nguồn, kết quả, số gợi ý đã dùng, chỗ hiểu sai. Giải thích nhãn mức hiểu. */
function History({ log }: { log: EvidenceEntry[] }) {
  const [all, setAll] = useState(false);
  if (!log.length) return null;
  const items = byTime(log).reverse();
  return (
    <div>
      <p className="label-caption mb-1.5">Các lần kiểm tra</p>
      <ul className="flex flex-col gap-1">
        {(all ? items : items.slice(0, SHOWN)).map((e, i) => (
          <li key={`${e.at}-${i}`} className="px-2 py-1 text-[13px]">
            <div className="flex items-center gap-2">
              <span className={cn("size-1.5 shrink-0 rounded-full", RESULT[e.result].dot)} />
              <span className="min-w-0 flex-1 text-text">{SOURCE[e.source]} · {RESULT[e.result].label}{e.hintsUsed ? ` · dùng ${e.hintsUsed} gợi ý` : ""}</span>
              <span className="shrink-0 text-xs text-muted" title={new Date(e.at).toLocaleString("vi-VN")}>{relTime(e.at)}</span>
            </div>
            {e.mistake && <p className="mt-0.5 pl-3.5 text-xs text-muted">Chỗ hiểu sai: <InlineMarkdown>{e.mistake}</InlineMarkdown></p>}
          </li>
        ))}
      </ul>
      {items.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="mt-1 cursor-pointer px-2 text-xs text-muted hover:text-star">
          {all ? "Thu gọn" : `Xem cả ${items.length} lần`}
        </button>
      )}
    </div>
  );
}

/** Khung chi tiết của một mệnh đề: tiền đề theo từng bước suy luận, mệnh đề nó dẫn tới, nguồn, luyện và viết thẻ. */
export function Detail({ c, g, onPick, sessions, colorOf, subjectName, vault }: {
  c: Claim; g: GraphData; onPick: (id: string) => void; vault: string | null;
  sessions: Map<string, string>; colorOf: (c: Claim) => string; subjectName: (id: string | null) => string | null;
}) {
  const byId = new Map(g.claims.map((x) => [x.id, x]));
  // Mỗi bước suy luận dẫn tới mệnh đề này là một nhóm tiền đề; bước nhiều tiền đề cần cả nhóm cùng lúc.
  const steps = inferencesOf(g.edges.filter((e) => e.to === c.id)).map((x) => x.premises.map((id) => byId.get(id)).filter((k): k is Claim => !!k)).filter((xs) => xs.length);
  const post = conclusionsOf(g.edges, c.id).map((id) => byId.get(id)).filter((x): x is Claim => !!x);
  const m = mastery(c);
  const [writing, setWriting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const List = ({ title, items }: { title: string; items: Claim[] }) => items.length ? (
    <div>
      {title && <p className="label-caption mb-1.5">{title}</p>}
      <ul className="flex flex-col gap-1">
        {items.map((x) => (
          <li key={x.id}>
            <button type="button" onClick={() => onPick(x.id)} className="flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-text hover:bg-raised">
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full" style={{ background: colorOf(x) }} />
              <InlineMarkdown>{x.text}</InlineMarkdown>
            </button>
          </li>
        ))}
      </ul>
    </div>
  ) : null;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <Badge>{KIND[c.kind]}</Badge>
          <Badge tone={m === "solid" ? "good" : m === "shaky" ? "star" : "neutral"}>{LEVEL_LABEL[level(c)]}{c.evidence.total ? ` ${c.evidence.correct}/${c.evidence.total}` : ""}</Badge>
          {subjectName(c.subjectId) && <span className="flex items-center gap-1.5 text-xs text-muted"><SubjectDot color={colorOf(c)} />{subjectName(c.subjectId)}</span>}
        </div>
        <p className="font-serif text-[16px] leading-relaxed text-bright"><InlineMarkdown>{c.text}</InlineMarkdown></p>
        {c.userNote && (
          <div className="mt-3 rounded-md border border-line bg-raised/40 px-3 py-2">
            <p className="mb-1 text-[11px] font-medium text-muted">Ghi chú của bạn (từ Obsidian)</p>
            <p className="whitespace-pre-wrap text-[13px] text-text">{c.userNote}</p>
          </div>
        )}
      </div>
      <ErrorNote message={err} />
      <div className="flex gap-2">
        <Button variant="primary" size="sm" onClick={async () => { try { go(`/s/${(await api.practice({ claimIds: [c.id] })).id}`); } catch (e) { setErr((e as Error).message); } }}><Dumbbell />Luyện mệnh đề này</Button>
        <Button size="sm" onClick={() => setWriting(true)}><Layers3 />Viết thẻ</Button>
      </div>
      <CardEditor open={writing} seed={{ claimId: c.id, claimText: c.text, subjectId: c.subjectId }} onClose={() => setWriting(false)} onSaved={(_, current) => { if (current) setWriting(false); libraryChanged(); }} />
      {steps.length > 0 && (
        <div>
          <p className="label-caption mb-1.5">Tiền đề (cần hiểu trước)</p>
          <div className="flex flex-col gap-2">
            {steps.map((xs, i) => (
              <div key={i} className={cn(xs.length > 1 && "rounded-md border border-line px-1 py-1")}>
                {xs.length > 1 && <p className="px-2 pb-0.5 text-[11px] text-star">cần cả {xs.length} cùng lúc (∧)</p>}
                <List title="" items={xs} />
              </div>
            ))}
          </div>
        </div>
      )}
      <List title="Dẫn tới" items={post} />
      <History key={c.id} log={c.evidence.log ?? []} />
      <div>
        <p className="label-caption mb-1.5">Nguồn</p>
        <ul className="flex flex-col gap-1">
          {c.sources.map((s, i) => s.note ? (
            <li key={`note-${s.note}-${i}`}>
              <a href={vault ? `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(s.note)}` : undefined} className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-text hover:bg-raised">
                <NotebookPen className="size-3.5 shrink-0 text-faint" />
                <span className="min-w-0 flex-1 truncate">Ghi chú: {s.note}</span>
                {vault && <span className="flex items-center gap-1 text-xs text-muted group-hover:text-star">Mở trong Obsidian<ArrowRight className="size-3" /></span>}
              </a>
            </li>
          ) : s.sessionId && (
            <li key={`${s.sessionId}-${i}`}>
              <a href={`#/s/${s.sessionId}${s.eventId ? `?e=${s.eventId}` : ""}`} className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-text hover:bg-raised">
                <BookOpen className="size-3.5 shrink-0 text-faint" />
                <span className="min-w-0 flex-1 truncate">{sessions.get(s.sessionId!) ?? "Buổi học đã xóa"}</span>
                <span className="flex items-center gap-1 text-xs text-muted group-hover:text-star">{s.eventId ? "Mở đoạn đã học" : "Mở buổi"}<ArrowRight className="size-3" /></span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
