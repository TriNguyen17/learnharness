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
