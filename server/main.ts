import { serve } from "@hono/node-server";
import { setPromptOverrideDir } from "./prompt-files";
import { join } from "node:path";
import { createApp } from "./app";
import { createEngineResolver } from "./engines/registry";
import { SessionHub } from "./hub";
import { ObsidianSync } from "./obsidian-sync";
import { Orchestrator } from "./orchestrator";
import { cachedStatus, execRunner, getStatus } from "./status";
import { dataDir } from "./store/files";
import { lockDataDir } from "./store/lock";
import { loadProfile, saveProfile, updateProfile } from "./store/profile";
import { SessionStore } from "./store/sessions";
import { computeCalibration } from "../shared/grading";
import { CardStore } from "./store/cards";
import { GraphStore } from "./store/graph";
import { KeyStore } from "./store/keys";
import { backupDaily, scheduleBackups } from "./store/backup";
import { loadSettings } from "./store/settings";
import { MediaJobs } from "./media/jobs";
import { readMedia } from "./media/pipeline";
import { WhisperTranscriber } from "./media/whisper";

const dir = dataDir();
// Một thư mục dữ liệu chỉ một server: lấy khóa trước mọi việc dọn file tạm, sao lưu và khôi phục lượt dở bên dưới.
const releaseLock = await lockDataDir(dir).catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
process.on("exit", releaseLock);
const port = Number(process.env.LH_PORT ?? 4321);
// Giữ cổng trước mọi việc dọn file tạm, sao lưu, khôi phục lượt dở và đồng bộ bên dưới: cổng đã bận thì thoát khi chưa đụng
// tới dữ liệu. Tới khi app sẵn sàng, mọi yêu cầu (cả /api/health) nhận 503.
// env mang yêu cầu gốc của Node (getConnInfo đọc địa chỉ người gọi từ đó), nên chuyển nguyên cho app.
let handle: ((req: Request, env: unknown) => Response | Promise<Response>) | null = null;
const http = serve({ fetch: (req, env) => handle ? handle(req, env) : Response.json({ ok: false, starting: true }, { status: 503 }), hostname: "127.0.0.1", port });
await new Promise<void>((ok) => {
  http.once("listening", ok);
  http.once("error", (e: NodeJS.ErrnoException) => void portTaken(e));
  const portTaken = async (e: NodeJS.ErrnoException) => {
    if (e.code !== "EADDRINUSE") {
      console.error(e.message);
      process.exit(1);
    }
    // Chỉ nói là LearnHarness khi nó trả lời đúng như LearnHarness; còn lại (404, hết giờ, trang khác) là chương trình khác.
    const ours = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1_500) })
      .then(async (r) => r.ok && (await r.json() as { ok?: unknown })?.ok === true)
      // Không trả lời, hay trả lời không phải JSON (trang HTML, 204 không có nội dung): không phải LearnHarness.
      .catch(() => false);
    console.error(ours
      ? `Đã có một LearnHarness đang chạy ở cổng ${port}. Tắt nó trước, hoặc chạy với LH_PORT và LH_DATA_DIR khác.`
      : `Cổng ${port} đang bị một chương trình khác dùng. Tắt chương trình đó, hoặc chạy với LH_PORT khác.`);
    process.exit(1);
  };
});
const address = http.address();
const listening = typeof address === "object" && address ? address.port : port;
// Thanh bên hỏi trạng thái mỗi 30 giây: nhớ kết quả kiểm Claude Code 5 phút thay vì chạy lại chương trình mỗi lần.
const claudeStatus = cachedStatus(() => getStatus(execRunner));
// Prompt hệ thống người học sửa trong Cài đặt nằm ở <dir>/prompts và được dùng thay bản gốc.
setPromptOverrideDir(dir);
const hub = new SessionHub();
// Một GraphStore và một CardStore dùng chung, để mọi lần ghi (học, ôn thẻ, đồng bộ Obsidian) nối đuôi nhau.
const graph = new GraphStore(dir);
const cards = new CardStore(dir);
const sessions = new SessionStore(dir);
const keys = new KeyStore(dir);
const sync = new ObsidianSync({
  dir, graph, cards,
  vaultPath: async () => (await loadSettings(dir)).vaultPath,
  sessions: async () => new Map((await sessions.all()).map((s) => [s.id, { title: s.title, createdAt: s.createdAt }])),
  session: (id) => sessions.load(id),
  profile: async () => {
    const p = await loadProfile(dir);
    return p ? { p, c: computeCalibration(await sessions.all()) } : null;
  },
});
const engineFor = createEngineResolver(process.env, keys);
const orch = new Orchestrator({
  dir,
  sessions,
  graph,
  loadSettings: () => loadSettings(dir),
  loadProfile: () => loadProfile(dir),
  saveProfile: (p) => saveProfile(dir, p),
  updateProfile: (fn) => updateProfile(dir, fn),
  engineFor,
  hub,
  exporter: sync,
  shuffleChoices: true,
  autoResearch: true,
});

