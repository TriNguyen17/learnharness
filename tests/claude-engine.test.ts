import { mkdtemp, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { childEnv, ClaudeEngine } from "../server/engines/claude";
import { FakeEngine } from "../server/engines/fake";
import { createEngineResolver } from "../server/engines/registry";
import { EngineError, type EngineRequest } from "../server/engines/types";

const req = (over: Partial<EngineRequest> = {}): EngineRequest => ({
  role: "teacher", expect: "explain", system: "Bạn là gia sư.", prompt: "Giảng đi", schema: { type: "object" }, model: null, effort: null,
  signal: new AbortController().signal, meta: { sessionId: "s1", goalType: "deep", currentNodeId: "n1", nextNodeId: null }, ...over,
});

const init = { type: "system", subtype: "init", tools: ["StructuredOutput"] };
const success = (structured_output: unknown) => ({
  type: "result", subtype: "success", is_error: false, structured_output,
  usage: { input_tokens: 11, output_tokens: 22, cache_read_input_tokens: 33, cache_creation_input_tokens: 44 },
});

/** query giả: ghi lại tham số, phát lần lượt các thông điệp; cwdSeen ghi lại thư mục tạm lúc đang chạy. */
function fakeQuery(messages: unknown[] | ((opts: any) => AsyncGenerator<unknown>)) {
  const calls: any[] = [];
  const cwdSeen: { existed: boolean | null } = { existed: null };
  const fn = (args: any) => {
    calls.push(args);
    if (typeof messages === "function") return messages(args.options);
    return (async function* () {
      cwdSeen.existed = (await stat(args.options.cwd).then(() => true, () => false));
      for (const m of messages) yield m;
    })();
  };
  return { fn: fn as any, calls, cwdSeen };
}

test("ClaudeEngine passes tools [], settingSources [], persistSession false, strictMcpConfig true, mcpServers {}, skills [], outputFormat json_schema, systemPrompt, model 'sonnet' when null, effort when set, a fresh empty cwd", async () => {
  const q = fakeQuery([init, success({ ok: 1 })]);
  const tmpRoot = await mkdtemp(join(tmpdir(), "lh-ce-"));
  await new ClaudeEngine({ query: q.fn, tmpRoot }).run(req());
  const o = q.calls[0].options;
  expect(q.calls[0].prompt).toBe("Giảng đi");
  expect(o.tools).toEqual([]);
  expect(o.settingSources).toEqual([]);
  expect(o.persistSession).toBe(false);
  expect(o.strictMcpConfig).toBe(true);
  expect(o.mcpServers).toEqual({});
  expect(o.skills).toEqual([]);
  expect(o.outputFormat).toEqual({ type: "json_schema", schema: { type: "object" } });
  expect(o.systemPrompt).toBe("Bạn là gia sư.");
  expect(o.model).toBe("sonnet");
  expect(o.effort).toBeUndefined();
  expect(o.cwd.startsWith(join(tmpRoot, "lh-"))).toBe(true);
  expect(q.cwdSeen.existed).toBe(true);
  expect(o.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1");
  await new ClaudeEngine({ query: q.fn, tmpRoot }).run(req({ model: "opus", effort: "xhigh" }));
  expect(q.calls[1].options.model).toBe("opus");
  expect(q.calls[1].options.effort).toBe("xhigh");
});

test("childEnv drops CLAUDECODE, CLAUDE_PID, CLAUDE_EFFORT and CLAUDE_CODE_* but keeps PATH, HOME, CLAUDE_CONFIG_DIR; sets CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 and ENABLE_CLAUDEAI_MCP_SERVERS=false", () => {
  const env = childEnv({
    PATH: "/bin", HOME: "/home/x", CLAUDE_CONFIG_DIR: "/c", CLAUDECODE: "1", CLAUDE_PID: "9", CLAUDE_EFFORT: "max",
    CLAUDE_CODE_SESSION_ID: "abc", CLAUDE_CODE_MESSAGING_SOCKET: "/s",
  });
  expect(env).toEqual({
    PATH: "/bin", HOME: "/home/x", CLAUDE_CONFIG_DIR: "/c", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  });
});

test("ClaudeEngine returns structured_output and maps usage input/output/cache_read/cache_creation", async () => {
  const q = fakeQuery([init, { type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput" }] } }, success({ a: [1, 2] })]);
  const r = await new ClaudeEngine({ query: q.fn }).run(req({ model: "haiku" }));
  expect(r.output).toEqual({ a: [1, 2] });
  expect(r.usage).toEqual({ input: 11, output: 22, cacheRead: 33, cacheWrite: 44 });
  expect(r.model).toBe("haiku");
  expect(r.durationMs).toBeGreaterThanOrEqual(0);
});

test("ClaudeEngine: error result subtype → EngineError; auth error → 'Claude Code chưa đăng nhập…'; rate limit → 'Claude: đã chạm hạn mức gói…'; abort → 'Đã dừng.'", async () => {
  const run = (msgs: unknown[] | ((o: any) => AsyncGenerator<unknown>), r = req()) => new ClaudeEngine({ query: fakeQuery(msgs).fn }).run(r).catch((e) => e);

  const e1 = await run([init, { type: "result", subtype: "error_max_structured_output_retries", is_error: true, errors: [] }]);
  expect(e1).toBeInstanceOf(EngineError);
  expect(e1.message).toBe("Claude: error_max_structured_output_retries");
  expect(e1.retryable).toBe(true);
  const e1b = await run([init, { type: "result", subtype: "error_during_execution", is_error: true, errors: ["x"] }]);
  expect(e1b.retryable).toBe(false);

  const e2 = await run([init, { type: "assistant", error: "authentication_failed", message: { content: [] } }, { type: "result", subtype: "success", is_error: true, result: "401" }]);
  expect(e2).toBeInstanceOf(EngineError);
  expect(e2.message.startsWith("Claude Code chưa đăng nhập")).toBe(true);

  const e3 = await run([init, { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1765400000 } }, { type: "result", subtype: "success", is_error: true, result: "limit" }]);
  expect(e3.message.startsWith("Claude: đã chạm hạn mức gói")).toBe(true);
  const e3b = await run([init, { type: "assistant", error: "rate_limit", message: { content: [] } }, { type: "result", subtype: "success", is_error: true }]);
  expect(e3b.message.startsWith("Claude: đã chạm hạn mức gói")).toBe(true);

  const e4 = await run([init, success(undefined)]);
  expect(e4.message).toBe("Claude không trả JSON");
  expect(e4.retryable).toBe(true);

  const ac = new AbortController();
  const e5 = await run(async function* (opts) {
    yield init;
    ac.abort();
    await new Promise((r) => setTimeout(r, 5));
    if (opts.abortController.signal.aborted) throw new Error("aborted by user");
    yield success({});
  }, req({ signal: ac.signal }));
  expect(e5).toBeInstanceOf(EngineError);
  expect(e5.message).toBe("Đã dừng.");
});

test("ClaudeEngine deletes its temp dir after success and after failure", async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), "lh-ce-"));
  await new ClaudeEngine({ query: fakeQuery([init, success({})]).fn, tmpRoot }).run(req());
  expect(await readdir(tmpRoot)).toEqual([]);
  await new ClaudeEngine({ query: fakeQuery([init, { type: "result", subtype: "error_during_execution", is_error: true, errors: [] }]).fn, tmpRoot }).run(req()).catch(() => {});
  expect(await readdir(tmpRoot)).toEqual([]);
});

