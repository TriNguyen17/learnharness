import type { Effort, EngineId, Expect, GoalType, RoleName } from "../../shared/schemas";

export type TokenUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type EngineRequest = {
  role: RoleName;
  expect: Expect;
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  model: string | null;
  effort: Effort | null;
  signal: AbortSignal;
  /** Ảnh hoặc PDF gửi kèm (base64), đặt trước phần chữ của prompt. */
  attachments?: { mediaType: string; data: string }[];
  /** Công cụ được phép (chỉ vai researcher: WebSearch, WebFetch). Mặc định không có công cụ nào. */
  tools?: string[];
  maxTurns?: number;
  /** Nhận JSON đang viết dở (cộng dồn từ đầu lượt) để hiện chữ dần; engine nào không stream được thì bỏ qua. */
  onDraft?: (partialJson: string) => void;
  meta: { sessionId: string; goalType: GoalType; currentNodeId: string | null; nextNodeId: string | null };
};

export type EngineResult = { output: unknown; usage: TokenUsage; durationMs: number; model: string | null };

export interface Engine {
  readonly id: EngineId | "fake";
  run(req: EngineRequest): Promise<EngineResult>;
}

/** Lỗi từ engine (đăng nhập, hạn mức, dừng…), thông báo bằng tiếng Việt. */
export class EngineError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "EngineError";
  }
}

export const ZERO_USAGE: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Gọi onDraft mà không để lỗi phía hiển thị làm hỏng lượt. */
export function safeDraft(fn: (partialJson: string) => void, json: string): void {
  try {
    fn(json);
  } catch (e) {
    console.error("onDraft lỗi:", e);
  }
}

/** Mặc định: 5 phút không nhận được gì từ model, hoặc 12 phút cho cả lượt, thì coi là treo. */
export const IDLE_MS = 5 * 60_000;
export const TOTAL_MS = 12 * 60_000;

/**
 * Canh giờ một lượt gọi model: không có tin nhắn nào trong idleMs, hoặc quá totalMs, thì abort.
 * Không dùng mốc ngắn: khi không stream, SDK chỉ gửi tin nhắn lúc xong cả lần gọi API, nên lượt dài vẫn im lặng khá lâu.
 */
export function watchdog(ac: AbortController, idleMs: number, totalMs: number) {
  let reason: "idle" | "total" | null = null;
  const fire = (r: "idle" | "total") => () => { reason = r; ac.abort(); };
  let idle = setTimeout(fire("idle"), idleMs);
  const total = setTimeout(fire("total"), totalMs);
  return {
    /** Gọi mỗi khi nhận được tin nhắn từ model. */
    poke() {
      clearTimeout(idle);
      idle = setTimeout(fire("idle"), idleMs);
    },
    stop() {
      clearTimeout(idle);
      clearTimeout(total);
    },
    get reason() {
      return reason;
    },
    error(label: string): EngineError {
      const mins = (ms: number) => Math.max(1, Math.round(ms / 60_000));
      return new EngineError(
        `${label} không phản hồi ${reason === "idle" ? `trong ${mins(idleMs)} phút` : `sau ${mins(totalMs)} phút`}, đã dừng lượt này. Bấm Thử lại.`,
        true,
      );
    },
  };
}
