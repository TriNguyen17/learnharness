// Âm thanh/video thành tài liệu: ghép bản chép lời, chọn khung hình, hàng đợi job, luồng xử lý với ffmpeg thật (Whisper giả)
// và các route API.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ffmpegPath from "ffmpeg-static";
import { expect, test } from "vitest";
import { createApp } from "../server/app";
import { FakeEngine } from "../server/engines/fake";
import type { EngineRequest } from "../server/engines/types";
import { SessionHub } from "../server/hub";
import { MaterialError } from "../server/materials";
import { pickFrames, type Sample } from "../server/media/frames";
import { MediaJobs, type MediaProcessor } from "../server/media/jobs";
import { readMedia, type Transcriber } from "../server/media/pipeline";
import { buildTranscript, hms, speechChunks } from "../server/media/transcript";
import { Orchestrator } from "../server/orchestrator";
import { loadProfile, updateProfile } from "../server/store/profile";
import { SessionStore } from "../server/store/sessions";
import { DEFAULT_SETTINGS, loadSettings } from "../server/store/settings";
import type { Session } from "../shared/schemas";
import { choiceQ } from "./helpers";

const tmp = (p: string) => mkdtemp(join(tmpdir(), p));
const until = async (ok: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("hết giờ chờ");
    await new Promise((r) => setTimeout(r, 20));
  }
};

// ——— Bản chép lời ———

test("hms writes mm:ss under an hour and h:mm:ss above", () => {
  expect(hms(0)).toBe("00:00");
  expect(hms(65_400)).toBe("01:05");
  expect(hms(3_725_000)).toBe("1:02:05");
});

test("buildTranscript puts speech in timed blocks and screen text at its place on the timeline", () => {
  const text = buildTranscript({
    name: "bai-giang.mp4", durationMs: 130_000, language: "vi",
    segments: [
      { t0: 1_000, t1: 4_000, text: " Hôm nay học đạo hàm." },
      { t0: 9_000, t1: 12_000, text: "Đạo hàm là độ dốc." },
      { t0: 70_000, t1: 75_000, text: "Ví dụ x bình phương." },
    ],
    screen: [{ tMs: 0, text: "Chương 2: Đạo hàm" }, { tMs: 8_000, text: "$f'(x)$" }],
  });
  expect(text).toBe([
    "# Bản chép lời: bai-giang.mp4",
    "_dài 02:10 · lời nói tiếng Việt · chép tự động trên máy bằng Whisper, có thể sai vài chữ_",
    "### Trên màn hình [00:00]\nChương 2: Đạo hàm",
    "## [00:01]\nHôm nay học đạo hàm.",
    "### Trên màn hình [00:08]\n$f'(x)$",
    "## [00:09]\nĐạo hàm là độ dốc.",
    "## [01:10]\nVí dụ x bình phương.",
  ].join("\n\n"));
  expect(buildTranscript({ name: "im.mp4", durationMs: null, language: null, segments: [], screen: [{ tMs: 3_000, text: "Slide" }] }))
    .toContain("_(Không nghe thấy lời nói.)_");
});

test("speechChunks groups voice segments (10 ms units) into pieces of at most 25 s for Whisper", () => {
  // 3,3–7 s, 7,6–8,6 s, … 26,8–30,5 s, rồi một đoạn dài tới 50 s.
  const speech = [[330, 700], [760, 860], [2100, 2650], [2680, 3050], [3150, 5000]].map(([t0, t1]) => ({ t0, t1 }));
  expect(speechChunks(speech)).toEqual([[3_300, 26_500], [26_800, 50_000]]);
  expect(speechChunks([])).toEqual([]);
});

// ——— Chọn khung hình ———

const frame = (tMs: number, fill: number, mark = -1) => {
  const pixels = new Uint8Array(320 * 180).fill(fill);
  if (mark >= 0) pixels.fill(0, mark, mark + 60);
  return { tMs, pixels } satisfies Sample;
};

test("pickFrames keeps the first frame and each clear change at least 5 s after the last kept one", () => {
  const samples = [frame(0, 255), frame(2_000, 255), frame(4_000, 255, 100), frame(6_000, 255, 100), frame(12_000, 255, 100), frame(14_000, 255, 5_000)];
  // Đổi ở 4 s còn sát khung đầu (dưới 5 s) nên lấy ở 6 s; 12 s giống khung đã giữ; 14 s đổi tiếp.
  expect(pickFrames(samples)).toEqual([0, 6_000, 14_000]);
});

test("pickFrames spreads a very busy video evenly over its length", () => {
  const busy = Array.from({ length: 100 }, (_, i) => frame(i * 6_000, (i * 97) % 256));
  const picked = pickFrames(busy, 5);
  expect(picked).toEqual([0, 150_000, 300_000, 444_000, 594_000]);
});