test("createEngineResolver returns a FakeEngine for every ref when LH_ENGINE=fake, otherwise a ClaudeEngine", () => {
  const fake = createEngineResolver({ LH_ENGINE: "fake" });
  expect(fake({ engine: "claude", model: "opus", effort: null })).toBeInstanceOf(FakeEngine);
  const real = createEngineResolver({});
  expect(real({ engine: "claude", model: "opus", effort: null })).toBeInstanceOf(ClaudeEngine);
});

test("ClaudeEngine sends attachments as image/document blocks before the text in one user message", async () => {
  const q = fakeQuery([init, success({ text: "x" })]);
  const tmpRoot = await mkdtemp(join(tmpdir(), "lh-ce-"));
  await new ClaudeEngine({ query: q.fn, tmpRoot }).run(req({ prompt: "Chép lại", attachments: [{ mediaType: "image/png", data: "AAA" }, { mediaType: "application/pdf", data: "BBB" }] }));
  const prompt = q.calls[0].prompt;
  expect(typeof prompt).not.toBe("string");
  const msgs: any[] = [];
  for await (const m of prompt) msgs.push(m);
  expect(msgs).toHaveLength(1);
  expect(msgs[0].type).toBe("user");
  expect(msgs[0].message.role).toBe("user");
  expect(msgs[0].message.content).toEqual([
    { type: "image", source: { type: "base64", media_type: "image/png", data: "AAA" } },
    { type: "document", source: { type: "base64", media_type: "application/pdf", data: "BBB" } },
    { type: "text", text: "Chép lại" },
  ]);
});

