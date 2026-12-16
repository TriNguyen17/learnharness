// Engine dùng API key qua thư viện pi-ai (MIT). Hiện mở cho Google Gemini; thêm hãng khác là thêm một mục vào PI_ENGINES
// (kèm hàm stream của API hãng đó).
import { normalizeContext, type AssistantMessageEventStream, type ImageContent, type Model, type SimpleStreamOptions, type TextContent, type ThinkingLevel, type TranscriptContext } from "@earendil-works/pi-ai";
import { streamSimple as googleStream } from "@earendil-works/pi-ai/api/google-generative-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import type { Effort } from "../../shared/schemas";
import { EngineError, IDLE_MS, TOTAL_MS, safeDraft, watchdog, type Engine, type EngineRequest, type EngineResult } from "./types";
import { DEFAULT_MODEL } from "../../shared/session-model";

/** Engine của app → hãng trong pi-ai, model mặc định, và tên hiển thị. */
export const PI_ENGINES = {
  gemini: { provider: "google", defaultModel: DEFAULT_MODEL.gemini, label: "Google Gemini" },
} as const;

/**
 * Gọi model, truyền thẳng API key (không qua kho key của pi-ai). Nhận context đã chuẩn hóa (normalizeContext): system prompt
 * và tool nằm trong message hệ thống đầu tiên. Test thay bằng provider giả.
 */
type StreamFn = (model: Model<any>, context: TranscriptContext, options: SimpleStreamOptions) => AssistantMessageEventStream;
const STREAMS: Record<PiEngineId, StreamFn> = { gemini: googleStream };
export type PiEngineId = keyof typeof PI_ENGINES;

/** Tool duy nhất model được gọi: tham số của nó chính là JSON trả lời theo schema của vai. */
const TOOL = "tra_loi";
const TOOL_RULE = `\n\n# Cách gửi câu trả lời\nGửi toàn bộ câu trả lời bằng đúng một lần gọi tool \`${TOOL}\`, tham số là JSON đúng schema. Không viết gì ngoài lần gọi tool đó.`;

const REASONING: Record<Effort, ThinkingLevel> = { low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "xhigh" };

/** Model có suy luận và đọc được ảnh của một hãng, để chọn trong Cài đặt; bỏ bản preview có ngày, bản live và Gemma. */
export function piModels(engine: PiEngineId): string[] {
  return getBuiltinModels(PI_ENGINES[engine].provider)
    .filter((m) => m.reasoning && m.input.includes("image") && /^gemini-/.test(m.id) && !/preview-\d|live|customtools/.test(m.id))
    .map((m) => m.id);
}

function errorOf(message: string | undefined, label: string): EngineError {
  const m = message ?? "không rõ lỗi";
  if (/\b(401|403)\b|api key|API_KEY_INVALID|permission/i.test(m)) return new EngineError(`${label}: API key không hợp lệ hoặc không có quyền. Kiểm tra lại key trong Cài đặt.`, false);
  if (/\b429\b|quota|RESOURCE_EXHAUSTED|rate limit/i.test(m)) return new EngineError(`${label}: đã chạm hạn mức của key. Đợi một lúc hoặc chọn Claude cho vai này.`, false);
  return new EngineError(`${label} báo lỗi: ${m.slice(0, 200)}`, true);
}

/**
 * Model đôi khi trả JSON dạng chữ thay vì gọi tool. Thử khối ```json``` trước, rồi tới từng đoạn {...} có ngoặc cân bằng
 * (bỏ qua ngoặc nằm trong chuỗi, ví dụ LaTeX "\\frac{a}{b}"), lấy đoạn đầu tiên đọc được.
 */
export function jsonFromText(text: string): unknown {
  const tryParse = (t: string) => {
    try {
      return JSON.parse(t) as unknown;
    } catch {
      return undefined;
    }
  };
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)) {
    const v = tryParse(m[1].trim());
    if (v !== undefined && typeof v === "object") return v;
  }
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        const v = tryParse(text.slice(start, i + 1));
        if (v !== undefined) return v;
        break;
      }
    }
  }
  return undefined;
}

export class PiAiEngine implements Engine {
  readonly id: PiEngineId;
  private readonly apiKey: () => Promise<string | null>;
  private readonly resolveModel: (id: string) => Model<any> | undefined;
  private readonly stream: StreamFn;
  private readonly idleMs: number;
  private readonly totalMs: number;

