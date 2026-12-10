// Vai researcher: tìm nguồn đáng đọc trên web (chỉ khi người học bấm nút), rồi server tự kiểm lại từng link.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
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

/** Địa chỉ trong máy hoặc trong mạng nội bộ: loopback, mạng riêng, link-local, CGNAT, multicast, IPv6 ULA… */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.toLowerCase().startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const x = ip.toLowerCase();
  return x === "::" || x === "::1" || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith("ff");
}

/** Host có ra Internet không. Tên miền thì tra DNS: tên trỏ về địa chỉ nội bộ cũng bị chặn. */
async function isPublicHost(hostname: string): Promise<boolean> {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return false;
  if (isIP(h)) return !isPrivateAddress(h);
  try {
    const all = await lookup(h, { all: true });
    return all.length > 0 && all.every((a) => !isPrivateAddress(a.address));
  } catch {
    return false;
  }
}

const MAX_REDIRECTS = 5;

/**
 * Kiểm link: 2xx là ok, 404/410 là chết, còn lại (403, hết giờ, lỗi mạng) là chưa rõ.
 * URL do model viết sau khi đọc trang web lạ, nên có thể bị cài: không gọi vào máy này hay mạng nội bộ (kể cả qua
 * redirect, tự theo từng bước để kiểm từng địa chỉ); link như vậy là chưa rõ. allowPrivate chỉ dùng cho test.
 */
export async function checkLinks(urls: string[], timeoutMs = 10_000, opts: { allowPrivate?: boolean } = {}): Promise<Source["link"][]> {
  return Promise.all(urls.map(async (start) => {
    try {
      const signal = AbortSignal.timeout(timeoutMs);
      let u = new URL(start);
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (u.protocol !== "http:" && u.protocol !== "https:") return "unknown";
        if (!opts.allowPrivate && !(await isPublicHost(u.hostname))) return "unknown";
        const r = await fetch(u, { redirect: "manual", signal, headers: { "user-agent": "Mozilla/5.0 (LearnHarness link check)" } });
        void r.body?.cancel();
        const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
        if (to) {
          u = new URL(to, u);
          continue;
        }
        return r.ok ? "ok" : r.status === 404 || r.status === 410 ? "dead" : "unknown";
      }
      return "unknown";
    } catch {
      return "unknown";
    }
  }));
}

export async function research(
  topic: { goal: string; context: string; steps: string[]; subject: string | null },
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal?: AbortSignal; checkLinks?: (urls: string[]) => Promise<Source["link"][]> },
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
  const links = await (d.checkLinks ?? checkLinks)(found.map((s) => s.url));
  const at = new Date().toISOString();
  const sources: Source[] = found.map((s, i) => ({ ...s, link: links[i], checkedAt: at })).sort((a, b) => a.priority - b.priority || (a.link === "ok" ? -1 : 1));
  const usage: UsageEntry = { at, role: "researcher", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage };
  return { sources, usage };
}
