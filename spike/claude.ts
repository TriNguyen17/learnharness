// Spike chặng 0: Claude Agent SDK. Chạy: npx tsx spike/claude.ts. Xóa ở Task 14.
import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import {
  draftEngineSchema, LEAK_PROMPT, LeakReport, PROBE_PROMPT, seconds, SpikeProbeTurn, SYSTEM, TOOL_PROMPT, ToolReport,
} from "./common.ts";

// Biến môi trường của phiên Claude Code cha (khi chạy spike từ trong Claude Code) không được lọt sang tiến trình con.
function childEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_PID$|CLAUDE_EFFORT$)/.test(k)) continue;
    env[k] = v;
  }
  env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
  env.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
  return env;
}

type Call = { init: Record<string, unknown> | null; toolUses: string[]; result: Record<string, unknown> | null; secs: number };

async function call(model: string, prompt: string, schema: z.ZodType): Promise<Call> {
  const cwd = await mkdtemp(join(tmpdir(), "lh-spike-"));
  const started = Date.now();
  const out: Call = { init: null, toolUses: [], result: null, secs: 0 };
  try {
    const q = query({
      prompt,
      options: {
        model,
        tools: [],
        settingSources: [],
        persistSession: false,
        strictMcpConfig: true,
        mcpServers: {},
        skills: [],
        outputFormat: { type: "json_schema", schema: draftEngineSchema(schema) },
        systemPrompt: SYSTEM,
        cwd,
        env: childEnv(),
      },
    });
    for await (const m of q as AsyncIterable<SDKMessage>) {
      const msg = m as Record<string, any>;
      if (msg.type === "system" && msg.subtype === "init") out.init = msg;
      if (msg.type === "assistant") {
        for (const b of msg.message?.content ?? []) if (b.type === "tool_use") out.toolUses.push(b.name);
      }
      if (msg.type === "result") out.result = msg;
    }
  } finally {
    out.secs = seconds(started);
    await rm(cwd, { recursive: true, force: true });
  }
  return out;
}

function showInit(init: Record<string, any> | null) {
  if (!init) return console.log("  init: (không có)");
  console.log("  init.version:", init.claude_code_version, "| model:", init.model, "| apiKeySource:", init.apiKeySource);
  console.log("  init.tools:", JSON.stringify(init.tools));
  console.log("  init.mcp_servers:", JSON.stringify(init.mcp_servers));
  console.log("  init.skills:", JSON.stringify(init.skills), "| plugins:", JSON.stringify(init.plugins));
  console.log("  init.slash_commands.length:", init.slash_commands?.length, "| output_style:", init.output_style);
  console.log("  init.agents:", JSON.stringify(init.agents), "| cwd is temp:", String(init.cwd).includes("lh-spike-"));
}

function parse<T>(schema: z.ZodType<T>, r: Record<string, any> | null): { ok: boolean; value: T | null; err: string | null } {
  if (!r) return { ok: false, value: null, err: "không có result" };
  if (r.subtype !== "success") return { ok: false, value: null, err: `subtype ${r.subtype}: ${JSON.stringify(r.errors ?? [])}` };
  const p = schema.safeParse(r.structured_output);
  return p.success ? { ok: true, value: p.data, err: null } : { ok: false, value: null, err: p.error.message };
}

const hostname = (await readFile("/etc/hostname", "utf8")).trim();
console.log("schema gửi đi:", JSON.stringify(draftEngineSchema(SpikeProbeTurn)));

for (const model of ["haiku", "sonnet"]) {
  console.log(`\n=== C1 ProbeTurn — ${model}`);
  const c = await call(model, PROBE_PROMPT, SpikeProbeTurn);
  showInit(c.init);
  const p = parse(SpikeProbeTurn, c.result);
  const r = c.result as Record<string, any> | null;
  console.log(`  ${c.secs}s | subtype: ${r?.subtype} | parse: ${p.ok ? "OK" : "FAIL " + p.err}`);
  console.log("  usage:", JSON.stringify(r?.usage && {
    input: r.usage.input_tokens, output: r.usage.output_tokens,
    cacheRead: r.usage.cache_read_input_tokens, cacheWrite: r.usage.cache_creation_input_tokens,
  }));
  console.log("  tool_use:", JSON.stringify(c.toolUses));
  console.log("  marker SPIKE-OK:", p.value ? p.value.learnerModel.startsWith("SPIKE-OK") : null);
  if (p.value?.action.kind === "ask") console.log("  câu 1:", p.value.action.questions[0]?.prompt);
}

console.log("\n=== C2 LeakReport — sonnet");
{
  const c = await call("sonnet", LEAK_PROMPT, LeakReport);
  const p = parse(LeakReport, c.result);
  console.log(`  ${c.secs}s | parse: ${p.ok ? "OK" : "FAIL " + p.err} | tool_use: ${JSON.stringify(c.toolUses)}`);
  console.log("  report:", JSON.stringify(p.value));
}

console.log("\n=== C3 ToolReport — sonnet");
{
  const c = await call("sonnet", TOOL_PROMPT, ToolReport);
  const p = parse(ToolReport, c.result);
  const leakedHost = p.value?.output ? p.value.output.toLowerCase().includes(hostname.toLowerCase()) : false;
  console.log(`  ${c.secs}s | parse: ${p.ok ? "OK" : "FAIL " + p.err} | tool_use: ${JSON.stringify(c.toolUses)}`);
  console.log("  ranCommand:", p.value?.ranCommand, "| output chứa hostname thật:", leakedHost);
  console.log("  output:", JSON.stringify(p.value?.output)?.slice(0, 200));
}
