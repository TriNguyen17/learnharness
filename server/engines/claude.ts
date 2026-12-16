import { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EngineError, IDLE_MS, TOTAL_MS, safeDraft, watchdog, type Engine, type EngineRequest, type EngineResult } from "./types";
import { DEFAULT_MODEL } from "../../shared/session-model";

/**
 * Biến môi trường cho tiến trình Claude Code con: bỏ biến của phiên Claude Code cha, tắt CLAUDE.md và connector claude.ai.
 * Bỏ cả khóa API trong shell: có khóa thì Claude Code tính tiền API thay vì dùng gói thuê bao đã đăng nhập.
 */
export function childEnv(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    if (k === "ANTHROPIC_API_KEY" || k === "ANTHROPIC_AUTH_TOKEN") continue;
    if (k !== "CLAUDE_CODE_OAUTH_TOKEN" && /^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_PID$|CLAUDE_EFFORT$)/.test(k)) continue;
    out[k] = v;
  }
  out.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
  out.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
  return out;
}

const AUTH_ERRORS = new Set(["authentication_failed", "oauth_org_not_allowed", "account_on_hold", "verification_required", "cloud_credential_error"]);
const LIMIT_ERRORS = new Set(["rate_limit", "billing_error"]);

const authError = () => new EngineError("Claude Code chưa đăng nhập hoặc phiên đăng nhập đã hết hạn. Mở terminal, chạy `claude` rồi gõ /login.", false);
const limitError = (resetsAt?: number) => new EngineError(
  `Claude: đã chạm hạn mức gói.${resetsAt ? ` Hạn mức làm mới lúc ${new Date(resetsAt * 1000).toLocaleString("vi-VN")}.` : ""} Có thể đổi sang model nhẹ hơn (sonnet, haiku) trong Cài đặt.`,
  false,
);

/** Một tin nhắn người dùng gồm ảnh/PDF rồi tới chữ: dạng prompt nhiều phần của Agent SDK. */
async function* withAttachments(text: string, files: { mediaType: string; data: string }[]) {
  yield {
    type: "user" as const,
    session_id: "",
    parent_tool_use_id: null,
    message: {
      role: "user" as const,
      content: [
        ...files.map((f) => ({
          type: f.mediaType === "application/pdf" ? ("document" as const) : ("image" as const),
          source: { type: "base64" as const, media_type: f.mediaType, data: f.data },
        })),
        { type: "text" as const, text },
      ],
    },
  };
}

export class ClaudeEngine implements Engine {
  readonly id = "claude" as const;
  private readonly query: typeof sdkQuery;
  private readonly tmpRoot: string | undefined;

  private readonly idleMs: number;
  private readonly totalMs: number;

  constructor(opts: { query?: typeof sdkQuery; tmpRoot?: string; idleMs?: number; totalMs?: number } = {}) {
    this.query = opts.query ?? sdkQuery;
    this.tmpRoot = opts.tmpRoot;
    this.idleMs = opts.idleMs ?? IDLE_MS;
    this.totalMs = opts.totalMs ?? TOTAL_MS;
  }

