import { join } from "node:path";
import { METHOD_IDS, Settings } from "../../shared/schemas";
import { readJson, writeJsonAtomic } from "./files";

export const DEFAULT_SETTINGS: Settings = {
  roles: {
    profiler: { engine: "claude", model: "sonnet", effort: "medium" },
    prober: { engine: "claude", model: "opus", effort: "high" },
    planner: { engine: "claude", model: "opus", effort: "xhigh" },
    teacher: { engine: "claude", model: "opus", effort: "high" },
  },
  enabledMethods: [...METHOD_IDS],
  vaultPath: null,
};

export async function loadSettings(dir: string): Promise<Settings> {
  return (await readJson(join(dir, "settings.json"), Settings)) ?? structuredClone(DEFAULT_SETTINGS);
}

export async function saveSettings(dir: string, s: Settings): Promise<void> {
  await writeJsonAtomic(join(dir, "settings.json"), Settings.parse(s));
}