test("ClaudeEngine streams StructuredOutput partial_json to onDraft only when asked, resetting on a new StructuredOutput block", async () => {
  const ev = (event: unknown) => ({ type: "stream_event", event });
  const msgs = [
    init,
    ev({ type: "content_block_start", index: 0, content_block: { type: "thinking" } }),
    ev({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } }),
    ev({ type: "content_block_start", index: 1, content_block: { type: "tool_use", name: "StructuredOutput" } }),
    ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"markdown": "ab' } }),
    ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: 'c"}' } }),
    ev({ type: "content_block_start", index: 1, content_block: { type: "text" } }),
    ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "lạc" } }),
    ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", name: "StructuredOutput" } }),
    ev({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"mark' } }),
    success({ markdown: "abc" }),
  ];
  const seen: string[] = [];
  const q = fakeQuery(msgs);
  const r = await new ClaudeEngine({ query: q.fn }).run(req({ onDraft: (j) => seen.push(j) }));
  expect(r.output).toEqual({ markdown: "abc" });
  expect(q.calls[0].options.includePartialMessages).toBe(true);
  expect(seen).toEqual(['{"markdown": "ab', '{"markdown": "abc"}', '{"mark']);

  const q2 = fakeQuery(msgs);
  await new ClaudeEngine({ query: q2.fn }).run(req());
  expect(q2.calls[0].options.includePartialMessages).toBeUndefined();

  const q3 = fakeQuery(msgs);
  const r3 = await new ClaudeEngine({ query: q3.fn }).run(req({ onDraft: () => { throw new Error("ui hỏng"); } }));
  expect(r3.output).toEqual({ markdown: "abc" });
});

test("ClaudeEngine stops a turn when Claude Code goes silent for too long, with a retryable Vietnamese error", async () => {
  const silent = (opts: any) => (async function* () {
    yield init;
    const signal: AbortSignal = opts.abortController.signal;
    if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    throw new Error("aborted by SDK");
  })();
  const t0 = Date.now();
  const e = await new ClaudeEngine({ query: fakeQuery(silent).fn, idleMs: 40, totalMs: 5000 }).run(req()).catch((x) => x);
  expect(e).toBeInstanceOf(EngineError);
  expect(e.message).toContain("không phản hồi");
  expect(e.retryable).toBe(true);
  expect(Date.now() - t0).toBeLessThan(2000);
  // Người học bấm Dừng vẫn báo "Đã dừng." chứ không phải hết giờ.
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  const stopped = await new ClaudeEngine({ query: fakeQuery(silent).fn, idleMs: 5000, totalMs: 5000 }).run(req({ signal: ac.signal })).catch((x) => x);
  expect(stopped.message).toBe("Đã dừng.");
  // Bấm Dừng ngay lúc engine đang chuẩn bị (tạo thư mục tạm): không được mất tín hiệu và chờ tới hết giờ.
  const early = new AbortController();
  const t1 = Date.now();
  const running = new ClaudeEngine({ query: fakeQuery(silent).fn, idleMs: 5000, totalMs: 5000 }).run(req({ signal: early.signal })).catch((x) => x);
  early.abort();
  expect((await running).message).toBe("Đã dừng.");
  expect(Date.now() - t1).toBeLessThan(2000);
});
