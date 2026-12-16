import { CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { MIN_CALIBRATION } from "../../../shared/grading";
import type { Calibration, LearnerProfile, MetricSample, ProfileDimension } from "../../../shared/schemas";
import { api } from "../api";
import { ErrorNote } from "../components/ErrorNote";
import { PageHeader } from "../components/PageHeader";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Textarea } from "../components/ui/field";
import { CONFIDENCE, DIMENSION } from "../labels";
import { Experiments } from "../components/Experiments";
import { confirmLeave, goApproved, keepGuard, useLeaveGuard } from "../router";

function CalibrationCard({ c }: { c: Calibration }) {
  const needMore = `Cần ít nhất ${MIN_CALIBRATION} câu đã chấm để nhận xét.`;
  if (!c.answered || c.avgConfidence === null || c.accuracy === null) {
    return <p className="text-sm text-muted">{needMore}</p>;
  }
  const bins = c.bins?.filter((b) => b.answered > 0) ?? [];
  const over = (c.gap ?? 0) > 15, under = (c.gap ?? 0) < -15;
  return (
    <div className="flex flex-col gap-4">
      {[{ label: "Tự tin trung bình", v: c.avgConfidence, color: "bg-nebula" }, { label: "Tỉ lệ đúng", v: c.accuracy, color: "bg-good" }].map((x) => (
        <div key={x.label}>
          <div className="mb-1.5 flex justify-between text-sm"><span>{x.label}</span><span className="font-semibold tabular-nums">{x.v}%</span></div>
          <div className="h-2 rounded-full bg-raised"><div className={`h-2 rounded-full ${x.color}`} style={{ width: `${x.v}%` }} /></div>
        </div>
      ))}
      {bins.length > 0 && (
        <table className="w-full text-right text-sm tabular-nums">
          <thead className="text-muted">
            <tr>
              <th scope="col" className="py-1.5 text-left">Khoảng tự tin</th>
              <th scope="col">Số câu</th>
              <th scope="col">Tỉ lệ đúng</th>
            </tr>
          </thead>
          <tbody>
            {bins.map((b) => (
              <tr key={b.from} className="border-t border-line">
                <th scope="row" className="py-1.5 text-left font-normal">{b.from}–{b.to}%</th>
                <td>{b.answered}</td>
                <td>{b.accuracy === null ? "—" : `${b.accuracy}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-sm text-muted">
        {c.answered < MIN_CALIBRATION ? needMore : (
          <>
            {over ? "Bạn hay tự tin hơn mức mình thực sự biết. Cảm giác hiểu chưa chắc là hiểu: hãy thử giải thích lại trước khi chọn." : under ? "Bạn biết nhiều hơn mình nghĩ. Cứ tin vào suy luận của mình hơn." : "Độ tự tin của bạn khá sát với kết quả thật."}
            {" "}Dựa trên {c.answered} câu.
          </>
        )}
      </p>
    </div>
  );
}

/** Áp phần AI vừa thêm, bớt vào bản nháp "Cách AI sẽ dạy bạn", giữ nguyên chỗ người học đang sửa mà chưa lưu. */
function mergeAdjustments(draft: string, before: string[], after: string[]): string {
  const lines = draft.split("\n").map((x) => x.trim()).filter((x) => x && (!before.includes(x) || after.includes(x)));
  for (const x of after) if (!before.includes(x) && !lines.includes(x)) lines.push(x);
  return lines.join("\n");
}

/**
 * Bản hồ sơ mà bản nháp đang dựa vào (base gửi kèm khi lưu) sau khi nhận hồ sơ mới np từ một thao tác khác của trang này (chấp
 * nhận đề xuất AI). Tóm tắt chưa sửa thì nhận bản mới và dựa vào np. Đã sửa mà np cũng đổi tóm tắt (tab khác vừa lưu) thì giữ
 * base cũ: lúc lưu server báo 409 thay vì ghi đè. Đã sửa mà np không đổi tóm tắt thì dựa vào np.
 */
export function draftAfter(draft: { summary: string; base: string | null }, before: { summary: string } | null, np: { summary: string; updatedAt: string }): { summary: string; base: string | null } {
  const edited = draft.summary !== (before?.summary ?? "");
  if (!edited) return { summary: np.summary, base: np.updatedAt };
  return np.summary === (before?.summary ?? "") ? { summary: draft.summary, base: np.updatedAt } : draft;
}

export function Profile() {
  const [profile, setProfile] = useState<LearnerProfile | null>(null);
  // Tiến độ thử nghiệm đang chạy (server tính, chỉ các buổi tạo sau khi bắt đầu).
  const [progress, setProgress] = useState<{ current?: MetricSample; elapsed?: number }>({});
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [summary, setSummary] = useState("");
  const [adjust, setAdjust] = useState("");
  // Phiên bản hồ sơ mà bản nháp dựa vào; gửi kèm khi lưu để server từ chối nếu hồ sơ đã đổi từ đó.
  const [base, setBase] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<"save" | "interview" | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.profile().then(({ profile: p, calibration: c, current, elapsed }) => {
      setProgress({ current, elapsed });
      setProfile(p);
      setCalibration(c);
      setSummary(p?.summary ?? "");
      setAdjust(p?.teachingAdjustments.join("\n") ?? "");
      setBase(p?.updatedAt ?? null);
      setLoaded(true);
    }).catch((e) => setError((e as Error).message));
  }, []);

  const interview = async () => {
    // Hỏi trước khi tạo buổi phỏng vấn: hỏi lúc chuyển trang thì buổi đã tạo rồi, bấm Hủy vẫn thừa một buổi.
    if (!(await confirmLeave())) return;
    setBusy("interview");
    try {
      goApproved(`/s/${(await api.startInterview()).id}`);
    } catch (e) {
      keepGuard();
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      const p = await api.saveProfile({ summary, traits: profile?.traits ?? [], teachingAdjustments: adjust.split("\n").map((x) => x.trim()).filter(Boolean), base });
      setProfile(p);
      setBase(p.updatedAt);
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // So với bản đã lưu (không theo cờ "đã lưu"): sửa rồi sửa lại như cũ thì không hỏi.
  const lines = (x: string) => x.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  // Bản đã lưu cũng chuẩn hóa như bản nháp: điều chỉnh AI viết có thể có dấu cách cuối hay dòng trống bên trong.
  const unsaved = !!profile && (summary !== profile.summary || lines(adjust) !== lines(profile.teachingAdjustments.join("\n")));
  useLeaveGuard(unsaved, "Hồ sơ có thay đổi chưa lưu. Rời trang thì mất các thay đổi đó.");

  const groups = new Map<ProfileDimension, LearnerProfile["traits"]>();
  for (const t of profile?.traits ?? []) groups.set(t.dimension, [...(groups.get(t.dimension) ?? []), t]);

  return (
    <div>
      <PageHeader
        title="Hồ sơ của tôi"
        sub="AI đọc hồ sơ này trước mỗi buổi để chọn cách dạy. Bạn sửa được mọi chỗ."
        actions={
          <div className="flex items-center gap-3">
            {saved && <span className="flex items-center gap-1.5 text-sm text-good"><CheckCircle2 className="size-4" />Đã lưu</span>}
            <Button onClick={interview} disabled={busy !== null}>{busy === "interview" ? <Loader2 className="animate-spin" /> : <RefreshCw />}{profile ? "Phỏng vấn lại" : "Bắt đầu phỏng vấn"}</Button>
            {profile && <Button variant="primary" onClick={save} disabled={busy !== null}>{busy === "save" && <Loader2 className="animate-spin" />}Lưu chỉnh sửa</Button>}
          </div>
        }
      />
      <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-12 py-8">
        <ErrorNote message={error} />
        {loaded && !profile && (
          <Card><CardContent className="pt-6 text-muted">Chưa có hồ sơ. Bấm "Bắt đầu phỏng vấn" để AI hỏi khoảng 10 phút về cách bạn học.</CardContent></Card>
        )}
        {/* Độ tự tin tính từ các buổi đã học, không cần hồ sơ. */}
        {loaded && !profile && !!calibration?.answered && (
          <Card className="max-w-[500px]">
            <CardHeader><CardTitle>Độ tự tin so với thực tế</CardTitle></CardHeader>
            <CardContent><CalibrationCard c={calibration} /></CardContent>
          </Card>
        )}
        {profile && (
          <div className="grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] items-start gap-6">
            <div className="flex flex-col gap-6">
              <Card>
                <CardHeader><CardTitle>Tóm tắt</CardTitle></CardHeader>
                <CardContent><Textarea rows={4} value={summary} onChange={(e) => { setSummary(e.target.value); setSaved(false); }} className="font-serif text-base" /></CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle>Đặc điểm</CardTitle></CardHeader>
                <CardContent className="flex flex-col gap-5">
                  {[...groups].map(([d, ts]) => (
                    <section key={d}>
                      <h3 className="mb-2 text-sm font-semibold text-nebula">{DIMENSION[d]}</h3>
                      <ul className="flex flex-col gap-2.5">
                        {ts.map((t, i) => (
                          <li key={i} className="rounded-lg border border-line bg-void/40 p-3">
                            <div className="flex items-center gap-2"><span className="font-medium">{t.label}</span><Badge>độ chắc {CONFIDENCE[t.confidence]}</Badge></div>
                            <p className="mt-1 text-sm">{t.value}</p>
                            <p className="mt-1 text-xs text-muted">Vì: {t.evidence}</p>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </CardContent>
              </Card>
            </div>
            <div className="flex flex-col gap-6">
              <Card>
                <CardHeader><CardTitle>Cách AI sẽ dạy bạn</CardTitle></CardHeader>
                <CardContent>
                  <Textarea rows={8} value={adjust} onChange={(e) => { setAdjust(e.target.value); setSaved(false); }} />
                  <p className="mt-2 text-xs text-muted">Mỗi dòng một điều chỉnh.</p>
                </CardContent>
              </Card>
              <Experiments profile={profile} current={progress.current} elapsed={progress.elapsed} onChange={(np) => {
                setAdjust((draft) => mergeAdjustments(draft, profile.teachingAdjustments, np.teachingAdjustments));
                const next = draftAfter({ summary, base }, profile, np);
                setSummary(next.summary);
                setBase(next.base);
                setProfile(np);
                // Thử nghiệm có thể vừa khép hay mở: lấy lại tiến độ.
                api.profile().then(({ current, elapsed }) => setProgress({ current, elapsed })).catch(() => {});
              }} />
              {calibration && (
                <Card>
                  <CardHeader><CardTitle>Độ tự tin so với thực tế</CardTitle></CardHeader>
                  <CardContent><CalibrationCard c={calibration} /></CardContent>
                </Card>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