// ——— Hàng đợi job ———

const material = (name: string) => ({ name, kind: "audio" as const, text: `# Bản chép lời: ${name}`, truncated: false, usage: null });

async function jobs(process: MediaProcessor) {
  const dir = await tmp("lh-media-");
  const j = new MediaJobs({ tmpDir: join(dir, "media-tmp"), process });
  await j.init();
  return { j, dir };
}

test("MediaJobs runs one job at a time, reports progress, keeps the result until it is taken, and deletes the upload", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const seen: string[] = [];
  const { j } = await jobs(async (_path, name, report) => {
    seen.push(name);
    report("transcribing", 0.5, "Đang chép lời 50%");
    if (name === "a.mp3") await gate;
    return material(name);
  });
  const a = j.create("a.mp3", await j.store(new Uint8Array([1, 2, 3])));
  const b = j.create("b.mp3", await j.store(new Uint8Array([4])));
  await until(() => j.status(a.id)!.stage === "transcribing");
  expect(j.status(a.id)).toMatchObject({ progress: 0.5, label: "Đang chép lời 50%" });
  expect(j.status(b.id)!.stage).toBe("queued");
  expect(() => j.result(a.id)).toThrow(/chưa chép lời xong/);
  release();
  await until(() => j.status(b.id)!.stage === "done");
  expect(seen).toEqual(["a.mp3", "b.mp3"]);
  expect(j.result(a.id)).toEqual(material("a.mp3"));
  j.forget(a.id);
  expect(j.status(a.id)).toBeNull();
  expect(() => j.result(a.id)).toThrow(/Không tìm thấy/);
});

test("MediaJobs reports errors in Vietnamese, can be canceled, and cleans its temp folder on start", async () => {
  const { j, dir } = await jobs(async (_p, name, report, signal) => {
    if (name === "hong.mp4") throw new MaterialError("Không đọc được âm thanh/video hong.mp4.");
    report("transcribing", 0, "Đang chép lời");
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    return material(name);
  });
  const bad = j.create("hong.mp4", await j.store(new Uint8Array([1])));
  const slow = j.create("dai.mp4", await j.store(new Uint8Array([1])));
  await until(() => j.status(bad.id)!.stage === "error");
  expect(j.status(bad.id)!.error).toBe("Không đọc được âm thanh/video hong.mp4.");
  await until(() => j.status(slow.id)!.stage !== "queued");
  j.cancel(slow.id);
  await until(() => j.status(slow.id)!.stage === "canceled");
  expect(() => j.result(slow.id)).toThrow("Đã hủy.");
  expect(await readdir(join(dir, "media-tmp"))).toEqual([]);
  await writeFile(join(dir, "media-tmp", "con-sot"), "x");
  await new MediaJobs({ tmpDir: join(dir, "media-tmp"), process: async () => material("x") }).init();
  expect(await readdir(join(dir, "media-tmp"))).toEqual([]);
});

test("MediaJobs.receive streams an upload to disk and refuses one over the limit", async () => {
  const { j, dir } = await jobs(async () => material("x"));
  const stream = (n: number) => new Blob([new Uint8Array(n)]).stream();
  const path = await j.receive(stream(1000), 2000);
  expect((await readdir(join(dir, "media-tmp"))).length).toBe(1);
  expect(path).toContain("media-tmp");
  await expect(j.receive(stream(5000), 2000)).rejects.toThrow(/lớn hơn/);
  expect((await readdir(join(dir, "media-tmp"))).length).toBe(1);
});

// ——— Luồng xử lý với ffmpeg thật ———

