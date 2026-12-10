import { ArrowRight, CalendarClock, FolderPlus, Inbox, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { fold, subjectStats, type SubjectStats } from "../../../shared/subjects";
import type { Subject } from "../../../server/store/subjects";
import { ErrorNote } from "../components/ErrorNote";
import { PageHeader } from "../components/PageHeader";
import { Progress } from "../components/SessionTable";
import { SubjectDialog } from "../components/SubjectDialog";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Input, Select } from "../components/ui/field";
import { relTime } from "../labels";
import { byField, libraryChanged, useLibrary } from "../library";
import { go } from "../router";

type Sort = "recent" | "progress" | "name";

function SubjectCard({ s, st }: { s: Subject; st: SubjectStats }) {
  return (
    <Card className="group flex flex-col overflow-hidden transition-colors hover:border-line-strong">
      <span aria-hidden className="h-[2px]" style={{ background: s.color }} />
      <a href={`#/m/${s.id}`} className="flex flex-1 flex-col gap-3 p-5">
        <div>
          <p className="truncate text-[15px] font-medium text-bright">{s.name}</p>
          <p className="mt-0.5 text-xs text-faint">{st.sessions ? `${st.sessions} buổi học` : "Chưa có buổi học"}{st.lastAt ? `, học ${relTime(st.lastAt)}` : ""}</p>
        </div>
        <Progress done={st.done} nodes={st.nodes} color={s.color} />
        <div className="flex items-center gap-4 text-xs text-muted">
          <span>Bước đã học <span className="tabular text-text">{st.done}</span></span>
          <span>Đúng <span className="tabular text-text">{st.accuracy === null ? "—" : `${st.accuracy}%`}</span></span>
          {st.due > 0 && <span className="flex items-center gap-1 text-star"><CalendarClock className="size-3.5" />{st.due} cần ôn</span>}
        </div>
      </a>
      <div className="flex border-t border-line">
        {st.continueId ? (
          <button type="button" onClick={() => go(`/s/${st.continueId}`)} className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 text-[13px] text-text transition-colors hover:bg-raised/60 hover:text-bright">
            Học tiếp<ArrowRight className="size-3.5" />
          </button>
        ) : (
          <button type="button" onClick={() => go(`/?m=${s.id}`)} className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 text-[13px] text-muted transition-colors hover:bg-raised/60 hover:text-bright">
            <Plus className="size-3.5" />Buổi học mới
          </button>
        )}
      </div>
    </Card>
  );
}

export function Subjects() {
  const { sessions, subjects, reviews, error, loaded } = useLibrary();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("recent");
  const [creating, setCreating] = useState(false);
  const stats = useMemo(() => new Map(subjects.map((s) => [s.id, subjectStats(s.id, sessions, reviews)])), [subjects, sessions, reviews]);
  const loose = subjectStats(null, sessions, reviews);
  const fields = [...new Set(subjects.map((s) => s.field).filter(Boolean))];

  const shown = subjects
    .filter((s) => !q.trim() || fold(`${s.name} ${s.field}`).includes(fold(q)))
    .sort((a, b) => {
      const x = stats.get(a.id)!, y = stats.get(b.id)!;
      if (sort === "name") return a.name.localeCompare(b.name, "vi");
      if (sort === "progress") return (y.nodes ? y.done / y.nodes : 0) - (x.nodes ? x.done / x.nodes : 0);
      return (y.lastAt ?? b.createdAt).localeCompare(x.lastAt ?? a.createdAt);
    });

  return (
    <div className="pb-14">
      <PageHeader
        title="Môn học"
        sub="Các môn bạn đang học, nhóm theo lĩnh vực. Mỗi môn gom tiến độ, lịch ôn và chỗ còn hổng của mọi buổi học trong môn."
        actions={<Button variant="primary" onClick={() => setCreating(true)}><FolderPlus />Môn mới</Button>}
      />
      <div className="mx-auto flex max-w-[1240px] flex-col gap-7 px-10 py-7">
        <ErrorNote message={error} />
        {subjects.length > 0 && (
          <div className="flex items-center gap-3">
            <div className="relative w-80">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
              <Input aria-label="Lọc môn học" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Lọc theo tên môn hoặc lĩnh vực" className="pl-9" />
            </div>
            <Select aria-label="Sắp xếp" className="h-9 w-48" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="recent">Học gần đây</option>
              <option value="progress">Tiến độ cao nhất</option>
              <option value="name">Tên A–Z</option>
            </Select>
            <span className="ml-auto text-xs text-muted"><span className="tabular text-text">{subjects.length}</span> môn, <span className="tabular text-text">{fields.length}</span> lĩnh vực</span>
          </div>
        )}
        {loaded && subjects.length === 0 && (
          <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <FolderPlus className="size-8 text-faint" />
            <p className="text-[15px] font-medium text-bright">Chưa có môn học nào</p>
            <p className="max-w-[56ch] text-[13px] text-muted">Tạo môn cho từng thứ bạn đang học, ví dụ Giải tích, Python hay Tiếng Nhật, rồi xếp các buổi học vào đó để theo dõi tiến độ theo môn.</p>
            <Button variant="primary" className="mt-2" onClick={() => setCreating(true)}><FolderPlus />Tạo môn đầu tiên</Button>
          </Card>
        )}
        {shown.length === 0 && subjects.length > 0 && <p className="text-[13px] text-muted">Không có môn nào khớp "{q}".</p>}
        {byField(shown).map(([field, items]) => (
          <section key={field}>
            <h2 className="mb-3 flex items-baseline gap-2 text-[13.5px] font-medium">{field}<span className="tabular text-xs font-normal text-faint">{items.length}</span></h2>
            <div className="grid grid-cols-3 gap-4">
              {items.map((s) => <SubjectCard key={s.id} s={s} st={stats.get(s.id)!} />)}
            </div>
          </section>
        ))}
        {loose.sessions > 0 && !q && (
          <a href="#/m/none" className="flex items-center gap-3 rounded-xl border border-dashed border-line-strong px-5 py-4 text-[13px] text-muted transition-colors hover:border-faint hover:text-text">
            <Inbox className="size-4" />
            <span className="flex-1"><span className="tabular text-text">{loose.sessions}</span> buổi học chưa xếp môn</span>
            <ArrowRight className="size-4" />
          </a>
        )}
      </div>
      <SubjectDialog open={creating} fields={fields} onClose={() => setCreating(false)} onSaved={(s) => { setCreating(false); libraryChanged(); go(`/m/${s.id}`); }} />
    </div>
  );
}
