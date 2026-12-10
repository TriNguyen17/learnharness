import { Check, Loader2, Lock, Milestone, Play, RotateCcw } from "lucide-react";
import { useState } from "react";
import { roadmapStatus, type ItemStatus } from "../../../shared/roadmap";
import type { Subject } from "../../../server/store/subjects";
import { api } from "../api";
import { libraryChanged } from "../library";
import { cn } from "../lib/cn";
import { go } from "../router";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Textarea } from "./ui/field";

const STATUS: Record<ItemStatus, { label: string; tone: string }> = {
  done: { label: "Đã học", tone: "text-good" },
  active: { label: "Đang học", tone: "text-star" },
  ready: { label: "Sẵn sàng", tone: "text-text" },
  locked: { label: "Cần học buổi trước", tone: "text-faint" },
};

/** Lộ trình dài hạn của môn: đặt mục tiêu, AI chia thành chuỗi buổi học; bấm một buổi để bắt đầu học. */
export function RoadmapCard({ subject, phaseOf }: { subject: Subject; phaseOf: Map<string, string> }) {
  const rm = subject.roadmap;
  const [goal, setGoal] = useState(rm?.goal ?? "");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const status = rm ? roadmapStatus(rm, phaseOf) : {};
  const done = Object.values(status).filter((x) => x === "done").length;

  const plan = async (fb: string | null) => {
    setBusy("plan");
    setError(null);
    try {
      await api.planRoadmap(subject.id, goal, fb);
      setFeedback("");
      libraryChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const start = async (itemId: string) => {
    setBusy(itemId);
    try { go(`/s/${(await api.startRoadmapItem(subject.id, itemId)).id}`); libraryChanged(); } catch (e) { setError((e as Error).message); setBusy(null); }
  };

  return (
    <Card>
      <CardHeader icon={<Milestone />} meta={rm ? <><span className="tabular text-text">{done}/{rm.items.length}</span> buổi</> : undefined}><CardTitle>Lộ trình dài hạn</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!rm ? (
          <>
            <p className="text-[13px] text-muted">Viết mục tiêu lớn của bạn với môn này. AI chia thành chuỗi buổi học 30–60 phút, bỏ qua phần bạn đã vững và bám kho tài liệu của môn.</p>
            <Textarea rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Ví dụ: Thi qua Giải tích 1 cuối kỳ, hoặc đủ để đọc bài báo học máy" />
            <Button variant="primary" className="self-start" disabled={busy !== null || !goal.trim()} onClick={() => plan(null)}>
              {busy === "plan" ? <Loader2 className="animate-spin" /> : <Milestone />}{busy === "plan" ? "AI đang lập lộ trình…" : "Lập lộ trình"}
            </Button>
          </>
        ) : (
          <>
            <div>
              <p className="text-[13.5px] text-bright">{rm.goal}</p>
              {rm.message && <p className="mt-1 text-[13px] text-muted">{rm.message}</p>}
              <div className="mt-3 h-1 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-good/80" style={{ width: `${(done / Math.max(1, rm.items.length)) * 100}%` }} /></div>
            </div>
            <ol className="relative flex flex-col">
              {rm.items.map((it, i) => {
                const st = status[it.id];
                return (
                  <li key={it.id} className="relative flex gap-3 pb-4 last:pb-0">
                    {i < rm.items.length - 1 && <span aria-hidden className="absolute top-6 bottom-0 left-[11px] w-px bg-line-strong" />}
                    <span className={cn("relative z-[1] mt-0.5 flex size-[23px] shrink-0 items-center justify-center rounded-full border text-[11px] tabular",
                      st === "done" ? "border-good/50 bg-good/15 text-good" : st === "active" ? "border-star bg-star text-void" : st === "ready" ? "border-line-strong bg-surface text-text" : "border-line bg-surface text-faint")}>
                      {st === "done" ? <Check className="size-3" /> : st === "locked" ? <Lock className="size-3" /> : i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-[13.5px]", st === "locked" ? "text-muted" : "text-bright")}>{it.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">{it.goal}</p>
                      <p className={cn("mt-0.5 text-[11px]", STATUS[st].tone)}>{STATUS[st].label}</p>
                    </div>
                    {st !== "done" && (
                      <Button size="sm" variant={st === "ready" || st === "active" ? "primary" : "ghost"} disabled={busy !== null} onClick={() => start(it.id)}
                        title={st === "locked" ? "Vẫn học được, nhưng nên học buổi trước trước" : undefined}>
                        {busy === it.id ? <Loader2 className="animate-spin" /> : <Play />}{st === "active" ? "Học tiếp" : "Học buổi này"}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="flex flex-col gap-2 border-t border-line pt-4">
              <Textarea rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Muốn đổi gì? Ví dụ: bỏ phần chứng minh, thêm bài tập ứng dụng" />
              <Button size="sm" className="self-start" disabled={busy !== null || !feedback.trim()} onClick={() => plan(feedback)}>
                {busy === "plan" ? <Loader2 className="animate-spin" /> : <RotateCcw />}Sửa lộ trình
              </Button>
            </div>
          </>
        )}
        <ErrorNote message={error} />
      </CardContent>
    </Card>
  );
}