/** Tạo file bằng ffmpeg của app: video 12 giây đổi hình ở giây 6, kèm tiếng; hoặc chỉ tiếng. */
function makeClip(path: string, video: boolean) {
  const audio = ["-f", "lavfi", "-i", "sine=frequency=440:duration=12"];
  const args = video
    ? ["-f", "lavfi", "-i", "color=c=white:s=320x240:d=12:r=25", ...audio,
      "-vf", "drawbox=x=20:y=20:w=200:h=60:color=black:t=fill:enable='gte(t,6)'", "-c:v", "libx264", "-g", "25", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"]
    : [...audio, "-c:a", "libmp3lame"];
  execFileSync(ffmpegPath!, ["-hide_banner", "-loglevel", "error", "-y", ...args, path]);
}

const fakeTranscriber = (segments = [{ t0: 1_000, t1: 3_000, text: "Xin chào các bạn." }]): Transcriber & { prepared: number } => ({
  prepared: 0,
  async prepare(report) {
    this.prepared++;
    report(0.5, "Đang tải mô hình nhận giọng 50%");
  },
  async transcribe(_wav, o) {
    o.onProgress(1);
    return { language: "vi", segments };
  },
});

test("readMedia turns a video into a transcript with the screen text of each slide, using ffmpeg from the app", { timeout: 60_000 }, async () => {
  const dir = await tmp("lh-clip-");
  makeClip(join(dir, "bai.mp4"), true);
  const seen: EngineRequest[] = [];
  const engine = new FakeEngine((r) => {
    seen.push(r);
    return { frames: (r.attachments ?? []).map((_, i) => ({ index: i + 1, text: i === 0 ? "" : "Định nghĩa đạo hàm" })) };
  });
  const stages: string[] = [];
  const transcriber = fakeTranscriber();
  await mkdir(join(dir, "tmp"));
  const m = await readMedia(join(dir, "bai.mp4"), "bai.mp4", {
    loadSettings: async () => DEFAULT_SETTINGS, engineFor: () => engine, transcriber, tmpDir: join(dir, "tmp"),
  }, (stage) => { if (!stages.includes(stage)) stages.push(stage); });
  expect(m.kind).toBe("video");
  expect(stages).toEqual(["model", "audio", "transcribing", "frames", "reading"]);
  // Hai khung: lúc đầu (trắng, không chữ) và lúc hình đổi ở giây 6.
  expect(seen).toHaveLength(1);
  expect(seen[0].attachments).toHaveLength(2);
  expect(seen[0].prompt).toContain("ảnh 2 lúc 00:06");
  expect(m.text).toContain("## [00:01]\nXin chào các bạn.");
  expect(m.text).toContain("### Trên màn hình [00:06]\nĐịnh nghĩa đạo hàm");
  expect(m.text).not.toContain("Trên màn hình [00:00]");
  expect(m.usage?.role).toBe("reader");
  expect(await readdir(join(dir, "tmp"))).toEqual([]);
});

test("readMedia reads audio-only files without screen reading, and refuses a file with neither speech nor text", { timeout: 60_000 }, async () => {
  const dir = await tmp("lh-clip-");
  makeClip(join(dir, "ghi-am.mp3"), false);
  await mkdir(join(dir, "tmp"));
  const deps = (t: Transcriber) => ({ loadSettings: async () => DEFAULT_SETTINGS, engineFor: () => new FakeEngine(() => ({})), transcriber: t, tmpDir: join(dir, "tmp") });
  const m = await readMedia(join(dir, "ghi-am.mp3"), "ghi-am.mp3", deps(fakeTranscriber()), () => {});
  expect(m.kind).toBe("audio");
  expect(m.usage).toBeNull();
  expect(m.text).toContain("Xin chào các bạn.");
  await expect(readMedia(join(dir, "ghi-am.mp3"), "ghi-am.mp3", deps(fakeTranscriber([])), () => {})).rejects.toThrow(/Không nghe thấy lời nói/);
  await writeFile(join(dir, "khong-phai.mp4"), "chữ thường");
  await expect(readMedia(join(dir, "khong-phai.mp4"), "khong-phai.mp4", deps(fakeTranscriber()), () => {})).rejects.toThrow(/Không đọc được âm thanh\/video/);
});

// ——— API ———

async function api() {
  const dir = await tmp("lh-api-media-");
  const sessions = new SessionStore(dir);
  const hub = new SessionHub();
  const engine = new FakeEngine(() => ({ learnerModel: "m", action: { kind: "ask", questions: [choiceQ()] } }));
  const orch = new Orchestrator({
    dir, sessions, loadSettings: () => loadSettings(dir), loadProfile: () => loadProfile(dir), updateProfile: (fn) => updateProfile(dir, fn),
    engineFor: () => engine, hub, exporter: null,
  });
  const media = new MediaJobs({ tmpDir: join(dir, "media-tmp"), process: async (_p, name) => ({ ...material(name), kind: name.endsWith(".mp4") ? "video" : "audio" }) });
  await media.init();
  const app = createApp({ orch, dir, hub, media, staticDir: null, status: async () => ({ claude: { ok: true, version: "2.1.337", error: null } }) });
  const upload = async (name: string, bytes: Uint8Array<ArrayBuffer>) => {
    const r = await app.request("/api/media", { method: "POST", headers: { "x-file-name": encodeURIComponent(name) }, body: new Blob([bytes]) });
    expect(r.status).toBe(202);
    const { id } = (await r.json()) as { id: string };
    await until(() => media.status(id)?.stage === "done");
    return id;
  };
  return { app, orch, media, upload };
}

test("POST /api/media streams the file, GET reports progress, and the finished transcript becomes a session material", async () => {
  const t = await api();
  const id = await t.upload("Bài giảng 1.mp4", new Uint8Array([1, 2, 3]));
  const st = await (await t.app.request(`/api/media/${id}`)).json();
  expect(st).toMatchObject({ name: "Bài giảng 1.mp4", stage: "done", kind: "video" });
  const created = await t.app.request("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: "Đạo hàm", goalType: "deep", mediaJobs: [id] }) });
  expect(created.status).toBe(201);
  const s = (await created.json()) as Session;
  expect(s.materials.map((m) => [m.name, m.kind])).toEqual([["Bài giảng 1.mp4", "video"]]);
  await t.orch.idle(s.id);
  // Job đã dùng thì bỏ; thêm tài liệu từ một job khác vào buổi đã có.
  expect((await t.app.request(`/api/media/${id}`)).status).toBe(404);
  const id2 = await t.upload("ghi-am.m4a", new Uint8Array([4]));
  const added = await t.app.request(`/api/sessions/${s.id}/materials`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mediaJob: id2 }) });
  expect(added.status).toBe(201);
  expect(((await added.json()) as Session).materials.map((m) => m.kind)).toEqual(["video", "audio"]);
  const missing = await t.app.request(`/api/sessions/${s.id}/materials`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mediaJob: "khong-co" }) });
  expect(missing.status).toBe(400);
});

