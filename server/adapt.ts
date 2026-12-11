// "Thử nghiệm" (Scott Young): đọc hành vi học thật, đề xuất chỉnh cách dạy và một thử nghiệm nhỏ có cách đo.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { computeCalibration } from "../shared/grading";
import type { Calibration, LearnerProfile, ModelRef, Session, Settings, UsageEntry } from "../shared/schemas";
import { formatProfile } from "./agents/context";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";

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

/** Số liệu hành vi, tính thuần từ dữ liệu đã lưu (không gọi AI). */
export function behaviorStats(i: { sessions: Session[]; cards: { srs: { lapses: number; reps: number } }[]; focus: { minutes: number; at: string }[] }): Behavior {
  const learn = i.sessions.filter((s) => s.kind === "learn");
  const done = learn.filter((s) => s.phase === "done");
  const byRole = (role: string) => {
    let right = 0, total = 0;
    for (const s of learn) {
      const roles = new Map(s.events.flatMap((e) => (e.type === "question" ? [[e.question.id, e.role] as const] : [])));
      for (const e of s.events) if (e.type === "answer" && e.correct !== null && roles.get(e.answer.questionId) === role) { total++; if (e.correct) right++; }
    }
    return pct(right, total);
  };
  const repairs = done.reduce((n, s) => n + s.events.filter((e) => e.type === "explanation" && e.isRepair).length, 0);
  const pr = i.sessions.filter((s) => s.kind === "practice" && s.practice);
  const attempts = pr.reduce((n, s) => n + s.practice!.attempts, 0);
  const since = Date.now() - 14 * 86_400_000;
  return {
    finished: done.length,
    calibration: computeCalibration(i.sessions),
    checkAccuracy: byRole("check"),
    probeAccuracy: byRole("probe"),
    repairsPerSession: done.length ? Math.round((repairs / done.length) * 10) / 10 : 0,
    practice: {
      sessions: pr.length,
      avgLevel: pr.length ? Math.round((pr.reduce((n, s) => n + s.practice!.level, 0) / pr.length) * 10) / 10 : null,
      solved: pr.reduce((n, s) => n + s.practice!.solved, 0),
      hintsPerAttempt: attempts ? Math.round((pr.reduce((n, s) => n + s.practice!.hintsUsed, 0) / attempts) * 10) / 10 : null,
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
  experiment: z.strictObject({ hypothesis: z.string(), try: z.string(), measure: z.string(), sessions: z.number().int().min(2).max(6) }).nullable(),
  previousVerdict: z.strictObject({ status: z.enum(["kept", "dropped"]), reason: z.string() }).nullable(),
});
export type AdaptProposal = z.infer<typeof AdaptProposal>;

export async function proposeAdaptation(
  profile: LearnerProfile, b: Behavior,
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal?: AbortSignal },
): Promise<{ proposal: AdaptProposal; usage: UsageEntry }> {
  const running = profile.experiments.find((x) => x.status === "running");
  const past = profile.experiments.filter((x) => x.status !== "running").slice(-5);
  const prompt = [
    formatProfile(profile, b.calibration),
    formatBehavior(b),
    running ? `# Thử nghiệm đang chạy\nGiả thuyết: ${running.hypothesis}\nĐang thử: ${running.try}\nĐo bằng: ${running.measure}\nĐã học ${b.finished - running.sessionsAtStart}/${running.sessions} buổi kể từ khi bắt đầu (${running.startedAt.slice(0, 10)}).` : "",
    past.length ? `# Thử nghiệm trước\n${past.map((x) => `- ${x.try}: ${x.status === "kept" ? "giữ" : "bỏ"}${x.verdict ? ` (${x.verdict})` : ""}`).join("\n")}` : "",
    "# Việc cần làm\nĐề xuất chỉnh cách dạy theo hướng dẫn vai trò.",
  ].filter(Boolean).join("\n\n");
  const ref = d.settings.roles.adapter;
  const engine = d.engineFor(ref);
  const res = await runStructured(engine, {
    role: "adapter", expect: "adapt", system: await buildSystemPrompt("adapter", d.settings.enabledMethods), prompt,
    model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal,
    meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, AdaptProposal, (o) => (!o.observations.length ? ["Cần ít nhất một quan sát từ số liệu."] : []));
  return { proposal: res.output, usage: { at: new Date().toISOString(), role: "adapter", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage } };
}

/** Áp đề xuất người học đã chọn: sửa danh sách chỉnh cách dạy, khép thử nghiệm cũ, mở thử nghiệm mới. */
export function applyAdaptation(p: LearnerProfile, a: AdaptProposal, finished: number, now = new Date().toISOString()): LearnerProfile {
  let adj = [...p.teachingAdjustments];
  for (const c of a.changes) {
    const t = c.adjustment.trim();
    if (!t) continue;
    if (c.kind === "remove") adj = adj.filter((x) => x.trim() !== t);
    else if (!adj.includes(t)) adj.push(t);
  }
  const experiments = p.experiments.map((x) => {
    if (x.status !== "running") return x;
    if (a.previousVerdict) return { ...x, status: a.previousVerdict.status, verdict: a.previousVerdict.reason };
    return a.experiment ? { ...x, status: "dropped" as const, verdict: "Thay bằng thử nghiệm mới" } : x;
  });
  if (a.experiment) experiments.push({ id: randomUUID().slice(0, 8), ...a.experiment, startedAt: now, sessionsAtStart: finished, status: "running", verdict: null });
  return { ...p, teachingAdjustments: adj, experiments, adaptedAt: now, updatedAt: now };
}
