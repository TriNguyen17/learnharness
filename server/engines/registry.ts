import type { ModelRef } from "../../shared/schemas";
import { ClaudeEngine } from "./claude";
import { demoResponder } from "./demo";
import { FakeEngine } from "./fake";
import { PiAiEngine } from "./pi";
import type { Engine } from "./types";

/**
 * LH_ENGINE=fake → mọi vai trò dùng luồng demo. Nếu không: engine theo Cài đặt của từng vai,
 * Claude (gói thuê bao) hoặc Gemini (API key, đọc từ apiKey mỗi lượt nên đổi key không cần khởi động lại).
 */
export function createEngineResolver(env: NodeJS.ProcessEnv, keys?: { get(engine: "gemini"): Promise<string | null> }): (ref: ModelRef) => Engine {
  if (env.LH_ENGINE === "fake") {
    const fake = new FakeEngine(demoResponder, { draftSteps: 30, draftDelayMs: 60 });
    return () => fake;
  }
  const claude = new ClaudeEngine();
  const gemini = new PiAiEngine({ engine: "gemini", apiKey: async () => (await keys?.get("gemini")) ?? env.GEMINI_API_KEY ?? null });
  return (ref) => (ref.engine === "gemini" ? gemini : claude);
}