  constructor(opts: {
    engine: PiEngineId;
    apiKey: () => Promise<string | null>;
    /** Test truyền model của provider giả. */
    resolveModel?: (id: string) => Model<any> | undefined;
    stream?: StreamFn;
    idleMs?: number;
    totalMs?: number;
  }) {
    this.idleMs = opts.idleMs ?? IDLE_MS;
    this.totalMs = opts.totalMs ?? TOTAL_MS;
    this.id = opts.engine;
    this.apiKey = opts.apiKey;
    this.resolveModel = opts.resolveModel ?? ((id) => getBuiltinModels(PI_ENGINES[opts.engine].provider).find((m) => m.id === id));
    this.stream = opts.stream ?? STREAMS[opts.engine];
  }

  async run(req: EngineRequest): Promise<EngineResult> {
    const { label, defaultModel } = PI_ENGINES[this.id];
    if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
    if (req.tools?.length) throw new EngineError(`Vai này cần tìm trên web, hiện chỉ Claude làm được. Chọn Claude cho vai này trong Cài đặt.`, false);
    if (req.attachments?.some((a) => !a.mediaType.startsWith("image/"))) {
      throw new EngineError(`${label} trong app chưa đọc được PDF scan. Chọn Claude cho vai đọc tài liệu trong Cài đặt.`, false);
    }
    const apiKey = await this.apiKey();
    if (!apiKey) throw new EngineError(`Chưa có API key ${label}. Nhập key trong Cài đặt.`, false);
    const modelId = req.model ?? defaultModel;
    const model = this.resolveModel(modelId);
    if (!model) throw new EngineError(`${label}: không có model "${modelId}". Chọn model khác trong Cài đặt.`, false);

    const content: (TextContent | ImageContent)[] = [
      ...(req.attachments ?? []).map((a) => ({ type: "image" as const, data: a.data, mimeType: a.mediaType })),
      { type: "text", text: req.prompt },
    ];
    const context = normalizeContext({
      systemPrompt: req.system + TOOL_RULE,
      messages: [{ role: "user", content, timestamp: Date.now() }],
      // Schema của vai là JSON Schema thường; pi-ai gửi nguyên cho Gemini (parametersJsonSchema).
      tools: [{ name: TOOL, description: "Gửi câu trả lời cho lượt này.", parameters: req.schema as never }],
    });
    const started = Date.now();
    // AbortController riêng: dừng khi người học bấm Dừng, hoặc khi model treo quá lâu.
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    req.signal.addEventListener("abort", onAbort, { once: true });
    // Bấm Dừng trong lúc đang đọc key: sự kiện abort đã qua, listener vừa gắn không bao giờ chạy.
    if (req.signal.aborted) ac.abort();
    const dog = watchdog(ac, this.idleMs, this.totalMs);
    let m;
    try {
      const s = this.stream(model, context, { apiKey, signal: ac.signal, ...(req.effort ? { reasoning: REASONING[req.effort] } : {}) });
      for await (const ev of s) {
        dog.poke();
        if (req.onDraft && ev.type === "toolcall_delta") {
          const block = ev.partial.content[ev.contentIndex];
          // Tham số đang viết dở đã được pi-ai đọc thành object; chuyển lại JSON để dùng chung cách đọc bản nháp với Claude.
          if (block?.type === "toolCall" && block.name === TOOL) safeDraft(req.onDraft, JSON.stringify(block.arguments ?? {}));
        }
      }
      m = await s.result();
    } catch (e) {
      // pi-ai báo lỗi mạng/hủy qua stopReason chứ không ném; tới đây là lỗi bất ngờ (provider chưa đăng ký…).
      if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
      if (dog.reason) throw dog.error(label);
      if (e instanceof EngineError) throw e;
      throw errorOf((e as Error)?.message ?? String(e), label);
    } finally {
      dog.stop();
      req.signal.removeEventListener("abort", onAbort);
    }
    if (req.signal.aborted) throw new EngineError("Đã dừng.", true);
    if (dog.reason) throw dog.error(label);
    if (m.stopReason === "aborted") throw new EngineError("Đã dừng.", true);
    if (m.stopReason === "error") throw errorOf(m.errorMessage, label);
    const call = m.content.find((b) => b.type === "toolCall" && b.name === TOOL);
    const text = m.content.filter((b): b is TextContent => b.type === "text").map((b) => b.text).join("\n");
    return {
      // Không có lần gọi tool nào đọc được thì để runStructured báo sai định dạng và thử lại.
      output: call && call.type === "toolCall" ? call.arguments : jsonFromText(text),
      usage: { input: m.usage.input, output: m.usage.output, cacheRead: m.usage.cacheRead, cacheWrite: m.usage.cacheWrite },
      durationMs: Date.now() - started,
      model: modelId,
    };
  }
}
