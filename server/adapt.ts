// "Thử nghiệm" (Scott Young): đọc hành vi học thật, đề xuất chỉnh cách dạy và một thử nghiệm nhỏ có cách đo.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { computeCalibration } from "../shared/grading";
import { METRICS, VERDICTS } from "../shared/metrics";
import { MetricId, type Experiment, type MetricSample } from "../shared/schemas";
import type { Calibration, LearnerProfile, ModelRef, Session, Settings, UsageEntry } from "../shared/schemas";
import { formatProfile } from "./agents/context";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";

export { METRICS };

export type Behavior = {
  finished: number;
  calibration: Calibration;
  checkAccuracy: number | null;
  probeAccuracy: number | null;
  repairsPerSession: number;
  practice: { sessions: number; avgLevel: number | null; solved: number; hintsPerAttempt: number | null; gaveUp: number };
  cards: { total: number; reviews: number; lapses: number };
  focusMinutes14d: number;
};

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);

function sessionStats(sessions: Session[]) {
  const learn = sessions.filter((s) => s.kind === "learn");
  const done = learn.filter((s) => s.phase === "done");
  const byRole = (role: string) => {
    let right = 0, total = 0;
    for (const s of learn) {
      const roles = new Map(s.events.flatMap((e) => (e.type === "question" ? [[e.question.id, e.role] as const] : [])));
      for (const e of s.events) if (e.type === "answer" && e.correct !== null && roles.get(e.answer.questionId) === role) { total++; if (e.correct) right++; }
    }
    return { value: pct(right, total), n: total };
  };
  const repairs = done.reduce((n, s) => n + s.events.filter((e) => e.type === "explanation" && e.isRepair).length, 0);
  const pr = sessions.filter((s) => s.kind === "practice" && s.practice);
  const attempts = pr.reduce((n, s) => n + s.practice!.attempts, 0);
  let solved = 0, completed = 0;
  for (const s of pr) {
    let hinted = false;
    for (const e of s.events) {
      if (e.type === "exercise") hinted = false;
      if (e.type === "attempt" && e.wantHint) hinted = true;
      if (e.type === "coach" && (e.verdict === "solved" || e.verdict === "gave_up")) {
        completed++;
        if (!hinted && e.verdict === "solved") solved++;
        hinted = false;
      }
    }
  }
  const calibration = computeCalibration(sessions);
  const metrics = {
    check_accuracy: byRole("check"),
    calibration_gap: { value: calibration.gap, n: calibration.answered },
    repairs_per_session: { value: done.length ? Math.round((repairs / done.length) * 10) / 10 : null, n: done.length },
    self_solved: { value: pct(solved, completed), n: completed },
    hints_per_attempt: { value: attempts ? Math.round((pr.reduce((n, s) => n + s.practice!.hintsUsed, 0) / attempts) * 10) / 10 : null, n: attempts },
  } satisfies Record<MetricId, MetricSample>;
  return { metrics, calibration, pr, probeAccuracy: byRole("probe").value };
}

export function metricsFor(sessions: Session[]) {
  return sessionStats(sessions).metrics;
}

export type Progress = { elapsed: number; current?: MetricSample };

/**
 * Tiến độ thử nghiệm đang chạy, chỉ tính các buổi tạo sau khi bắt đầu (buổi mở từ trước rồi xong trong lúc thử thì
 * không phải của thử nghiệm): số buổi học hay luyện đã xong, và chỉ số chính.
 */
export function progressOf(running: Experiment, sessions: Session[]): Progress {
  const start = Date.parse(running.startedAt);
  const after = sessions.filter((s) => Date.parse(s.createdAt) > start);
  return {
    elapsed: after.filter((s) => (s.kind === "learn" || s.kind === "practice") && s.phase === "done").length,
    current: running.metric ? metricsFor(after)[running.metric] : undefined,
  };
}

