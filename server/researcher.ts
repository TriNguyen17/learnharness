// Vai researcher: tìm nguồn đáng đọc trên web (chỉ khi người học bấm nút), rồi server tự kiểm lại từng link.
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { z } from "zod";
import type { ModelRef, Settings, Source, UsageEntry } from "../shared/schemas";
import { buildSystemPrompt } from "./agents/prompts";
import { runStructured } from "./engines/structured";
import { EngineError, type Engine } from "./engines/types";

const Found = z.strictObject({
  sources: z.array(z.strictObject({
    title: z.string(), url: z.string(), type: z.enum(["book", "paper", "article", "video", "course", "docs"]),
    why: z.string(), level: z.enum(["beginner", "intermediate", "advanced"]), priority: z.number().int().min(1).max(3),
  })),
});

/** Một địa chỉ IPv6 (Node đã xác nhận là IPv6) thành 8 nhóm 16 bit; nhận cả dạng có IPv4 ở cuối (::ffff:127.0.0.1). */
function ipv6Groups(ip: string): number[] | null {
  const halves = ip.toLowerCase().replace(/%.*$/, "").split("::");
  if (halves.length > 2) return null;
  const groups = (part: string): number[] | null => {
    if (!part) return [];
    const out: number[] = [];
    for (const seg of part.split(":")) {
      if (seg.includes(".")) {
        if (isIP(seg) !== 4) return null;
        const [a, b, c, d] = seg.split(".").map(Number);
        out.push((a << 8) | b, (c << 8) | d);
      } else if (/^[0-9a-f]{1,4}$/.test(seg)) {
        out.push(parseInt(seg, 16));
      } else {
        return null;
      }
    }
    return out;
  };
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  return fill >= 1 ? [...head, ...Array<number>(fill).fill(0), ...tail] : null;
}

/**
 * Địa chỉ không được gọi tới khi kiểm link. IPv4: loopback, mạng riêng, link-local, CGNAT, 0/8, multicast, dải dành riêng
 * và 198.18.0.0/15 (phần mềm VPN/TUN như Clash dùng làm fake-IP trên chính máy này).
 * IPv6 chỉ cho dải unicast toàn cầu 2000::/3, trừ 2001::/32 (Teredo) và 2002::/16 (6to4), vì cả hai nhúng một IPv4 bất kỳ,
 * cùng 2001:db8::/32 và 3fff::/20 (tài liệu): mọi dải khác (::1, ::ffff:IPv4 ở mọi cách viết, NAT64, ULA, link-local,
 * site-local…) đều chặn. Không phải IP thì cũng chặn.
 */
export function isPrivateAddress(ip: string): boolean {
  const h = ip.replace(/^\[|\]$/g, "");
  const version = isIP(h);
  if (version === 4) {
    const [a, b] = h.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19));
  }
  if (version !== 6) return true;
  const g = ipv6Groups(h);
  if (!g || (g[0] & 0xe000) !== 0x2000) return true;
  return (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) || g[0] === 0x2002 || (g[0] === 0x3fff && (g[1] & 0xf000) === 0);
}

/**
 * dns.lookup có chặn: kiểm địa chỉ ngay lúc mở kết nối, nên tên miền đổi IP giữa hai lần phân giải (DNS rebinding) cũng
 * không lọt. Một địa chỉ bị chặn là chặn cả tên miền.
 */
function guardedLookup(allow: (address: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    const done = callback as (err: Error | null, address?: string | LookupAddress[], family?: number) => void;
    dnsLookup(hostname, { ...options, all: true }, (err, list) => {
      if (err) return done(err);
      if (!list.length || list.some((a) => !allow(a.address))) {
        return done(Object.assign(new Error(`Không kiểm link trỏ vào máy này hay mạng nội bộ (${hostname}).`), { code: "EBLOCKED" }));
      }
      if (options.all) done(null, list);
      else done(null, list[0].address, list[0].family);
    });
  };
}

/** Gửi GET, chỉ đọc mã trạng thái và Location rồi đóng kết nối (không tải nội dung, không tự theo redirect). */
function probe(u: URL, lookup: LookupFunction, signal: AbortSignal): Promise<{ status: number; location: string | null }> {
  return new Promise((resolve, reject) => {
    const send = u.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(u, { method: "GET", agent: false, lookup, signal, headers: { "user-agent": "Mozilla/5.0 (LearnHarness link check)" } }, (res) => {
      resolve({ status: res.statusCode ?? 0, location: typeof res.headers.location === "string" ? res.headers.location : null });
      res.destroy();
    });
    req.on("error", reject);
    req.end();
  });
}

const MAX_REDIRECTS = 5;

/**
 * Kiểm link: 2xx là ok, 404/410 là chết, còn lại (403, hết giờ, lỗi mạng) là chưa rõ.
 * URL do model viết sau khi đọc trang web lạ, nên có thể bị cài: không gọi vào máy này hay mạng nội bộ. Địa chỉ IP viết
 * thẳng được kiểm trước khi gửi, tên miền được kiểm lúc mở kết nối, redirect được theo từng bước và kiểm lại từng bước;
 * link như vậy là chưa rõ. `allow` chỉ đổi trong test (kiểm với server cục bộ). Hủy `signal` thì thôi chờ.
 */
export async function checkLinks(
  urls: string[], timeoutMs = 10_000, opts: { signal?: AbortSignal; allow?: (address: string) => boolean } = {},
): Promise<Source["link"][]> {
  const allow = opts.allow ?? ((a: string) => !isPrivateAddress(a));
  const lookup = guardedLookup(allow);
  return Promise.all(urls.map(async (start) => {
    try {
      const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(opts.signal ? [opts.signal] : [])]);
      let u = new URL(start);
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (u.protocol !== "http:" && u.protocol !== "https:") return "unknown";
        const host = u.hostname.replace(/^\[|\]$/g, "");
        if (isIP(host) && !allow(host)) return "unknown";
        const r = await probe(u, lookup, signal);
        if (r.status >= 300 && r.status < 400 && r.location) {
          u = new URL(r.location, u);
          continue;
        }
        return r.status >= 200 && r.status < 300 ? "ok" : r.status === 404 || r.status === 410 ? "dead" : "unknown";
      }
      return "unknown";
    } catch {
      return "unknown";
    }
  }));
}

export async function research(
  topic: { goal: string; context: string; steps: string[]; subject: string | null },
  d: { settings: Settings; engineFor: (r: ModelRef) => Engine; signal?: AbortSignal; checkLinks?: (urls: string[], signal?: AbortSignal) => Promise<Source["link"][]> },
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
  const urls = found.map((s) => s.url);
  const links = await (d.checkLinks ? d.checkLinks(urls, d.signal) : checkLinks(urls, undefined, { signal: d.signal }));
  // Hủy lúc đang kiểm link thì mọi link thành "chưa rõ": dừng hẳn, không để nguồn chưa kiểm xong đè lên nguồn cũ.
  if (d.signal?.aborted) throw new EngineError("Đã dừng.", true);
  const at = new Date().toISOString();
  const okFirst = (l: Source["link"]) => (l === "ok" ? 0 : 1);
  const sources: Source[] = found.map((s, i) => ({ ...s, link: links[i], checkedAt: at })).sort((a, b) => a.priority - b.priority || okFirst(a.link) - okFirst(b.link));
  const usage: UsageEntry = { at, role: "researcher", engine: engine.id, model: res.model ?? ref.model, effort: ref.effort, durationMs: res.durationMs, ...res.usage };
  return { sources, usage };
}
