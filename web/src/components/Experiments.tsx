import { FlaskConical, Loader2, Minus, Plus } from "lucide-react";
import { useState } from "react";
import { METRICS, VERDICTS } from "../../../shared/metrics";
import type { LearnerProfile, MetricSample } from "../../../shared/schemas";
import { api, type AdaptProposal } from "../api";
import { cn } from "../lib/cn";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";

const sample = (m?: MetricSample) => m ? `${m.value ?? "—"} (n=${m.n})` : "chưa ghi nhận";

/** Thử nghiệm cách học (Scott Young): AI đọc hành vi thật, đề xuất chỉnh cách dạy và một thử nghiệm nhỏ; bạn quyết định. */
export function Experiments({ profile, current, finished, onChange }: { profile: LearnerProfile; current?: MetricSample; finished: number; onChange: (p: LearnerProfile) => void }) {
  const [prop, setProp] = useState<AdaptProposal | null>(null);
  const [busy, setBusy] = useState<"ask" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = profile.experiments.find((x) => x.status === "running");
  const past = profile.experiments.filter((x) => x.status !== "running").slice(-4).reverse();

  const ask = async () => {
    setBusy("ask");
    setError(null);
    try { setProp(await api.adapt()); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const apply = async () => {
    if (!prop) return;
    setBusy("apply");
    try { onChange(await api.acceptAdapt(prop)); setProp(null); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <Card>
      <CardHeader icon={<FlaskConical />}><CardTitle>Thử nghiệm cách học</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4 text-[13.5px]">
        {running && (
          <div className="rounded-lg border border-nebula/30 px-4 py-3">
            <p className="text-xs text-nebula">Đang thử · {Math.min(running.sessions, Math.max(0, finished - running.sessionsAtStart))}/{running.sessions} buổi</p>
            <p className="mt-1 text-bright">{running.try}</p>
            <p className="mt-1 text-xs text-muted">Giả thuyết: {running.hypothesis}. Đo bằng: {running.measure}.</p>
            {running.metric && <p className="mt-1 text-xs tabular-nums">{METRICS[running.metric]} · Nền {sample(running.baseline)} → Hiện tại {sample(current ?? { value: null, n: 0 })}</p>}
            {running.verdict && <p className="mt-1 text-xs text-muted">{VERDICTS.inconclusive}: {running.verdict}</p>}
          </div>
        )}
        {!prop ? (
          <>
            <p className="text-muted">AI đọc số liệu học thật của bạn (độ tự tin so với đúng sai, số lần phải giảng lại, gợi ý khi luyện, thẻ hay quên, phút tập trung), rồi đề xuất chỉnh cách dạy và một thử nghiệm nhỏ trong vài buổi.</p>
            <Button className="self-start" disabled={busy !== null} onClick={ask}>{busy === "ask" ? <Loader2 className="animate-spin" /> : <FlaskConical />}{running ? "Đánh giá và đề xuất tiếp" : "Đề xuất từ hành vi thật"}</Button>
          </>
        ) : (
          <div className="flex flex-col gap-3">
            <div>
              <p className="mb-1 text-xs text-faint">AI thấy</p>
              <ul className="list-disc pl-4 text-text">{prop.observations.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
            {prop.previousVerdict && <p className="rounded-md bg-raised px-3 py-2 text-xs"><span className={prop.previousVerdict.status === "kept" ? "text-good" : prop.previousVerdict.status === "dropped" ? "text-bad" : "text-star"}>{VERDICTS[prop.previousVerdict.status]}:</span> {prop.previousVerdict.reason}</p>}
            {prop.changes.length > 0 && (
              <div>
                <p className="mb-1 text-xs text-faint">Chỉnh cách dạy</p>
                <ul className="flex flex-col gap-1">
                  {prop.changes.map((c) => (
                    <li key={c.kind + c.adjustment} className={cn("flex gap-2", c.kind === "remove" ? "text-muted line-through" : "text-text")}>
                      {c.kind === "add" ? <Plus className="mt-0.5 size-3.5 shrink-0 text-good" /> : <Minus className="mt-0.5 size-3.5 shrink-0 text-bad" />}{c.adjustment}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {prop.experiment && (
              <div className="rounded-lg border border-star/30 px-4 py-3">
                <p className="text-xs text-star">Thử nghiệm {prop.experiment.sessions} buổi tới</p>
                <p className="mt-1 text-bright">{prop.experiment.try}</p>
                <p className="mt-1 text-xs text-muted">Giả thuyết: {prop.experiment.hypothesis}. Đo bằng: {prop.experiment.measure}.</p>
                <p className="mt-1 text-xs">Chỉ số chính: {METRICS[prop.experiment.metric]}</p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setProp(null)}>Bỏ qua</Button>
              <Button variant="primary" disabled={busy !== null} onClick={apply}>{busy === "apply" && <Loader2 className="animate-spin" />}Áp dụng</Button>
            </div>
          </div>
        )}
        {past.length > 0 && (
          <div>
            <p className="mb-1 text-xs text-faint">Thử nghiệm trước</p>
            <ul className="flex flex-col gap-1 text-xs text-muted">{past.map((x) => <li key={x.id}><span className={x.status === "kept" ? "text-good" : "text-faint"}>{x.status !== "running" && VERDICTS[x.status]}</span>: {x.try}{x.metric && ` · ${METRICS[x.metric]}`}{x.verdict ? `, ${x.verdict}` : ""}</li>)}</ul>
          </div>
        )}
        <ErrorNote message={error} />
      </CardContent>
    </Card>
  );
}
