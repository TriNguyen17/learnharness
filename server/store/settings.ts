import { join } from "node:path";
import { METHOD_IDS, Settings } from "../../shared/schemas";
import { readJson, writeJsonAtomic } from "./files";

export const DEFAULT_SETTINGS: Settings = {
  roles: {
    profiler: { engine: "claude", model: "sonnet", effort: "medium" },
    // Đo hiểu biết chạy nhiều lượt ngắn: sonnet là đủ. Lập lộ trình chỉ 1–2 lượt mỗi buổi: opus/high, không cần xhigh.
    prober: { engine: "claude", model: "sonnet", effort: "medium" },
    planner: { engine: "claude", model: "opus", effort: "high" },
    teacher: { engine: "claude", model: "opus", effort: "high" },
    reader: { engine: "claude", model: "sonnet", effort: "medium" },
    extractor: { engine: "claude", model: "sonnet", effort: "medium" },
    coach: { engine: "claude", model: "opus", effort: "medium" },
    carder: { engine: "claude", model: "sonnet", effort: "low" },
    reviewer: { engine: "claude", model: "sonnet", effort: "medium" },
    researcher: { engine: "claude", model: "opus", effort: "medium" },
    curriculum: { engine: "claude", model: "opus", effort: "high" },
  },
  reviewLectures: true,
  enabledMethods: [...METHOD_IDS],
  vaultPath: null,
};

export async function loadSettings(dir: string): Promise<Settings> {
  return (await readJson(join(dir, "settings.json"), Settings)) ?? structuredClone(DEFAULT_SETTINGS);
}

export async function saveSettings(dir: string, s: Settings): Promise<void> {
  await writeJsonAtomic(join(dir, "settings.json"), Settings.parse(s));
}