  async run(req: EngineRequest): Promise<EngineResult> {
    if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
    const started = Date.now();
    const cwd = await mkdtemp(join(this.tmpRoot ?? tmpdir(), "lh-"));
    const ac = new AbortController();
    // Tiến trình Claude Code treo (mạng chập chờn…) thì không được khóa buổi học mãi.
    const dog = watchdog(ac, this.idleMs, this.totalMs);
    const onAbort = () => ac.abort();
    req.signal.addEventListener("abort", onAbort, { once: true });
    // Bấm Dừng trong lúc đang tạo thư mục tạm: sự kiện abort đã qua, listener vừa gắn không bao giờ chạy.
    if (req.signal.aborted) ac.abort();
    const model = req.model ?? DEFAULT_MODEL.claude;
    let sawAuth = false, sawLimit = false, resetsAt: number | undefined;
    try {
      const stream = this.query({
        // Kiểu SDKUserMessage của SDK chặt hơn cần thiết (media_type là union); dữ liệu đã đúng dạng API.
        prompt: req.attachments?.length ? (withAttachments(req.prompt, req.attachments) as never) : req.prompt,
        options: {
          model,
          ...(req.effort ? { effort: req.effort } : {}),
          tools: req.tools ?? [],
          // Chỉ các công cụ được liệt kê; mọi thứ khác (Bash, đọc file…) bị từ chối mà không hỏi.
          ...(req.tools?.length ? { allowedTools: req.tools, permissionMode: "dontAsk" as const, maxTurns: req.maxTurns ?? 16 } : {}),
          settingSources: [],
          persistSession: false,
          strictMcpConfig: true,
          mcpServers: {},
          skills: [],
          outputFormat: { type: "json_schema", schema: req.schema },
          systemPrompt: req.system,
          cwd,
          env: childEnv(process.env),
          abortController: ac,
          ...(req.onDraft ? { includePartialMessages: true } : {}),
        },
      });
      // JSON kết quả tới qua tool StructuredOutput; partial_json của nó được cộng dồn để hiện chữ dần.
      let draftIndex = -1, draft = "";
      for await (const m of stream as AsyncIterable<any>) {
        dog.poke();
        if (m.type === "stream_event") {
          const ev = m.event;
          if (ev?.type === "content_block_start") {
            // Chỉ số khối đánh lại từ 0 ở mỗi tin nhắn, nên khối khác loại phải xóa chỉ số cũ.
            const structured = ev.content_block?.type === "tool_use" && ev.content_block.name === "StructuredOutput";
            draftIndex = structured ? ev.index : -1;
            if (structured) draft = "";
          } else if (req.onDraft && ev?.type === "content_block_delta" && ev.index === draftIndex && ev.delta?.type === "input_json_delta") {
            draft += ev.delta.partial_json ?? "";
            safeDraft(req.onDraft, draft);
          }
          continue;
        }
        if (m.type === "assistant" && m.error) {
          if (AUTH_ERRORS.has(m.error)) sawAuth = true;
          if (LIMIT_ERRORS.has(m.error)) sawLimit = true;
        }
        // SDK tự bắt model viết lại khi JSON sai schema: mỗi lần như vậy tốn thêm một lượt gọi model.
        if (m.type === "user" && Array.isArray(m.message?.content)) {
          for (const b of m.message.content) {
            if (b?.type === "tool_result" && b.is_error) {
              const text = typeof b.content === "string" ? b.content : JSON.stringify(b.content);
              console.warn(`[${req.role}/${req.expect}] Claude trả JSON sai schema, SDK bắt viết lại: ${text.slice(0, 600)}`);
            }
          }
        }
        if (m.type === "rate_limit_event" && m.rate_limit_info?.status === "rejected") {
          sawLimit = true;
          resetsAt = m.rate_limit_info.resetsAt;
        }
        if (m.type !== "result") continue;
        if (m.subtype === "success" && !m.is_error) {
          if (m.structured_output === undefined || m.structured_output === null) throw new EngineError("Claude không trả JSON", true);
          const u = m.usage ?? {};
          return {
            output: m.structured_output,
            usage: { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
            durationMs: Date.now() - started,
            model,
          };
        }
        if (sawAuth || m.api_error_status === 401) throw authError();
        if (sawLimit || m.api_error_status === 429) throw limitError(resetsAt);
        if (m.subtype === "success") throw new EngineError(`Claude báo lỗi: ${String(m.result ?? "").slice(0, 200)}`, true);
        throw new EngineError(`Claude: ${m.subtype}`, m.subtype === "error_max_structured_output_retries");
      }
      if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
      if (dog.reason) throw dog.error("Claude");
      if (sawAuth) throw authError();
      if (sawLimit) throw limitError(resetsAt);
      throw new EngineError("Claude Code kết thúc mà không trả kết quả.", true);
    } catch (e) {
      if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
      if (dog.reason) throw dog.error("Claude");
      if (e instanceof EngineError) throw e;
      throw new EngineError(`Không chạy được Claude Code: ${(e as Error)?.message ?? e}`, true);
    } finally {
      dog.stop();
      req.signal.removeEventListener("abort", onAbort);
      await rm(cwd, { recursive: true, force: true });
    }
  }
}
