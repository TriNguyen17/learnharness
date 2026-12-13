import { BookMarked, CalendarClock, CircleDashed, Dumbbell, Loader2, Pencil, Plus, RotateCcw, Signpost, Trash2 } from "lucide-react";
import { useState } from "react";
import { subjectStats } from "../../../shared/subjects";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { InlineMarkdown } from "../components/Markdown";
import { PageHeader } from "../components/PageHeader";
import { Progress, SessionTable } from "../components/SessionTable";
import { SubjectDialog } from "../components/SubjectDialog";
import { SubjectLibrary } from "../components/SubjectLibrary";
import { RoadmapCard } from "../components/RoadmapCard";
import { SourceList } from "../components/Sources";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { dueLabel, relTime } from "../labels";
import { libraryChanged, useLibrary } from "../library";
import { cn } from "../lib/cn";
import { go } from "../router";
import { askConfirm } from "../components/ConfirmDialog";
import { focusGoal } from "@/focusGoal";

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="px-5 py-4">
      <p className="text-xs text-muted">{label}</p>
      <div className="tabular mt-1.5 text-[20px] font-medium text-bright">{children}</div>
    </div>
  );
}

function Bullets({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <p className="text-[13px] text-muted">{empty}</p>;
  return <ul className="flex flex-col gap-2 text-[13px]">{items.map((x) => <li key={x} className="flex gap-2.5"><span className="mt-[7px] size-1 shrink-0 rounded-full bg-faint" /><span><InlineMarkdown>{x}</InlineMarkdown></span></li>)}</ul>;
}

/** Trang một môn; id "none" là các buổi chưa xếp môn. */
export function SubjectPage({ id }: { id: string }) {
  const { sessions, subjects, reviews, loaded, error } = useLibrary();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const loose = id === "none";
  const subject = subjects.find((s) => s.id === id) ?? null;

  if (loaded && !loose && !subject) {
    return <div><PageHeader title="Không tìm thấy môn học" crumb="Môn học" /><div className="mx-auto max-w-[1240px] px-10 py-8"><Button onClick={() => go("/subjects")}>Về danh sách môn</Button></div></div>;
  }
  const subjectId = loose ? null : id;
  const st = subjectStats(subjectId, sessions, reviews);
  const mine = sessions.filter((s) => s.kind === "learn" && s.subjectId === subjectId);
  // Bảng buổi học của môn hiện cả buổi luyện tập (số liệu tiến độ vẫn chỉ tính buổi học).
  const listed = sessions.filter((s) => (s.kind === "learn" || s.kind === "practice") && s.subjectId === subjectId);
  const ids = new Set(mine.map((s) => s.id));
  const due = reviews.filter((r) => ids.has(r.sessionId)).slice(0, 6);
  const fields = [...new Set(subjects.map((s) => s.field).filter(Boolean))];

  return (
    <div className="pb-14">
      <PageHeader
        crumb={loose ? "Môn học" : `Môn học${subject?.field ? ` / ${subject.field}` : ""}`}
        title={loose ? "Chưa xếp môn" : subject?.name ?? "…"}
        sub={loose ? "Các buổi học chưa thuộc môn nào. Mở một buổi và chọn môn ở đầu trang để xếp vào." : undefined}
        actions={!loose && subject && (
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => setEditing(true)}><Pencil />Sửa</Button>
            <Button variant="ghost" className="hover:text-bad" disabled={acting} onClick={async () => {
              if (!(await askConfirm(`Xóa môn "${subject.name}"? Các buổi học vẫn giữ nguyên, chỉ chuyển sang "Chưa xếp môn".`, { confirmLabel: "Xóa môn", danger: true }))) return;
              setActing(true);
              try { await api.deleteSubject(subject.id); libraryChanged(); go("/subjects"); } catch (e) { setErr((e as Error).message); setActing(false); }
            }}><Trash2 />Xóa</Button>
            <Button disabled={acting} onClick={async () => {
              setActing(true);
              try { go(`/s/${(await api.practice({ subjectId: subject.id })).id}`); } catch (e) { setErr((e as Error).message); setActing(false); }
            }}><Dumbbell />Luyện chỗ yếu</Button>
            <Button variant="primary" onClick={() => { go(`/?m=${subject.id}`); focusGoal(); }}><Plus />Buổi học mới</Button>
          </div>
        )}
      />
      <div className="mx-auto flex max-w-[1240px] flex-col gap-5 px-10 py-7">
        <ErrorNote message={error ?? err} />
        <Card className="overflow-hidden">
          {subject && <span aria-hidden className="block h-[2px]" style={{ background: subject.color }} />}
          <div className="grid grid-cols-5 divide-x divide-line">
            <Metric label="Buổi học">{st.sessions}</Metric>
            <Metric label="Bước đã học">
              <div className="flex items-baseline gap-1">{st.done}<span className="text-[13px] text-faint">/ {st.nodes}</span></div>
              <div className="mt-2"><Progress done={st.done} nodes={st.nodes} color={subject?.color} /></div>
            </Metric>
            <Metric label="Tỉ lệ trả lời đúng">{st.accuracy === null ? <span className="text-faint">—</span> : `${st.accuracy}%`}</Metric>
            <Metric label="Đến hạn ôn"><span className={cn(st.due > 0 && "text-star")}>{st.due}</span></Metric>
            <Metric label="Học lần cuối"><span className="font-sans text-[15px]">{st.lastAt ? relTime(st.lastAt) : "—"}</span></Metric>
          </div>
        </Card>
        <div className="grid grid-cols-1 items-start gap-5 min-[1280px]:grid-cols-[minmax(0,8fr)_minmax(0,4fr)]">
          <div className="flex min-w-0 flex-col gap-5">
          {subject && <RoadmapCard subject={subject} phaseOf={new Map(sessions.map((x) => [x.id, x.phase]))} />}
          <SessionTable sessions={listed} subjects={subjects} showSubject={false} title="Buổi học trong môn" empty="Môn này chưa có buổi học nào. Bấm 'Buổi học mới' để bắt đầu." />
          </div>
          <div className="flex flex-col gap-5">
            {subject && <SubjectLibrary subject={subject} />}
            {subject && (
              <Card>
                <CardHeader icon={<BookMarked />}><CardTitle>Nguồn đáng đọc</CardTitle></CardHeader>
                <CardContent><SourceList sources={subject.sources} onSearch={async () => { await api.researchSubject(subject.id); libraryChanged(); }} /></CardContent>
              </Card>
            )}
            <Card>
              <CardHeader icon={<CalendarClock />}><CardTitle>Lịch ôn</CardTitle></CardHeader>
              <CardContent className="py-3">
                {due.length === 0 ? <p className="py-1 text-[13px] text-muted">Chưa có buổi nào cần ôn.</p> : (
                  <ul className="flex flex-col divide-y divide-line">
                    {due.map((r) => (
                      <li key={r.sessionId} className="flex items-center gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] text-text">{r.title}</p>
                          <p className={cn("mt-0.5 text-xs", r.overdue ? "text-bad" : "text-muted")}>{dueLabel(r.dueAt)}</p>
                        </div>
                        <Button size="sm" disabled={busy !== null} onClick={async () => {
                          if (r.activeReviewId) return go(`/s/${r.activeReviewId}`);
                          setBusy(r.sessionId);
                          try { go(`/s/${(await api.review(r.sessionId)).id}`); } catch (e) { setErr((e as Error).message); setBusy(null); }
                        }}>{busy === r.sessionId ? <Loader2 className="animate-spin" /> : <RotateCcw />}Ôn</Button>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader icon={<CircleDashed />}><CardTitle>Chỗ còn hổng</CardTitle></CardHeader>
              <CardContent><Bullets items={st.gaps} empty="Học xong một buổi, phần tổng kết sẽ ghi lại chỗ bạn còn hổng." /></CardContent>
            </Card>
            <Card>
              <CardHeader icon={<Signpost />}><CardTitle>Bước tiếp theo</CardTitle></CardHeader>
              <CardContent><Bullets items={st.nextSteps} empty="Chưa có gợi ý." /></CardContent>
            </Card>
          </div>
        </div>
      </div>
      {subject && <SubjectDialog open={editing} subject={subject} fields={fields} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); libraryChanged(); }} />}
    </div>
  );
}

