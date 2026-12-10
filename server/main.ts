import { serve } from "@hono/node-server";
import { join } from "node:path";
import { createApp } from "./app";
import { createEngineResolver } from "./engines/registry";
import { SessionHub } from "./hub";
import { ObsidianExporter } from "./obsidian";
import { Orchestrator } from "./orchestrator";
import { execRunner, getStatus } from "./status";
import { dataDir } from "./store/files";
import { loadProfile, saveProfile } from "./store/profile";
import { SessionStore } from "./store/sessions";
import { closeAppWindow } from "./window";
import { loadSettings } from "./store/settings";

const dir = dataDir();
const port = Number(process.env.LH_PORT ?? 4321);
const hub = new SessionHub();
const orch = new Orchestrator({
  dir,
  sessions: new SessionStore(dir),
  loadSettings: () => loadSettings(dir),
  loadProfile: () => loadProfile(dir),
  saveProfile: (p) => saveProfile(dir, p),
  engineFor: createEngineResolver(process.env),
  hub,
  exporter: new ObsidianExporter(async () => (await loadSettings(dir)).vaultPath),
});

const recovered = await orch.recover();
if (recovered) console.log(`Đã đánh dấu ${recovered} lượt bị gián đoạn.`);

const staticDir = process.env.NODE_ENV === "production" ? join(import.meta.dirname, "..", "dist", "web") : null;
const app = createApp({
  orch, dir, hub, staticDir, status: () => getStatus(execRunner),
  onShutdown: async () => {
    console.log("Đã nhận lệnh tắt từ giao diện.");
    await closeAppWindow();
    process.exit(0);
  },
});

serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
  console.log(`LearnHarness chạy ở http://localhost:${port} (dữ liệu: ${dir})${process.env.LH_ENGINE === "fake" ? " [chế độ demo]" : ""}`);
});
