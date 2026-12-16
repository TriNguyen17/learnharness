import { Layers3, Pencil, Play, Plus, Search, Shuffle, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Card } from "../../../server/store/cards";
import { LEVEL_LABEL, level, mastery, type Claim } from "../../../shared/graph";
import { fold } from "../../../shared/subjects";
import { api } from "../api";
import { CardEditor } from "../components/CardEditor";
import { ErrorNote } from "../components/ErrorNote";
import { InlineMarkdown } from "../components/Markdown";
import { PageHeader } from "../components/PageHeader";
import { SubjectDot } from "../components/SubjectDialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card as Panel, CardHeader, CardTitle } from "../components/ui/card";
import { Input, Select } from "../components/ui/field";
import { dueLabel } from "../labels";
import { libraryChanged, useLibrary } from "../library";
import { go } from "../router";
import { askConfirm } from "../components/ConfirmDialog";

type Editing = { card?: Card; seed?: { claimId?: string; claimText?: string; sessionId?: string | null; subjectId?: string | null } } | null;

/** Thẻ ôn tự viết: danh sách, gợi ý mệnh đề nên viết thẻ, và lối vào phần ôn. */
export function CardsPage({ sessionId }: { sessionId: string | null }) {
  const { subjects, sessions } = useLibrary();
  const [cards, setCards] = useState<Card[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [q, setQ] = useState("");
  const [subject, setSubject] = useState("");
  const [editing, setEditing] = useState<Editing>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => {
    api.cards().then(setCards).catch((e) => setError((e as Error).message));
    api.graph().then((g) => setClaims(g.claims)).catch(() => {});
  };
  useEffect(reload, []);

  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const now = Date.now();
  const due = cards.filter((c) => Date.parse(c.srs.due) <= now).length;
  const shown = cards
    .filter((c) => !subject || c.subjectId === subject)
    .filter((c) => !q.trim() || fold(`${c.front} ${c.back}`).includes(fold(q)))
    .sort((a, b) => a.srs.due.localeCompare(b.srs.due));
  // Gợi ý: mệnh đề của buổi vừa học (nếu mở từ buổi học), hoặc mệnh đề còn yếu, chưa có thẻ.
  const suggestions = useMemo(() => {
    const has = new Set(cards.map((c) => c.claimId));
    const pool = sessionId ? claims.filter((c) => c.sources.some((s) => s.sessionId === sessionId)) : claims.filter((c) => mastery(c) !== "solid");
    return pool.filter((c) => !has.has(c.id)).slice(0, 8);
  }, [claims, cards, sessionId]);
  const sessionTitle = sessionId ? sessions.find((s) => s.id === sessionId)?.title : null;

  return (
    <div className="pb-14">
      <PageHeader
        title="Thẻ ôn"
        sub="Thẻ do chính bạn viết, xếp lịch ôn bằng FSRS: nhớ tốt thì lâu mới hỏi lại, quên thì hỏi sớm. AI chỉ góp ý khi bạn nhờ."
        actions={
          <div className="flex gap-2">
            <Button title="Luyện bài trộn từ nhiều môn: khó hơn lúc luyện nhưng nhớ lâu hơn (Rohrer)" onClick={async () => { try { go(`/s/${(await api.practice({ interleave: true })).id}`); } catch (e) { setError((e as Error).message); } }}><Shuffle />Luyện xen kẽ</Button>
            <Button onClick={() => setEditing({})}><Plus />Viết thẻ</Button>
            <Button variant="primary" disabled={!due} onClick={() => go("/review")}><Play />Ôn ngay{due ? ` (${due})` : ""}</Button>
          </div>
        }
      />
      <div className="mx-auto flex max-w-[1240px] flex-col gap-5 px-10 py-7">
        <ErrorNote message={error} />
        {suggestions.length > 0 && (
          <Panel>
            <CardHeader icon={<Pencil />} meta={sessionTitle ? `Từ buổi: ${sessionTitle}` : "Mệnh đề còn yếu, chưa có thẻ"}><CardTitle>Nên viết thẻ cho</CardTitle></CardHeader>
            <ul className="divide-y divide-line">
              {suggestions.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-5 py-3 text-[13.5px]">
                  <span className="min-w-0 flex-1"><InlineMarkdown>{c.text}</InlineMarkdown></span>
                  <span className="text-xs text-muted">{LEVEL_LABEL[level(c)]}</span>
                  <Button size="sm" onClick={() => setEditing({ seed: { claimId: c.id, claimText: c.text, sessionId, subjectId: c.subjectId } })}><Pencil />Viết thẻ</Button>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        <Panel>
          <CardHeader icon={<Layers3 />} meta={<><span className="tabular text-text">{cards.length}</span> thẻ, <span className="tabular text-text">{due}</span> đến hạn</>}>
            <div className="flex items-center gap-3">
              <CardTitle>Tất cả thẻ</CardTitle>
              <div className="relative w-64">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
                <Input aria-label="Tìm thẻ" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm thẻ" className="h-8 pl-8 text-[13px]" />
              </div>
              <Select aria-label="Lọc theo môn" className="h-8 w-44 text-xs" value={subject} onChange={(e) => setSubject(e.target.value)}>
                <option value="">Mọi môn</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
          </CardHeader>
          {shown.length === 0 ? (
            <p className="px-5 py-10 text-center text-[13px] text-muted">{cards.length ? "Không có thẻ nào khớp." : "Chưa có thẻ nào. Viết thẻ cho một mệnh đề ở trên, hoặc từ màn Đồ thị tri thức."}</p>
          ) : (
            <ul className="divide-y divide-line">
              {shown.map((c) => {
                const sub = c.subjectId ? subjectById.get(c.subjectId) : undefined;
                return (
                  <li key={c.id} className="group flex items-start gap-4 px-5 py-3.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] text-bright"><InlineMarkdown>{c.front}</InlineMarkdown></p>
                      <p className="mt-0.5 truncate text-xs text-muted">{c.back}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-xs text-muted">
                      {c.kind === "reinvent" && <Badge tone="nebula">phát minh lại</Badge>}
                      {sub && <span className="flex items-center gap-1.5"><SubjectDot color={sub.color} />{sub.name}</span>}
                      <span className={Date.parse(c.srs.due) <= now ? "text-star" : ""}>{Date.parse(c.srs.due) <= now ? "đến hạn" : dueLabel(c.srs.due)}</span>
                      <button type="button" aria-label="Sửa thẻ" onClick={() => setEditing({ card: c })} className="cursor-pointer rounded p-1 opacity-0 group-hover:opacity-100 hover:bg-raised hover:text-text focus-visible:opacity-100"><Pencil className="size-3.5" /></button>
                      <button type="button" aria-label="Xóa thẻ" onClick={async () => { if (await askConfirm("Xóa thẻ này?", { confirmLabel: "Xóa thẻ", danger: true })) { await api.deleteCard(c.id).catch((e) => setError((e as Error).message)); reload(); libraryChanged(); } }}
                        className="cursor-pointer rounded p-1 opacity-0 group-hover:opacity-100 hover:bg-raised hover:text-bad focus-visible:opacity-100"><Trash2 className="size-3.5" /></button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
      <CardEditor open={editing !== null} card={editing?.card} seed={editing?.seed} onClose={() => setEditing(null)} onSaved={(_, current) => { if (current) setEditing(null); reload(); libraryChanged(); }} />
    </div>
  );
}
