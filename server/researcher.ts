// Vai researcher: tìm nguồn đáng đọc trên web (chỉ khi người học bấm nút), rồi server tự kiểm lại từng link.
import { z } from "zod";
import type { ModelRef, Settings, Source, UsageEntry } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import type { Engine } from "./engines/types";

const Found = z.strictObject({
  sources: z.array(z.strictObject({
    title: z.string(), url: z.string(), type: z.enum(["book", "paper", "article", "video", "course", "docs"]),
    why: z.string(), level: z.enum(["beginner", "intermediate", "advanced"]), priority: z.number().int().min(1).max(3),
  })),
});

/** Kiểm link: theo redirect; 2xx là ok, 404/410 là chết, còn lại (403, hết giờ, lỗi mạng) là chưa rõ. */
export async function checkLinks(urls: string[], timeoutMs = 10_000): Promise<Source["link"][]> {
  return Promise.all(urls.map(async (u) => {
    try {
      const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "Mozilla/5.0 (LearnHarness link check)" } });
      void r.body?.cancel();
      return r.ok ? "ok" : r.status === 404 || r.status === 410 ? "dead" : "unknown";
    } catch {
      return "unknown";
    }
  }));
}

export async function research(
  topic: { goal: string; context: string; steps: string[]; subject: string | null },
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal?: AbortSignal },
): Promise<{ sources: Source[]; usage: UsageEntry }> {
  const ref = d.settings.roles.researcher;
  const engine = d.engineFor(ref);
  const prompt = [
    `# Người học muốn\n${topic.goal}${topic.context ? `\nBối cảnh: ${topic.context}` : ""}`,
    topic.subject ? `# Môn\n${topic.subject}` : "",
    topic.steps.length ? `# Các bước trong lộ trình\n${topic.steps.map((s) => `- ${s}`).join("\n")}` : "",
    "# Việc cần làm\nTìm 5–10 nguồn đáng đọc theo hướng dẫn vai trò. Dùng WebSearch để tìm và WebFetch để mở kiểm từng trang trước khi đưa vào.",
  ].filter(Boolean).join("\n\n");
  const res = await runStructured(engine, {
    role: "researcher", expect: "research", system: await buildSystemPrompt("researcher", []), prompt,
    model: ref.model, effort: ref.effort, signal: d.signal ?? new AbortController().signal, tools: ["WebSearch", "WebFetch"], maxTurns: 24,
    meta: { sessionId: "", goalType: "deep", currentNodeId: null, nextNodeId: null },
  }, Found, (o) => {
    const errs: string[] = [];
    if (o.sources.length < 3) errs.push("Cần ít nhất 3 nguồn.");
    for (const s of o.sources) if (!/^https?:\/\//.test(s.url)) errs.push(`URL không hợp lệ: ${s.url}`);
    return errs;
  });
  const found = res.output.sources.slice(0, 10);
  const links = await checkLinks(found.map((s) => s.url));
  const at = new Date().toISOString();
  const sources: Source[] = found.map((s, i) => ({ ...s, link: links[i], checkedAt: at })).sort((a, b) => a.priority - b.priority || (a.link === "ok" ? -1 : 1));
  const usage: UsageEntry = { at, role: "researcher", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage };
  return { sources, usage };
}
