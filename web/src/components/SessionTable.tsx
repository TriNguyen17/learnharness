import { BookOpen, Dumbbell, Layers, RotateCcw, UserRound } from "lucide-react";
import { useState } from "react";
import type { SessionSummary } from "../../../shared/summary";
import type { Subject } from "../../../server/store/subjects";
import { GOAL_TYPE, PHASE, relTime } from "../labels";
import { cn } from "../lib/cn";
import { go } from "../router";
import { SubjectDot } from "./SubjectDialog";
import { Badge } from "./ui/badge";
import { Card, CardHeader, CardTitle } from "./ui/card";
import { Select } from "./ui/field";

type Filter = "all" | "active" | "done";
const FILTERS: { id: Filter; label: string }[] = [{ id: "all", label: "Tất cả" }, { id: "active", label: "Đang học" }, { id: "done", label: "Hoàn thành" }];
const NONE = "_none";

export function Progress({ done, nodes, finished, color }: { done: number; nodes: number; finished?: boolean; color?: string }) {
  const pct = nodes ? Math.round((done / nodes) * 100) : finished ? 100 : 0;
  return (
    <div className="flex items-center gap-2.5">
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-raised">
        <div className={cn("h-full rounded-full", !color && (finished ? "bg-good/80" : "bg-star/80"))} style={{ width: `${pct}%`, ...(color ? { background: color } : {}) }} />
      </div>
      <span className="tabular w-11 text-right text-xs text-muted">{nodes ? `${done}/${nodes}` : `${pct}%`}</span>
    </div>
  );
}

/** Bảng buổi học có lọc theo trạng thái và (nếu có `subjects`) theo môn. */
export function SessionTable({ sessions, subjects, title = "Các buổi học", showSubject = true, empty }: {
  sessions: SessionSummary[];
  subjects: Subject[];
  title?: string;
  showSubject?: boolean;
  empty?: string;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [subject, setSubject] = useState("");
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const shown = sessions.filter((s) =>
    (filter === "all" || (filter === "done") === (s.phase === "done")) &&
    (!subject || (subject === NONE ? !s.subjectId || !byId.has(s.subjectId) : s.subjectId === subject)));
  return (
    <Card>
      <CardHeader
        icon={<Layers />}
        meta={
          <div className="flex items-center gap-2">
            {showSubject && subjects.length > 0 && (
              <Select aria-label="Lọc theo môn" className="h-7 w-44 text-xs" value={subject} onChange={(e) => setSubject(e.target.value)}>
                <option value="">Mọi môn</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                <option value={NONE}>Chưa xếp môn</option>
              </Select>
            )}
            <div role="tablist" aria-label="Lọc theo trạng thái" className="flex gap-0.5 rounded-md border border-line-strong p-0.5">
              {FILTERS.map((f) => (
                <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)}
                  className={cn("h-6 cursor-pointer rounded px-2.5 text-xs transition-colors", filter === f.id ? "bg-raised text-bright" : "text-muted hover:text-text")}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        }
      >
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      {shown.length === 0 ? (
        <p className="px-5 py-8 text-center text-[13px] text-muted">{sessions.length ? "Không có buổi nào khớp bộ lọc." : (empty ?? "Chưa có buổi học nào.")}</p>
      ) : (
        <table className="w-full table-fixed text-[13px]">
          <thead>
            <tr className="border-b border-line text-left text-xs text-faint">
              <th className="py-2.5 pl-5 font-normal">Chủ đề</th>
              {showSubject && <th className="w-[170px] font-normal max-[1280px]:hidden">Môn</th>}
              <th className="w-[110px] font-normal max-[1280px]:hidden">Kiểu</th>
              <th className={cn("font-normal", showSubject ? "w-[190px]" : "w-[160px]")}>Tiến độ</th>
              <th className="w-[124px] font-normal">Trạng thái</th>
              <th className="w-[110px] pr-5 text-right font-normal">Cập nhật</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((s) => {
              const Icon = s.kind === "profile" ? UserRound : s.kind === "practice" ? Dumbbell : s.reviewOf ? RotateCcw : BookOpen;
              const sub = s.subjectId ? byId.get(s.subjectId) : undefined;
              return (
                <tr key={s.id} onClick={() => go(`/s/${s.id}`)} className="group cursor-pointer transition-colors hover:bg-raised/50">
                  <td className="py-3 pl-5">
                    <a href={`#/s/${s.id}`} className="flex items-center gap-2.5" onClick={(e) => e.stopPropagation()}>
                      <Icon className="size-4 shrink-0 text-faint group-hover:text-muted" />
                      <span className="truncate text-text group-hover:text-bright">{s.title}</span>
                    </a>
                  </td>
                  {showSubject && (
                    <td className="pr-3 max-[1280px]:hidden">
                      {sub ? (
                        <a href={`#/m/${sub.id}`} onClick={(e) => e.stopPropagation()} className="flex items-center gap-2 text-muted hover:text-text">
                          <SubjectDot color={sub.color} /><span className="truncate">{sub.name}</span>
                        </a>
                      ) : <span className="text-faint">—</span>}
                    </td>
                  )}
                  <td className="text-muted max-[1280px]:hidden">{s.kind === "profile" ? "Hồ sơ" : s.kind === "practice" ? "Luyện tập" : s.reviewOf ? "Ôn tập" : GOAL_TYPE[s.goalType].label}</td>
                  <td className="pr-6">{s.kind === "profile" ? <span className="text-faint">—</span> : <Progress done={s.done} nodes={s.nodes} finished={s.phase === "done"} />}</td>
                  <td><Badge tone={s.phase === "done" ? "good" : s.kind === "profile" ? "nebula" : "star"}>{PHASE[s.phase]}</Badge></td>
                  <td className="pr-5 text-right text-xs text-muted">{relTime(s.updatedAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