/** Số liệu hành vi, tính thuần từ dữ liệu đã lưu (không gọi AI). */
export function behaviorStats(i: { sessions: Session[]; cards: { srs: { lapses: number; reps: number } }[]; focus: { minutes: number; at: string }[] }): Behavior {
  const { metrics, calibration, pr, probeAccuracy } = sessionStats(i.sessions);
  const since = Date.now() - 14 * 86_400_000;
  return {
    finished: metrics.repairs_per_session.n,
    calibration,
    checkAccuracy: metrics.check_accuracy.value,
    probeAccuracy,
    repairsPerSession: metrics.repairs_per_session.value ?? 0,
    practice: {
      sessions: pr.length,
      avgLevel: pr.length ? Math.round((pr.reduce((n, s) => n + s.practice!.level, 0) / pr.length) * 10) / 10 : null,
      solved: pr.reduce((n, s) => n + s.practice!.solved, 0),
      hintsPerAttempt: metrics.hints_per_attempt.value,
      gaveUp: pr.reduce((n, s) => n + s.events.filter((e) => e.type === "coach" && e.verdict === "gave_up").length, 0),
    },
    cards: { total: i.cards.length, reviews: i.cards.reduce((n, c) => n + c.srs.reps, 0), lapses: i.cards.reduce((n, c) => n + c.srs.lapses, 0) },
    focusMinutes14d: i.focus.filter((f) => Date.parse(f.at) >= since).reduce((n, f) => n + f.minutes, 0),
  };
}

export function formatBehavior(b: Behavior): string {
  const c = b.calibration;
  return [
    "# Hành vi học thật (số liệu app tự tính)",
    `- Buổi học đã xong: ${b.finished}`,
    c.answered ? `- Tự tin trung bình ${c.avgConfidence}% so với tỉ lệ đúng ${c.accuracy}% (lệch ${c.gap}, trên ${c.answered} câu)` : "- Chưa đủ câu có độ tự tin để so",
    `- Tỉ lệ đúng câu kiểm tra sau bài giảng: ${b.checkAccuracy ?? "chưa có"}${b.checkAccuracy !== null ? "%" : ""}; câu dò đầu buổi: ${b.probeAccuracy ?? "chưa có"}${b.probeAccuracy !== null ? "%" : ""}`,
    `- Số lần phải giảng lại trung bình mỗi buổi: ${b.repairsPerSession}`,
    b.practice.sessions
      ? `- Luyện tập: ${b.practice.sessions} buổi, giải được ${b.practice.solved} bài, độ khó trung bình cuối buổi ${b.practice.avgLevel}/5, ${b.practice.hintsPerAttempt === null ? "chưa nộp lần nào" : `${b.practice.hintsPerAttempt} gợi ý mỗi lần nộp`}, xem lời giải ${b.practice.gaveUp} lần`
      : "- Chưa luyện tập",
    b.cards.total ? `- Thẻ ôn: ${b.cards.total} thẻ, ${b.cards.reviews} lượt ôn, quên ${b.cards.lapses} lần` : "- Chưa có thẻ ôn",
    `- Phút tập trung 14 ngày qua: ${b.focusMinutes14d}`,
  ].join("\n");
}

export const AdaptProposal = z.strictObject({
  observations: z.array(z.string()),
  changes: z.array(z.strictObject({ kind: z.enum(["add", "remove"]), adjustment: z.string() })),
  experiment: z.strictObject({ hypothesis: z.string(), try: z.string(), measure: z.string(), metric: MetricId, sessions: z.number().int().min(2).max(6) }).nullable(),
  previousVerdict: z.strictObject({ status: z.enum(["kept", "adjusted", "dropped", "inconclusive"]), reason: z.string() }).nullable(),
}).refine((a) => a.previousVerdict?.status !== "adjusted" || a.experiment !== null, {
  message: "Khi điều chỉnh, cần đề xuất thử nghiệm mới.", path: ["experiment"],
});
export type AdaptProposal = z.infer<typeof AdaptProposal>;

const sample = (m?: MetricSample) => m ? `${m.value ?? "chưa có"} (n=${m.n})` : "chưa ghi nhận";

/**
 * Luật kết luận, kiểm cả lúc đề xuất lẫn lúc áp dụng (trình duyệt gửi lại đề xuất đã sửa cũng không lách được):
 * kết luận (giữ, điều chỉnh, bỏ) chỉ khi đã thử đủ số buổi định thử; giữ và điều chỉnh còn cần ít nhất 3 mẫu. Đủ buổi mà
 * chỉ số vẫn dưới 3 mẫu (không đo được) thì cho bỏ, kẻo thử nghiệm kẹt mãi và không mở được cái mới.
 */
