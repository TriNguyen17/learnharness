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
    const errs = validatePlan(o.items.map((x) => ({ id: x.id, title: x.title, summary: x.goal, dependsOn: x.dependsOn })));
    if (o.items.length > 12) errs.push(`Tối đa 12 buổi (đang có ${o.items.length}).`);
    for (const x of o.items) if (!x.goal.trim()) errs.push(`Buổi ${x.id} thiếu mục tiêu.`);
    return errs;
  });
  // Giữ buổi đã bắt đầu học nếu lộ trình mới còn mục cùng id.
  const started = new Map(i.previous?.items.map((x) => [x.id, x.sessionId]) ?? []);
  const at = new Date().toISOString();
  return {
    roadmap: { goal: i.goal, message: res.output.message, items: res.output.items.map((x) => ({ ...x, sessionId: started.get(x.id) ?? null })), updatedAt: at },
    usage: { at, role: "curriculum", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage },
  };
}

/** Mục cho planner: buổi này nằm ở đâu trong lộ trình, để không dạy tràn sang buổi khác. */
export function roadmapSection(r: Roadmap, itemId: string, phaseOf: Map<string, string>): string {
  const lines = r.items.map((x) => {
    const mark = x.id === itemId ? "→ BUỔI NÀY" : x.sessionId && phaseOf.get(x.sessionId) === "done" ? "đã học" : "sắp tới";
    return `- [${mark}] ${x.title}: ${x.goal}`;
  });
  return `# Vị trí trong lộ trình dài hạn\nMục tiêu dài hạn: ${r.goal}\nChỉ dạy phạm vi của buổi này; phần "sắp tới" để dành cho buổi sau, phần "đã học" coi là nền đã có.\n${lines.join("\n")}`;
}
