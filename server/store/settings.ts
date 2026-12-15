import { join } from "node:path";
import { FIRST_METHOD_IDS, METHOD_IDS, Settings } from "../../shared/schemas";
import { readJson, withFileLock, writeJsonAtomic } from "./files";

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
    illustrator: { engine: "claude", model: "sonnet", effort: "medium" },
    adapter: { engine: "claude", model: "opus", effort: "medium" },
  },
  reviewLectures: true,
  autoResearch: true,
  autoIllustrate: true,
  focus: { enabled: true, workMinutes: 25, breakMinutes: 5 },
  enabledMethods: [...METHOD_IDS],
  knownMethods: [...METHOD_IDS],
  vaultPath: null,
};

export async function loadSettings(dir: string): Promise<Settings> {
  const s = await readJson(join(dir, "settings.json"), Settings);
  if (!s) return structuredClone(DEFAULT_SETTINGS);
  // Phương pháp mới ra sau lần lưu cuối: bật sẵn (người dùng tắt sau nếu muốn), không đụng tới phương pháp họ đã tắt.
  const known = new Set(s.knownMethods.length ? s.knownMethods : FIRST_METHOD_IDS);
  const fresh = METHOD_IDS.filter((m) => !known.has(m));
  // Bỏ id trùng: file sửa tay có thể lặp một id, hay bật sẵn một phương pháp "mới". Id lặp thì thẻ phương pháp lặp trong prompt.
  const enabledMethods = [...new Set([...s.enabledMethods, ...fresh])];
  return fresh.length ? { ...s, enabledMethods, knownMethods: [...METHOD_IDS] } : { ...s, enabledMethods };
}

export async function saveSettings(dir: string, s: Settings): Promise<void> {
  const path = join(dir, "settings.json");
  await withFileLock(path, () => writeJsonAtomic(path, Settings.parse({ ...s, knownMethods: [...METHOD_IDS] })));
}