// Âm thanh/video: chép lời bằng Whisper trên máy (tiến trình con), chữ trên slide nhờ vai "Đọc ảnh"; mỗi lúc một file.
const transcriber = new WhisperTranscriber(dir);
const mediaTmp = join(dir, "media-tmp");
const media = new MediaJobs({
  tmpDir: mediaTmp,
  process: (path, name, report, signal) => readMedia(path, name, {
    loadSettings: () => loadSettings(dir), engineFor, cacheDir: join(dir, "ocr-cache"), signal, transcriber, tmpDir: mediaTmp,
  }, report),
});
await media.init();

/**
 * Tắt êm: dừng các lượt AI trước (tiến trình Claude Code con thoát theo) và chờ chúng lưu trạng thái; lượt bị dừng còn
 * xếp ghi note Obsidian, nên sau đó mới chờ hàng đợi Obsidian xả xong. Tối đa 2,5 giây rồi thoát.
 */
let stopping = false;
async function shutdown(reason: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(reason);
  transcriber.stop();
  const drained = orch.stopAll(1500).catch(() => {}).then(() => sync.flush()).catch(() => {});
  await Promise.race([drained, new Promise((r) => setTimeout(r, 2500))]);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("Nhận SIGTERM, đang tắt."));
process.on("SIGINT", () => void shutdown("Nhận SIGINT, đang tắt."));

// Sao lưu dữ liệu nhỏ mỗi ngày một lần (giữ 7 ngày); lỗi sao lưu không chặn app chạy.
const backup = () => backupDaily(dir).then((d) => { if (d) console.log(`Đã sao lưu dữ liệu vào backups/${d}.`); }, (e) => console.error("Sao lưu lỗi:", e));
await backup();
// App mở nhiều ngày liền vẫn có bản sao lưu mỗi ngày: kiểm lại mỗi giờ.
scheduleBackups(backup);

const recovered = await orch.recover();
if (recovered) console.log(`Đã đánh dấu ${recovered} lượt bị gián đoạn.`);

const staticDir = process.env.NODE_ENV === "production" ? join(import.meta.dirname, "..", "dist", "web") : null;
const app = createApp({
  orch, dir, hub, staticDir, sync, cards, keys, media, demo: process.env.LH_ENGINE === "fake", status: async () => ({ ...(await claudeStatus()), demo: process.env.LH_ENGINE === "fake", demoDataSeparate: process.env.LH_ENGINE === "fake" && !process.env.LH_DATA_DIR }),
  onShutdown: () => void shutdown("Đã nhận lệnh tắt từ giao diện."),
});

// Vault trên ổ Windows không báo thay đổi file (không có inotify), nên quét định kỳ; chỉ đọc file có mtime đổi.
const pull = () => void sync.pull().catch((e) => console.error("Đồng bộ Obsidian lỗi:", e));
pull();
setInterval(pull, 60_000).unref();

handle = app.fetch;
console.log(`LearnHarness chạy ở http://localhost:${listening} (dữ liệu: ${dir})${process.env.LH_ENGINE === "fake" ? " [chế độ demo]" : ""}`);