function guardProposal(a: AdaptProposal, running: Experiment | undefined, p: Progress | undefined): AdaptProposal {
  if (!running || !p) return { ...a, previousVerdict: null };
  const v = a.previousVerdict;
  if (v?.status === "inconclusive") return { ...a, experiment: null };
  const done = p.elapsed >= running.sessions;
  const few = !!p.current && p.current.n < 3;
  const allowed = !!v && done && (!few || v.status === "dropped");
  if (allowed) return a;
  if (!v && !few) return { ...a, experiment: null };
  const why = [!done && `mới xong ${p.elapsed}/${running.sessions} buổi`, few && `mới có ${p.current!.n} mẫu, cần ít nhất 3`].filter(Boolean).join("; ");
  return { ...a, experiment: null, previousVerdict: { status: "inconclusive", reason: `${why.charAt(0).toUpperCase()}${why.slice(1)}.` } };
}

/** Ngày (YYYY-MM-DD) theo múi giờ của người học: server trong WSL chạy giờ UTC. Múi giờ lạ thì theo giờ server. */
export function dayIn(iso: string, timeZone?: string): string {
  try {
    return new Date(iso).toLocaleDateString("sv-SE", { timeZone });
  } catch {
    return iso.slice(0, 10);
  }
}

export async function proposeAdaptation(
  profile: LearnerProfile, b: Behavior, sessions: Session[],
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal?: AbortSignal; timeZone?: string },
): Promise<{ proposal: AdaptProposal; usage: UsageEntry }> {
  const running = profile.experiments.find((x) => x.status === "running");
  const progress = running && progressOf(running, sessions);
  const past = profile.experiments.filter((x) => x.status !== "running").slice(-5);
  const prompt = [
    formatProfile(profile, b.calibration),
    formatBehavior(b),
    running ? `# Thử nghiệm đang chạy\nGiả thuyết: ${running.hypothesis}\nĐang thử: ${running.try}\nĐo bằng: ${running.measure}\nĐã xong ${progress!.elapsed}/${running.sessions} buổi học hay luyện tạo sau khi bắt đầu (${dayIn(running.startedAt, d.timeZone)}).` : "",
    running?.metric ? `Chỉ số chính: ${METRICS[running.metric]} (${running.metric})\nTrước: ${sample(running.baseline)} → Trong thử nghiệm: ${sample(progress!.current)}` : "",
    past.length ? `# Thử nghiệm trước\n${past.map((x) => `- ${x.try}: ${x.status !== "running" && VERDICTS[x.status]}${x.verdict ? ` (${x.verdict})` : ""}`).join("\n")}` : "",
    "# Việc cần làm\nĐề xuất chỉnh cách dạy theo hướng dẫn vai trò.",
  ].filter(Boolean).join("\n\n");
  const ref = d.settings.roles.adapter;
  const engine = d.engineFor(ref);
  const res = await runStructured(engine, {
    role: "adapter", expect: "adapt", system: await buildSystemPrompt("adapter", d.settings.enabledMethods), prompt,
    model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal,
    meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, AdaptProposal, (o) => (!o.observations.length ? ["Cần ít nhất một quan sát từ số liệu."] : []));
  return { proposal: guardProposal(res.output, running, progress), usage: { at: new Date().toISOString(), role: "adapter", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage } };
}

/** Áp đề xuất người học đã chọn: sửa danh sách chỉnh cách dạy, khép thử nghiệm cũ, mở thử nghiệm mới. */
export function applyAdaptation(p: LearnerProfile, proposal: AdaptProposal, sessions: Session[], now = new Date().toISOString()): LearnerProfile {
  const running = p.experiments.find((x) => x.status === "running");
  const start = Date.parse(now);
  const before = metricsFor(sessions.filter((s) => Date.parse(s.createdAt) < start));
  // Số buổi học đã xong (mẫu của số lần giảng lại mỗi buổi là các buổi học đã xong).
  const finished = before.repairs_per_session.n;
  const a = guardProposal(proposal, running, running && progressOf(running, sessions));
  let adj = [...p.teachingAdjustments];
  for (const c of a.changes) {
    const t = c.adjustment.trim();
    if (!t) continue;
    if (c.kind === "remove") adj = adj.filter((x) => x.trim() !== t);
    else if (!adj.includes(t)) adj.push(t);
  }
  const verdict = a.previousVerdict;
  const experiments: Experiment[] = p.experiments.map((x) => {
    if (x !== running || !verdict) return x;
    return { ...x, status: verdict.status === "inconclusive" ? "running" : verdict.status, verdict: verdict.reason };
  });
  if (a.experiment) {
    experiments.push({
      id: randomUUID().slice(0, 8), ...a.experiment, baseline: before[a.experiment.metric],
      startedAt: now, sessionsAtStart: finished, status: "running", verdict: null,
    });
  }
  return { ...p, teachingAdjustments: adj, experiments, adaptedAt: now, updatedAt: now };
}
