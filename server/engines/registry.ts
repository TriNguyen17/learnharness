import type { ModelRef } from "../../shared/schemas";
import { ClaudeEngine } from "./claude";
import { demoResponder } from "./demo";
import { FakeEngine } from "./fake";
import type { Engine } from "./types";

/** LH_ENGINE=fake → mọi vai trò dùng luồng demo; nếu không thì Claude (engine duy nhất). */
export function createEngineResolver(env: NodeJS.ProcessEnv): (ref: ModelRef) => Engine {
  if (env.LH_ENGINE === "fake") {
    const fake = new FakeEngine(demoResponder, { draftSteps: 30, draftDelayMs: 60 });
    return () => fake;
  }
  const claude = new ClaudeEngine();
  return () => claude;
}
