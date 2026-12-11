import type { EngineId } from "../../shared/schemas";
import { piModels } from "./pi";

const CLAUDE_MODELS = ["opus", "sonnet", "haiku", "fable"];

/** Danh sách model dùng chung cho Cài đặt và lựa chọn riêng của buổi. */
export function engineModels(): Record<EngineId, string[]> {
  return { claude: [...CLAUDE_MODELS], gemini: piModels("gemini") };
}