test("a small audio file sent the ordinary way (for example inside a dropped folder) is transcribed within the request", async () => {
  const t = await api();
  const f = new FormData();
  f.append("goal", "Nghe giảng");
  f.append("goalType", "deep");
  f.append("files", new File([new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0x21])], "ghi-am.mp3"));
  f.append("files", new File(["# Ghi chú"], "ghi-chu.md"));
  const r = await t.app.request("/api/sessions", { method: "POST", body: f });
  expect(r.status).toBe(201);
  const s = (await r.json()) as Session;
  expect(s.materials.map((m) => [m.name, m.kind])).toEqual([["ghi-am.mp3", "audio"], ["ghi-chu.md", "text"]]);
  await t.orch.idle(s.id);
});

test("waiting on a job with a signal that was already aborted cancels the job at once instead of transcribing to the end", async () => {
  let ran = 0;
  const { j } = await jobs(async (_p, name, _r, signal) => {
    ran++;
    await new Promise((res, rej) => { const t = setTimeout(res, 300); signal.addEventListener("abort", () => { clearTimeout(t); rej(signal.reason); }); });
    return material(name);
  });
  const job = j.create("dai.mp3", await j.store(new Uint8Array([1])));
  const t0 = Date.now();
  await expect(j.wait(job.id, AbortSignal.abort())).rejects.toThrow("Đã hủy.");
  expect(Date.now() - t0).toBeLessThan(250);
  expect(ran).toBeLessThanOrEqual(1);
});

test("a new-session request whose client has already gone away creates no session, even after its files were read", async () => {
  const t = await api();
  const f = new FormData();
  f.append("goal", "Nghe giảng");
  f.append("goalType", "deep");
  f.append("files", new File(["# Ghi chú"], "ghi-chu.md"));
  const gone = new AbortController();
  gone.abort();
  await Promise.resolve(t.app.request(new Request("http://localhost/api/sessions", { method: "POST", body: f, signal: gone.signal }))).catch(() => null);
  const list = (await (await t.app.request("/api/sessions")).json()) as unknown[];
  expect(list).toHaveLength(0);
});

test("R40-07: an upload that cannot be deleted after its job does not stop the jobs queued behind it", async () => {
  const { mkdir: mk, writeFile: wf } = await import("node:fs/promises");
  const { j, dir } = await jobs(async (_path, name) => material(name));
  // Một thư mục không rỗng ở chỗ file tải lên: rm (không đệ quy) lỗi, như file đang bị khóa.
  const locked = join(dir, "media-tmp", "khoa");
  await mk(locked, { recursive: true });
  await wf(join(locked, "x"), "x");
  const a = j.create("a.mp3", locked);
  const b = j.create("b.mp3", await j.store(new Uint8Array([4])));
  await until(() => j.status(b.id)!.stage === "done");
  expect(j.status(a.id)!.stage).toBe("done");
});

test("R40-19: frames are picked from sample files one at a time, same choice as from loaded samples, skipping files too close to the last kept one", async () => {
  const sharp = (await import("sharp")).default;
  const { pickFrameFiles } = await import("../server/media/frames");
  const dir = await mkdtemp(join(tmpdir(), "lh-pick40-"));
  const png = async (name: string, v: number) => {
    const p = join(dir, name);
    await sharp(Buffer.alloc(32 * 18, v), { raw: { width: 32, height: 18, channels: 1 } }).png().toFile(p);
    return p;
  };
  const frames = [
    { tMs: 0, path: await png("a.png", 0) },
    // Sát khung đầu: không đọc (file này không có cũng không sao).
    { tMs: 2_000, path: join(dir, "khong-co.png") },
    { tMs: 6_000, path: await png("b.png", 0) },
    { tMs: 12_000, path: await png("c.png", 255) },
  ];
  expect(await pickFrameFiles(frames)).toEqual([0, 12_000]);
});
