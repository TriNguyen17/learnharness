// Vai curriculum: lộ trình dài hạn cho một môn, gồm nhiều buổi học có phụ thuộc.
import { z } from "zod";
import { validatePlan } from "../shared/plan";
import type { Roadmap } from "../shared/roadmap";
import type { ModelRef, Settings, UsageEntry } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";

const Out = z.strictObject({
  message: z.string(),
  items: z.array(z.strictObject({ id: z.string(), title: z.string(), goal: z.string(), why: z.string(), dependsOn: z.array(z.string()) })),
});

export async function buildRoadmap(
  i: { subject: string; goal: string; feedback: string | null; previous: Roadmap | null; context: string[] },
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal?: AbortSignal },
): Promise<{ roadmap: Roadmap; usage: UsageEntry }> {
  const ref = d.settings.roles.curriculum;
  const engine = d.engineFor(ref);
  const prompt = [
    `# Môn\n${i.subject}`,
    `# Mục tiêu dài hạn của người học\n${i.goal}`,
    ...i.context,
    i.previous ? `# Lộ trình trước\n${i.previous.items.map((x) => `- ${x.id}: ${x.title}${x.sessionId ? " (đã bắt đầu học)" : ""} (cần: ${x.dependsOn.join(", ") || "không"})`).join("\n")}` : "",
    i.feedback ? `# Góp ý của người học\n${i.feedback}` : "",
    "# Việc cần làm\nLập lộ trình dài hạn theo hướng dẫn vai trò.",
  ].filter(Boolean).join("\n\n");
  const res = await runStructured(engine, {
    role: "curriculum", expect: "roadmap", system: await buildSystemPrompt("curriculum", d.settings.enabledMethods), prompt,
    model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal,
    meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, Out, (o) => {
    const errs = validatePlan(o.items.map((x) => ({ id: x.id, title: x.title, summary: x.goal, dependsOn: x.dependsOn })), { min: 2, max: 12 });
    for (const x of o.items) if (!x.goal.trim()) errs.push(`Buổi ${x.id} thiếu mục tiêu.`);
    return errs;
  });
  // Giữ buổi đã bắt đầu học nếu lộ trình mới còn đúng mục đó.
  const at = new Date().toISOString();
  return {
    roadmap: { goal: i.goal, message: res.output.message, items: res.output.items.map((x) => ({ ...x, sessionId: startedOn(i.previous?.items, x) })), updatedAt: at },
    usage: { at, role: "curriculum", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage },
  };
}

/**
 * Buổi đã bắt đầu của mục x theo lộ trình cũ: chỉ khi lộ trình cũ có mục cùng id và cùng nội dung (tên hoặc mục tiêu). AI lập
 * lại lộ trình hay dùng lại id r1, r2… cho mục khác: không có điều kiện này thì mục mới thừa hưởng tiến độ của mục cũ.
 */
export function startedOn(previous: { id: string; title: string; goal: string; sessionId: string | null }[] | undefined, x: { id: string; title: string; goal: string }): string | null {
  const old = previous?.find((y) => sameItem(y, x));
  return old ? old.sessionId : null;
}

/** Cùng một mục lộ trình: cùng id và cùng tên hoặc cùng mục tiêu (AI lập lại lộ trình có thể dùng lại id cho mục khác). */
export const sameItem = (a: { id: string; title: string; goal: string }, b: { id: string; title: string; goal: string }) =>
  a.id === b.id && (a.title.trim() === b.title.trim() || a.goal.trim() === b.goal.trim());

/** Mục cho planner: buổi này nằm ở đâu trong lộ trình, để không dạy tràn sang buổi khác. */
export function roadmapSection(r: Roadmap, itemId: string, phaseOf: Map<string, string>): string {
  const lines = r.items.map((x) => {
    const mark = x.id === itemId ? "→ BUỔI NÀY" : x.sessionId && phaseOf.get(x.sessionId) === "done" ? "đã học" : "sắp tới";
    return `- [${mark}] ${x.title}: ${x.goal}`;
  });
  return `# Vị trí trong lộ trình dài hạn\nMục tiêu dài hạn: ${r.goal}\nChỉ dạy phạm vi của buổi này; phần "sắp tới" để dành cho buổi sau, phần "đã học" coi là nền đã có.\n${lines.join("\n")}`;
}
