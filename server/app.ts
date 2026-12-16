import { Hono, type Context } from "hono";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { streamSSE } from "hono/streaming";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { z } from "zod";
import { isNoteFile } from "../shared/filetypes";
import { computeCalibration } from "../shared/grading";
import { premisesOf } from "../shared/graph";
import { MAX_PROMPT_CHARS, PromptNotFound, getPrompt, listPrompts, resetPrompt, savePrompt } from "./prompt-files";
import { reviewSchedule } from "../shared/review";
import { todayPlan } from "../shared/today";
import { GoalType, LearnerInput, LearnerProfile, MAX_OWN_PROBLEM, MAX_PRACTICE_FOCUS, SessionModel, Settings, Trait, type Session } from "../shared/schemas";
import type { SessionHub } from "./hub";
import { MAX_MATERIAL_BYTES, MAX_MATERIALS_PER_SESSION, MaterialError, detectFormat } from "./materials";
import type { MediaJobs } from "./media/jobs";
import { MAX_MEDIA_MB } from "../shared/filetypes";
import { METHODS } from "./methods/catalog";
import { StructuredOutputError } from "./engines/structured";
import { EngineError } from "./engines/types";
import { ConflictError, InputError, NotFoundError, type MaterialInput, type Orchestrator } from "./orchestrator";
import type { Status } from "./status";
import { loadProfile, updateProfile } from "./store/profile";
import { VoiceRelay } from "./voice";
import type { ObsidianSync } from "./obsidian-sync";
import { engineModels } from "./engines/models";
import { MAIN_ROLES, checkSessionModel } from "../shared/session-model";
import { KeyProvider, KeyStore } from "./store/keys";

import { CardInput, CardNotFound, CardStore, ReviewConflict, type Card } from "./store/cards";
import { FocusInput, FocusStore } from "./store/focus";
import { MAX_REPORT_NOTE, ReportStore, snapshot } from "./store/reports";
import { AdaptProposal, applyAdaptation, behaviorStats, progressOf, proposeAdaptation } from "./adapt";
import { cardFeedback } from "./carder";
import { isDue, previewIntervals } from "./srs";
import { MAX_IMPORT, listVaultNotes } from "./importer";
import { SubjectInput, SubjectInputError, SubjectNotFound } from "./store/subjects";
import { loadSettings, saveSettings } from "./store/settings";

export type AppDeps = {
  orch: Orchestrator; dir: string; hub: SessionHub; status: () => Promise<Status>; staticDir: string | null;
  /** Địa chỉ máy gửi request; mặc định lấy từ socket. */
  remoteAddress?: (c: Context) => string | undefined;
  /** Tắt server (nút "Tắt LearnHarness"). */
  onShutdown?: () => void;
  /** Đồng bộ hai chiều với Obsidian; null thì các route đồng bộ báo chưa bật. */
  sync?: ObsidianSync | null;
  /** Dùng chung CardStore với phần đồng bộ (bỏ liên kết thẻ khi xóa mệnh đề). */
  cards?: CardStore;
  /** Cho phép origin của Vite (cổng 5173) gửi lệnh ghi; mặc định chỉ khi không chạy production. */
  devOrigins?: boolean;
  /** Server chạy engine giả (demo). Lệnh ghi gửi kèm x-lh-demo khác chế độ này thì bị từ chối (tab còn hiện chế độ cũ). */
  demo?: boolean;
  /** API key của engine qua pi-ai; thiếu thì dùng kho trong dir. */
  keys?: KeyStore;
  /** Chép lời âm thanh/video (job chạy nền); thiếu thì các route âm thanh/video báo chưa bật. */
  media?: MediaJobs | null;
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
const socketAddress = (c: Context) => {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
};

const NewSession = z.strictObject({
  goal: z.string().trim().min(1, "Hãy nhập điều bạn muốn học.").max(2000, "Mục tiêu tối đa 2000 ký tự."),
  context: z.string().max(4000, "Bối cảnh tối đa 4000 ký tự.").default(""),
  goalType: GoalType,
  model: SessionModel.nullable().default(null),
  subjectId: z.string().min(1).nullable().default(null),
  /** Bản chép lời âm thanh/video đã xong (id job ở /api/media), thêm làm tài liệu của buổi. */
  mediaJobs: z.array(z.string().min(1)).max(MAX_MATERIALS_PER_SESSION).default([]),
});
/** Thêm tài liệu từ một job chép lời đã xong, thay cho gửi file. */
const MediaRef = z.strictObject({ mediaJob: z.string().min(1) });
/** Tên file gửi trong header (đã encodeURIComponent), bỏ phần thư mục. */
const fileNameOf = (h: string | undefined) => {
  let n = h ?? "";
  try {
    n = decodeURIComponent(n);
  } catch {
    // giữ nguyên
  }
  return n.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f]/g, "").slice(0, 200) || "video";
};
const SubjectAssign = z.strictObject({ subjectId: z.string().min(1).nullable() });
/** base: updatedAt của hồ sơ người học đang sửa; hồ sơ đã đổi từ đó (tab khác, AI) thì từ chối thay vì ghi đè. */
const ProfileEdit = z.strictObject({ summary: z.string(), traits: z.array(Trait), teachingAdjustments: z.array(z.string()), base: z.string().nullable().optional() });

class TooLarge extends Error {}

const zodMessage = (e: z.ZodError) => e.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");


const asFiles = (v: unknown): File[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter((x): x is File => x instanceof File);

export function createApp(d: AppDeps): Hono {
  const app = new Hono();
  const store = d.orch.sessions;
  const subjects = d.orch.subjects;
  const voice = new VoiceRelay();
  const graphStore = d.orch.graph;
  const cards = d.cards ?? new CardStore(d.dir);
  const keys = d.keys ?? new KeyStore(d.dir);
  const focus = new FocusStore(d.dir);
  const reports = new ReportStore(d.dir);

  app.onError((e, c) => {
    if (e instanceof ConflictError) return c.json({ error: e.message }, 409);
    if (e instanceof NotFoundError || e instanceof SubjectNotFound || e instanceof CardNotFound || e instanceof PromptNotFound) return c.json({ error: e.message }, 404);
    if (e instanceof SubjectInputError) return c.json({ error: e.message }, 400);
    if (e instanceof InputError || e instanceof MaterialError) return c.json({ error: e.message }, 400);
    if (e instanceof TooLarge) return c.json({ error: e.message }, 413);
    // Lỗi khi nhờ Claude đọc ảnh (hạn mức, đăng nhập, trả sai định dạng): báo rõ, không phải lỗi server.
    if (e instanceof EngineError || e instanceof StructuredOutputError) return c.json({ error: `AI chưa xử lý được yêu cầu: ${e.message}` }, 502);
    if (e instanceof z.ZodError) return c.json({ error: zodMessage(e) }, 400);
    if (e instanceof SyntaxError) return c.json({ error: "Dữ liệu gửi lên không phải JSON hợp lệ." }, 400);
    console.error(e);
    return c.json({ error: `Lỗi máy chủ: ${e.message}` }, 500);
  });

  // Chặn DNS rebinding: chỉ nhận Host là máy này.
  // Chặn CSRF: lệnh ghi phải đến từ đúng origin của app (kể cả cổng: một web server khác chạy ở localhost:3000
  // cũng là "trang khác"), hoặc từ Vite khi phát triển. Trình duyệt có gửi Sec-Fetch-Site thì phải là same-origin/none.
  const devOrigins = new Set((d.devOrigins ?? process.env.NODE_ENV !== "production") ? ["http://localhost:5173", "http://127.0.0.1:5173"] : []);
  // Không trang nào được nhúng app vào iframe (ẩn đi rồi dụ người học bấm). Đặt trước mọi middleware khác để cả phản hồi bị chặn
  // và file tĩnh cũng mang header. Hình minh họa srcdoc trong app không bị ảnh hưởng: frame-ancestors không áp cho iframe srcdoc.
  app.use("*", async (c, next) => {
    await next();
    c.res.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  });
  // Mọi phản hồi API mang chế độ của server: trang ghi nhớ chế độ của dữ liệu nó đã tải, kể cả khi chưa đọc được /status.
  app.use("/api/*", async (c, next) => {
    await next();
    if (d.demo !== undefined) c.header("x-lh-mode", d.demo ? "demo" : "real");
  });

  app.use("*", async (c, next) => {
    if (!LOCAL_HOSTS.has(hostOf(c.req.url))) return c.json({ error: "Chỉ mở được LearnHarness từ chính máy này." }, 403);
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin");
      const site = c.req.header("sec-fetch-site");
      const sameOrigin = origin === undefined || origin === new URL(c.req.url).origin || devOrigins.has(origin);
      const fromDev = origin !== undefined && devOrigins.has(origin);
      if (!sameOrigin || (site && site !== "same-origin" && site !== "none" && !fromDev)) {
        return c.json({ error: "Từ chối request đến từ trang web khác." }, 403);
      }
      // Trang gửi kèm chế độ nó đang hiện (DEMO hay thật). Server trên cùng cổng đã được bật lại ở chế độ kia thì không ghi,
      // để thao tác người học tưởng là thử trên demo không rơi vào dữ liệu thật (và ngược lại).
      const seen = c.req.header("x-lh-demo");
      if (d.demo !== undefined && seen !== undefined && seen !== (d.demo ? "1" : "0")) {
        return c.json({ error: d.demo
          ? "Server vừa được bật lại ở chế độ DEMO (dữ liệu thử), không còn là dữ liệu thật trang đang hiện. Tải lại trang rồi làm lại."
          : "Server vừa được bật lại với dữ liệu thật, không còn là DEMO trang đang hiện. Tải lại trang rồi làm lại." }, 412);
      }
    }
    await next();
  });

  const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => schema.parse(await c.req.json());
  const isJson = (c: Context) => (c.req.header("content-type") ?? "").startsWith("application/json");
  const tooBig = (c: Context, limit: number) => Number(c.req.header("content-length") ?? 0) > limit;

  // app/ui: để app desktop nhận ra đúng server LearnHarness có giao diện (không phải server dev hay chương trình khác trên
  // cổng đó); desktop: server do launcher của app desktop bật (scripts/serve.sh), app đóng thì được tắt nó.
  app.get("/api/health", (c) => c.json({ ok: true, app: "learnharness", ui: !!d.staticDir, desktop: process.env.LH_DESKTOP === "1" }));
  app.post("/api/shutdown", (c) => {
    const addr = (d.remoteAddress ?? socketAddress)(c);
    if (!addr || !LOOPBACK.has(addr)) return c.json({ error: "Chỉ tắt được từ chính máy này." }, 403);
    setTimeout(() => d.onShutdown?.(), 10);
    return c.json({ ok: true }, 202);
  });
  app.get("/api/status", async (c) => c.json(await d.status()));

  // Giọng nói cho app desktop: tạo vé, cửa sổ Chrome gửi chữ vào vé, app chờ lấy chữ.
  app.post("/api/voice", (c) => c.json({ id: voice.create() }, 201));
  app.get("/api/voice/:id", async (c) => {
    const r = await voice.wait(c.req.param("id"), 25_000);
    return r.status === "missing" ? c.json({ error: "Phiên nghe đã hết hạn." }, 404) : c.json(r);
  });
  app.post("/api/voice/:id", async (c) => {
    const { text } = await body(c, z.strictObject({ text: z.string().max(4000).nullable() }));
    return voice.put(c.req.param("id"), text) ? c.json({ ok: true }) : c.json({ error: "Phiên nghe đã hết hạn." }, 404);
  });
  // Cửa sổ Chrome đang nghe hỏi định kỳ: app đã hủy (bấm lại nút mic) hay vé đã hết thì tự đóng.
  app.get("/api/voice/:id/state", (c) => c.json({ status: voice.peek(c.req.param("id")) }));
  // sendBeacon khi cửa sổ nghe bị đóng giữa chừng; app desktop gọi khi bấm lại nút mic.
  app.post("/api/voice/:id/cancel", (c) => {
    voice.put(c.req.param("id"), null);
    return c.json({ ok: true });
  });

  app.get("/api/settings", async (c) => c.json(await loadSettings(d.dir)));
  app.put("/api/settings", async (c) => {
    const s = await body(c, Settings);
    // Model phải thuộc engine đã chọn; vai tìm nguồn trên web cần công cụ WebSearch của Claude.
    const models = engineModels();
    for (const [role, ref] of Object.entries(s.roles)) {
      if (role === "researcher" && ref.engine !== "claude") throw new InputError("Vai tìm nguồn trên web chỉ chạy được với Claude.");
      if (ref.model !== null && !models[ref.engine].includes(ref.model)) throw new InputError(`Model "${ref.model}" không thuộc engine ${ref.engine} (vai ${role}).`);
    }
    // Người học vừa đặt đường dẫn vault mới: tạo thư mục ngay lúc này (thao tác chủ động). Đồng bộ chạy nền không bao giờ tự tạo
    // thư mục vault, nên ổ chưa gắn về sau không bị thay bằng một thư mục trống ở chỗ khác.
    if (s.vaultPath && s.vaultPath !== (await loadSettings(d.dir)).vaultPath) {
      await mkdir(s.vaultPath, { recursive: true }).catch((e: Error) => { throw new InputError(`Không tạo được thư mục vault "${s.vaultPath}": ${e.message}`); });
    }
    await saveSettings(d.dir, s);
    return c.json(s);
  });

  // Model chọn được cho từng engine; key chỉ trả "đã có hay chưa" và 4 ký tự cuối.
  app.get("/api/models", (c) => c.json(engineModels()));
  app.get("/api/keys", async (c) => c.json(await keys.summary()));
  app.put("/api/keys", async (c) => {
    const i = await body(c, z.strictObject({ engine: KeyProvider, key: z.string().max(500).nullable() }));
    await keys.set(i.engine, i.key);
    return c.json(await keys.summary());
  });

  app.get("/api/methods", (c) => c.json(Object.entries(METHODS).map(([id, m]) => ({ ...m, id }))));

  app.get("/api/profile", async (c) => {
    const profile = await loadProfile(d.dir);
    const sessions = await store.all();
    const running = profile?.experiments.find((x) => x.status === "running");
    const progress = running && progressOf(running, sessions);
    return c.json({ profile, calibration: computeCalibration(sessions), current: progress?.current, elapsed: progress?.elapsed });
  });
  app.put("/api/profile", async (c) => {
    const { base, ...edit } = await body(c, ProfileEdit);
    const p = await updateProfile(d.dir, (old) => {
      if (base !== undefined && (old?.updatedAt ?? null) !== base) throw new ConflictError("Hồ sơ vừa được sửa ở nơi khác. Tải lại trang rồi sửa lại nhé.");
      // Mốc phiên bản luôn tăng, kể cả hai lần lưu trong cùng một mili giây.
      const updatedAt = new Date(Math.max(Date.now(), (Date.parse(old?.updatedAt ?? "") || 0) + 1)).toISOString();
      return LearnerProfile.parse({ version: 1, interviewSessionId: old?.interviewSessionId ?? null, experiments: old?.experiments ?? [], adaptedAt: old?.adaptedAt ?? null, ...edit, updatedAt });
    });
    await d.orch.exportProfile(p);
    return c.json(p);
  });
  /** Số liệu hành vi + đề xuất chỉnh cách dạy và thử nghiệm mới (chưa lưu). */
  app.post("/api/profile/adapt", async (c) => {
    const profile = await loadProfile(d.dir);
    if (!profile) throw new InputError("Chưa có hồ sơ. Làm phỏng vấn hồ sơ trước.");
    const sessions = await store.all();
    const b = behaviorStats({ sessions, cards: await cards.all(), focus: await focus.all() });
    const { proposal, usage } = await proposeAdaptation(profile, b, sessions, { settings: await loadSettings(d.dir), engineFor: d.orch.engineFor, signal: c.req.raw.signal, timeZone: c.req.query("tz") });
    console.log(`Đề xuất chỉnh hồ sơ: ${usage.input + usage.output} token.`);
    // experimentId: thử nghiệm mà đề xuất này đánh giá, để lúc áp dụng biết đề xuất đã cũ hay chưa.
    return c.json({ ...proposal, behavior: b, experimentId: profile.experiments.find((x) => x.status === "running")?.id ?? null });
  });
  app.post("/api/profile/adapt/accept", async (c) => {
    // Web gửi lại nguyên đề xuất đã nhận, kèm số liệu hành vi chỉ để hiện: bỏ phần đó rồi mới kiểm theo schema. Thân không
    // phải object (null, mảng…) thì looseObject báo lỗi 400 ngay, thay vì delete ném TypeError thành lỗi 500.
    const raw = z.looseObject({}).parse(await c.req.json());
    const judged = raw.experimentId;
    delete raw.behavior;
    delete raw.experimentId;
    const proposal = AdaptProposal.parse(raw);
    const sessions = await store.all();
    const next = await updateProfile(d.dir, (profile) => {
      if (!profile) throw new InputError("Chưa có hồ sơ.");
      // Tab khác vừa khép hay mở thử nghiệm: không ghi kết luận của đề xuất cũ sang thử nghiệm khác.
      if (judged !== undefined && judged !== (profile.experiments.find((x) => x.status === "running")?.id ?? null)) {
        throw new ConflictError("Thử nghiệm đã đổi từ lúc AI đề xuất. Bấm hỏi AI lại nhé.");
      }
      return applyAdaptation(profile, proposal, sessions);
    });
    await d.orch.exportProfile(next);
    return c.json(next);
  });
  app.post("/api/profile/interview", async (c) => c.json(await d.orch.createProfileSession(), 201));

  app.get("/api/sessions", async (c) => {
    const subjectOf = await subjects.resolver();
    return c.json((await store.list()).map((s) => ({ ...s, subjectId: subjectOf(s) })));
  });
  /** Tạo buổi trong môn đã chọn (orchestrator gán môn trước lượt AI đầu tiên). */
  /** Đọc lần lượt các file; ảnh/PDF scan gọi Claude nên làm tuần tự để không dồn hạn mức. */
  const media = () => {
    if (!d.media) throw new InputError("App chưa bật chép lời âm thanh/video.");
    return d.media;
  };
  const readFiles = async (files: File[], signal?: AbortSignal): Promise<MaterialInput[]> => {
    if (files.length > MAX_MATERIALS_PER_SESSION) throw new InputError(`Tối đa ${MAX_MATERIALS_PER_SESSION} tài liệu mỗi buổi.`);
    const out: MaterialInput[] = [];
    for (const f of files) {
      if (f.size > MAX_MATERIAL_BYTES) throw new TooLarge(`File ${f.name} lớn hơn 20 MB.`);
      const bytes = new Uint8Array(await f.arrayBuffer());
      // Âm thanh/video nhỏ đi đường tải thường (ví dụ nằm trong thư mục thả vào): chép lời luôn trong request này.
      if ((await detectFormat(f.name, bytes).catch(() => null))?.format === "media") {
        const m = media();
        const job = m.create(f.name, await m.store(bytes));
        out.push(await m.wait(job.id, signal));
      } else out.push(await d.orch.readMaterial(f.name, bytes, signal));
    }
    return out;
  };
  /** Bản chép lời của các job đã xong, theo thứ tự id. */
  const mediaResults = (ids: string[]) => ids.map((id) => media().result(id));
  const forgetMedia = (ids: string[]) => ids.forEach((id) => d.media?.forget(id));
  const asList = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter((x): x is string => typeof x === "string" && !!x);
  const validateModel = async (model: SessionModel | null, kind: Session["kind"]) => {
    if (model === null) return;
    if (kind === "profile") throw new InputError("Chỉ đổi model riêng trong buổi học hoặc buổi luyện.");
    const settings = await loadSettings(d.dir);
    // Nhận model thuộc engine của bất kỳ vai chính nào của buổi; vai nào khác engine thì tự bỏ qua model đó (effectiveRef).
    const engines = [...new Set(MAIN_ROLES[kind].map((r) => settings.roles[r].engine))];
    const errors = engines.map((engine) => checkSessionModel(model, engine, engineModels()));
    if (errors.every((e) => e !== null)) throw new InputError(errors[0]!);
  };
  const createIn = async ({ mediaJobs: _, ...info }: z.infer<typeof NewSession>, materials?: MaterialInput[]) => {
    return d.orch.createLearnSession({ ...info, materials });
  };
  app.post("/api/sessions", async (c) => {
    if (tooBig(c, MAX_MATERIALS_PER_SESSION * MAX_MATERIAL_BYTES + 1_000_000)) throw new TooLarge("Tổng dung lượng file quá lớn.");
    const type = c.req.header("content-type") ?? "";
    if (type.startsWith("multipart/form-data")) {
      const form = await c.req.parseBody({ all: true });
      let model: unknown = null;
      if (form.model !== undefined) {
        try {
          if (typeof form.model !== "string") throw new Error();
          model = JSON.parse(form.model);
        } catch {
          throw new InputError("Model không hợp lệ.");
        }
      }
      const info = NewSession.parse({ goal: form.goal, context: form.context ?? "", goalType: form.goalType, subjectId: form.subjectId || null, mediaJobs: asList(form.mediaJobs), model });
      await validateModel(info.model, "learn");
      const files = asFiles(form.files);
      if (files.length + info.mediaJobs.length > MAX_MATERIALS_PER_SESSION) throw new InputError(`Tối đa ${MAX_MATERIALS_PER_SESSION} tài liệu mỗi buổi.`);
      const transcripts = mediaResults(info.mediaJobs);
      const materials = [...(await readFiles(files, c.req.raw.signal)), ...transcripts];
      // Client đã bỏ đi trong lúc đọc file (đọc file không phải lúc nào cũng dừng theo signal): không tạo buổi học không ai mở.
      c.req.raw.signal.throwIfAborted();
      const s = await createIn(info, materials);
      forgetMedia(info.mediaJobs);
      return c.json(s, 201);
    }
    const info = await body(c, NewSession);
    await validateModel(info.model, "learn");
    const s = await createIn(info, info.mediaJobs.length ? mediaResults(info.mediaJobs) : undefined);
    forgetMedia(info.mediaJobs);
    return c.json(s, 201);
  });
  app.put("/api/sessions/:id/title", async (c) => {
    const { title } = await body(c, z.strictObject({ title: z.string().max(1000) }));
    return c.json(await d.orch.rename(c.req.param("id"), title));
  });
  app.put("/api/sessions/:id/model", async (c) => {
    const { model } = await body(c, z.strictObject({ model: SessionModel.nullable() }));
    const s = await store.load(c.req.param("id"));
    if (!s) throw new NotFoundError();
    await validateModel(model, s.kind);
    return c.json(await d.orch.setModel(s.id, model));
  });
  app.put("/api/sessions/:id/subject", async (c) => {
    const { subjectId } = await body(c, SubjectAssign);
    if (!(await store.load(c.req.param("id")))) throw new NotFoundError();
    await subjects.assign(c.req.param("id"), subjectId);
    return c.json({ ok: true });
  });
  app.post("/api/practice", async (c) => {
    const i = await body(c, z.strictObject({
      claimIds: z.array(z.string()).max(10).optional(), sessionId: z.string().optional(), subjectId: z.string().optional(), interleave: z.boolean().optional(),
      focus: z.string().max(MAX_PRACTICE_FOCUS).optional(), ownProblem: z.string().max(MAX_OWN_PROBLEM).optional(),
      model: SessionModel.nullable().default(null), continueOf: z.string().optional(),
    }));
    await validateModel(i.model, "practice");
    return c.json(await d.orch.createPracticeSession(i), 201);
  });
  /** Chép chữ từ một file (ảnh bài làm viết tay…) mà không lưu lại; dùng để điền vào ô suy nghĩ. */
  app.post("/api/transcribe", async (c) => {
    if (tooBig(c, MAX_MATERIAL_BYTES + 1_000_000)) throw new TooLarge("File lớn hơn 20 MB.");
    const files = asFiles((await c.req.parseBody({ all: true })).file);
    if (files.length !== 1) throw new InputError("Gửi đúng một file mỗi lần.");
    const [m] = await readFiles(files, c.req.raw.signal);
    return c.json({ text: m.text });
  });
  // Thẻ ôn FSRS
  const cardsFor = async (i: CardInput) => {
    const g = await graphStore.load();
    const claim = i.claimId ? g.claims.find((c) => c.id === i.claimId) : undefined;
    const subjectId = i.subjectId ?? claim?.subjectId ?? null;
    // Môn đã xóa (hay đang xóa): thẻ thành "chưa xếp môn", không trỏ tới môn không còn.
    return { claim, subjectId: subjectId && (await subjects.exists(subjectId)) ? subjectId : null };
  };
  app.get("/api/cards", async (c) => c.json(await cards.all()));
  /** Thẻ đến hạn, sớm nhất trước, kèm lần ôn tới cho từng mức chấm và tiền đề của mệnh đề (cho thẻ phát minh lại). */
  app.get("/api/cards/due", async (c) => {
    // Mở danh sách ôn là lúc người học cần số liệu đúng: ghi nốt các kết quả ôn còn chờ (không bắt danh sách chờ theo).
    void settleAll();
    const now = new Date();
    const g = await graphStore.load();
    const byId = new Map(g.claims.map((x) => [x.id, x]));
    const due = (await cards.all()).filter((x) => isDue(x.srs, now)).sort((x, y) => x.srs.due.localeCompare(y.srs.due));
    return c.json(due.map((x) => ({
      ...x, preview: previewIntervals(x.srs, now),
      claim: x.claimId ? byId.get(x.claimId)?.text ?? null : null,
      premises: x.claimId ? premisesOf(g.edges, x.claimId).map((id) => byId.get(id)?.text).filter(Boolean) : [],
    })));
  });
  app.post("/api/cards", async (c) => {
    const i = await body(c, CardInput);
    const { claim, subjectId } = await cardsFor(i);
    // Mệnh đề đã bị xóa (tab khác vừa xác nhận xóa): báo để người học quyết, không tạo thẻ trỏ tới mệnh đề không còn.
    if (i.claimId && !claim) throw new InputError("Mệnh đề của thẻ này vừa bị xóa. Tải lại trang, hoặc tạo thẻ không gắn mệnh đề.");
    // Mệnh đề bị xóa trong lúc đang tạo thẻ: kiểm lại ngay trong lượt ghi thẻ, không ghi rồi xóa bù (thẻ đã ghi thì tab khác có
    // thể đã sửa nó, xóa bù làm mất chỉnh sửa đó; lỗi đọc đồ thị thì không có thẻ nào được ghi).
    const card = await cards.create(i, subjectId, async () => {
      if (i.claimId && !(await graphStore.load()).claims.some((x) => x.id === i.claimId)) {
        throw new ConflictError("Mệnh đề của thẻ này vừa bị xóa. Tải lại trang, hoặc tạo thẻ không gắn mệnh đề.");
      }
    });
    // Môn bị xóa trong lúc đang tạo thẻ (sau lần kiểm môn ở trên): bỏ môn khỏi thẻ, như lần xóa môn đã làm với thẻ khác.
    if (subjectId && !(await subjects.exists(subjectId))) {
      await cards.clearSubject(subjectId);
      return c.json({ ...card, subjectId: null }, 201);
    }
    return c.json(card, 201);
  });
  app.put("/api/cards/:id", async (c) => c.json(await cards.update(c.req.param("id"), await body(c, CardInput))));
  app.delete("/api/cards/:id", async (c) => {
    // Kết quả ôn còn chờ thì ghi vào đồ thị trước: xóa thẻ không làm mất lần ôn đó (đồ thị đang lỗi thì chưa xóa). Thẻ được
    // chấm thêm (tab khác) trong lúc đang ghi thì remove không xóa mà trả lại thẻ: ghi nốt lần chấm đó rồi xóa lại.
    const id = c.req.param("id");
    for (let left = await cards.remove(id); left; left = await cards.remove(id)) await settleReviews(left);
    return c.json({ ok: true });
  });
  /**
   * Ghi vào đồ thị các kết quả ôn đã lưu trong thẻ mà đồ thị chưa nhận. Ôn thẻ cũng là một lần kiểm tra mệnh đề: Được/Dễ là
   * đúng, Quên/Khó là chưa. Mã thao tác theo lần ôn của thẻ, nên ghi lại không cộng hai lần.
   */
  const settleReviews = async (card: Card, graphFailed?: (e: unknown) => void) => {
    for (const p of card.pending ?? []) {
      try {
        // Theo lúc chấm, không phải lúc ghi nốt: ghi muộn vài ngày không biến lần ôn ngay sau khi học thành lần nhớ lại.
        // Bản cũ không lưu lúc chấm: lần chấm cuối của thẻ là lúc ôn cuối của nó.
        const at = p.at ?? (p === card.pending?.at(-1) ? card.srs.last_review : null);
        await d.orch.recordEvidence([p.claimId], p.correct, p.op, { source: "review", hintsUsed: 0, ...(at ? { at } : {}) });
      } catch (e) {
        if (!graphFailed) throw e;
        return graphFailed(e);
      }
      await cards.settled(card.id, p.op);
    }
  };
  /**
   * Ghi nốt mọi kết quả ôn còn chờ. Ghi đồ thị lỗi ở một thẻ không chặn thẻ khác; nhưng đồ thị đã nhận mà thẻ chưa bỏ được kết
   * quả đó ra thì dừng cả lượt: các thẻ sau thêm mã thao tác, có thể đẩy mã của lần đó ra khỏi đồ thị (chỉ nhớ OPS_KEEP mã),
   * và lần sau ghi lại thành cộng hai lần.
   */
  const settleAll = () => cards.all()
    .then(async (all) => { for (const x of all) await settleReviews(x, (e) => console.error(`Ghi nốt kết quả ôn của thẻ ${x.id} lỗi:`, e)); })
    .catch((e) => console.error("Ghi nốt kết quả ôn thẻ lỗi:", e));
  // Kết quả ôn bị bỏ dở lần trước (ghi đồ thị lỗi, tắt server): ghi nốt khi server chạy.
  void settleAll();
  app.post("/api/cards/:id/review", async (c) => {
    // reps bắt buộc: số lần ôn của thẻ lúc người học xem nó, để một lần chấm gửi hai lần (bấm lại, hai tab) chỉ tính một lần.
    const { rating, reps, front, back } = await body(c, z.strictObject({ rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), reps: z.number().int().min(0), front: z.string().optional(), back: z.string().optional() }));
    // Trang bản cũ không gửi nội dung đã xem: không chấm (thẻ có thể đã được sửa), để người học tải lại.
    if (front === undefined || back === undefined) throw new ConflictError("Trang đang mở là bản cũ của app. Tải lại trang rồi chấm thẻ nhé.");
    let card;
    try {
      card = await cards.review(c.req.param("id"), rating, new Date(), reps, front !== undefined && back !== undefined ? { front, back } : undefined);
    } catch (e) {
      if (!(e instanceof ReviewConflict)) throw e;
      // Thẻ đã được chấm từ trạng thái này (tab khác, hay lần bấm trước lưu thẻ xong rồi báo lỗi vì ghi đồ thị hỏng): ghi nốt
      // kết quả đã lưu (không phải mức chấm của request bị từ chối này) trước khi báo "đã chấm".
      const now = (await cards.all()).find((x) => x.id === c.req.param("id"));
      if (now) await settleReviews(now);
      throw new ConflictError(e.message);
    }
    // Ghi đồ thị lỗi: báo lỗi để người học bấm lại; lần bấm đó không chấm thẻ thêm mà chỉ ghi nốt kết quả đã lưu (ở trên).
    await settleReviews(card);
    // Kèm khoảng ôn dự kiến mới: thẻ "Quên" quay lại cuối hàng trong buổi ôn với lịch đã cập nhật.
    return c.json({ ...card, preview: previewIntervals(card.srs, new Date()) });
  });
  app.post("/api/cards/feedback", async (c) => {
    const i = await body(c, CardInput);
    const { claim } = await cardsFor(i);
    return c.json(await cardFeedback(i, claim?.text ?? null, { loadSettings: () => loadSettings(d.dir), engineFor: d.orch.engineFor, signal: c.req.raw.signal }));
  });
  app.post("/api/sessions/:id/illustrate", async (c) => {
    const { eventId, request } = await body(c, z.strictObject({
      eventId: z.string(),
      request: z.strictObject({ kind: z.enum(["svg", "demo"]).nullable(), idea: z.string().max(500) }).optional(),
    }));
    // Người học đóng app giữa chừng thì request bị hủy: dừng luôn lượt AI, không tốn token vô ích.
    return c.json(await d.orch.illustrate(c.req.param("id"), eventId, c.req.raw.signal, request ? { ...request, by: "learner" } : undefined), 201);
  });
  // Prompt hệ thống: xem, sửa, khôi phục bản gốc. Tên chỉ nhận theo danh sách prompt gốc.
  app.get("/api/prompts", async (c) => c.json(await listPrompts(d.dir)));
  app.get("/api/prompts/:name", async (c) => c.json(await getPrompt(d.dir, c.req.param("name"))));
  app.put("/api/prompts/:name", async (c) => {
    const { text } = await body(c, z.strictObject({ text: z.string().min(1).max(MAX_PROMPT_CHARS) }));
    await savePrompt(d.dir, c.req.param("name"), text);
    return c.json(await getPrompt(d.dir, c.req.param("name")));
  });
  app.delete("/api/prompts/:name", async (c) => {
    await resetPrompt(d.dir, c.req.param("name"));
    return c.json(await getPrompt(d.dir, c.req.param("name")));
  });
  app.post("/api/sessions/:id/research", async (c) => c.json(await d.orch.research(c.req.param("id"), c.req.raw.signal)));
  app.post("/api/subjects/:id/roadmap", async (c) => {
    const i = await body(c, z.strictObject({ goal: z.string().max(2000), feedback: z.string().max(2000).nullable().optional() }));
    return c.json(await d.orch.planRoadmap(c.req.param("id"), i.goal, i.feedback ?? null, c.req.raw.signal));
  });
  app.post("/api/subjects/:id/roadmap/:item/start", async (c) => c.json(await d.orch.startRoadmapItem(c.req.param("id"), c.req.param("item")), 201));
  app.post("/api/subjects/:id/research", async (c) => c.json(await d.orch.researchSubject(c.req.param("id"), c.req.raw.signal)));
  app.get("/api/notes/vault", async (c) => {
    const vault = (await loadSettings(d.dir)).vaultPath;
    if (!vault) return c.json({ vault: null, notes: [], total: 0 });
    return c.json({ vault, ...(await listVaultNotes(vault, await d.orch.importHistory(vault), 500, (c.req.query("q") ?? "").slice(0, 200), Math.max(0, Number(c.req.query("offset")) || 0))) });
  });
  app.post("/api/notes/import", async (c) => {
    if ((c.req.header("content-type") ?? "").startsWith("multipart/form-data")) {
      if (tooBig(c, MAX_IMPORT * 2_000_000)) throw new TooLarge("Ghi chú quá lớn.");
      const form = await c.req.parseBody({ all: true });
      const files = asFiles(form.files).filter((f) => isNoteFile(f.name));
      if (!files.length) throw new InputError("Chỉ nhận ghi chú .md hoặc .txt.");
      return c.json(await d.orch.importNotes({ files: await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))), subjectId: typeof form.subjectId === "string" ? form.subjectId || null : null }, c.req.raw.signal));
    }
    const i = await body(c, z.strictObject({ paths: z.array(z.string()).max(100), subjectId: z.string().nullable().optional(), vault: z.string().optional() }));
    return c.json(await d.orch.importNotes(i, c.req.raw.signal));
  });
  app.get("/api/focus", async (c) => c.json(await focus.all()));
  app.post("/api/focus", async (c) => c.json(await focus.add(await body(c, FocusInput)), 201));
  app.get("/api/graph", async (c) => c.json(await graphStore.load()));
  const noSync = { enabled: false, lastSync: null, waitingSessions: 0, pendingDeletes: [], errors: [] };
  app.get("/api/obsidian/sync", async (c) => c.json(d.sync ? await d.sync.status() : noSync));
  app.post("/api/obsidian/sync", async (c) => c.json(d.sync ? await d.sync.pull() : noSync));
  app.post("/api/obsidian/deletions", async (c) => {
    const i = await body(c, z.strictObject({ ids: z.array(z.string()).min(1).max(500), action: z.enum(["delete", "restore"]) }));
    return c.json(d.sync ? await d.sync.resolveDeletes(i.ids, i.action) : noSync);
  });
  app.post("/api/sessions/:id/graph", async (c) => c.json(await d.orch.extract(c.req.param("id")), 202));
  app.get("/api/subjects", async (c) => c.json({ subjects: (await subjects.load()).subjects }));
  app.post("/api/subjects", async (c) => c.json(await subjects.create(await body(c, SubjectInput)), 201));
  app.put("/api/subjects/:id", async (c) => c.json(await subjects.update(c.req.param("id"), await body(c, SubjectInput))));
  app.post("/api/subjects/:id/materials", async (c) => {
    if (tooBig(c, MAX_MATERIAL_BYTES + 1_000_000)) throw new TooLarge("File lớn hơn 20 MB.");
    const id = c.req.param("id");
    // Như tài liệu của buổi học: môn còn và kho còn chỗ thì mới đọc file (ảnh, PDF scan tốn một lượt AI chép chữ).
    await subjects.assertCanAddMaterial(id);
    if (isJson(c)) {
      const { mediaJob } = await body(c, MediaRef);
      const out = await subjects.addMaterial(id, media().result(mediaJob));
      media().forget(mediaJob);
      return c.json(out, 201);
    }
    const files = asFiles((await c.req.parseBody({ all: true })).file);
    if (files.length !== 1) throw new InputError("Gửi đúng một file mỗi lần.");
    const [m] = await readFiles(files, c.req.raw.signal);
    if (m.usage) console.log(`Đọc ${m.name} cho kho môn: ${m.usage.input + m.usage.output} token (${m.usage.model}).`);
    return c.json(await subjects.addMaterial(id, m), 201);
  });
  app.delete("/api/subjects/:id/materials/:mid", async (c) => c.json(await subjects.removeMaterial(c.req.param("id"), c.req.param("mid"))));
  /**
   * Dọn mệnh đề, thẻ và kho tài liệu của một môn đã gỡ: mệnh đề và thẻ vẫn giữ, thành "chưa xếp môn"; dọn xong thì môn ra
   * khỏi danh sách "đang xóa".
   */
  const clearSubjectRefs = async (id: string) => {
    await graphStore.change((g) => (g.claims.some((x) => x.subjectId === id)
      ? { graph: { ...g, claims: g.claims.map((x) => (x.subjectId === id ? { ...x, subjectId: null } : x)) }, out: null }
      : { graph: g, out: null }));
    await cards.clearSubject(id);
    await subjects.removeMaterials(id);
    await subjects.finishRemove(id);
  };
  // Lần xóa môn trước bị cắt ngang (lỗi ghi, tắt server): dọn nốt khi server chạy.
  void subjects.load().then((f) => Promise.all(f.deleting.map(clearSubjectRefs))).catch((e) => console.error("Dọn môn đã xóa dở lỗi:", e));
  app.delete("/api/subjects/:id", async (c) => {
    const id = c.req.param("id");
    // Gỡ môn trước (từ đây không gì mới gán được vào môn), rồi dọn mệnh đề và thẻ. Bị cắt ngang giữa chừng thì bấm xóa lại,
    // hay lần khởi động sau, dọn tiếp.
    await subjects.remove(id);
    await clearSubjectRefs(id);
    return c.json({ ok: true });
  });
  app.get("/api/sessions/:id", async (c) => {
    const s = await store.load(c.req.param("id"));
    if (!s) throw new NotFoundError();
    return c.json(s);
  });
  // "Báo sai": người học báo một nội dung AI viết là sai. Lưu bản chụp nội dung lúc báo, để thành mẫu cho bộ đo ảo giác.
  app.post("/api/sessions/:id/reports", async (c) => {
    const { eventId, note } = await body(c, z.strictObject({ eventId: z.string().min(1), note: z.string().max(MAX_REPORT_NOTE, `Ghi chú tối đa ${MAX_REPORT_NOTE} ký tự.`) }));
    const s = await store.load(c.req.param("id"));
    if (!s) throw new NotFoundError();
    const snap = snapshot(s, eventId);
    if (!snap) throw new InputError("Chỉ báo sai được bài giảng, câu trả lời, câu hỏi hay lời giải do AI viết.");
    return c.json(await reports.add({ id: randomUUID(), at: new Date().toISOString(), sessionId: s.id, goal: s.goal, eventId, note: note.trim(), ...snap }), 201);
  });
  app.get("/api/sessions/:id/reports", async (c) => {
    const id = c.req.param("id");
    return c.json((await reports.all()).filter((r) => r.sessionId === id).map((r) => ({ eventId: r.eventId, at: r.at })));
  });
  // Âm thanh/video: tải lên dạng luồng (tới 2 GB, không giữ trong RAM), chép lời chạy nền, giao diện hỏi tiến độ.
  app.post("/api/media", async (c) => {
    const max = MAX_MEDIA_MB * 1024 * 1024;
    if (tooBig(c, max)) throw new TooLarge(`File lớn hơn ${MAX_MEDIA_MB / 1024} GB.`);
    const raw = c.req.raw.body;
    if (!raw) throw new InputError("Thiếu nội dung file.");
    const m = media();
    const path = await m.receive(raw, max, c.req.raw.signal);
    return c.json(m.create(fileNameOf(c.req.header("x-file-name")), path), 202);
  });
  app.get("/api/media/:id", (c) => {
    const st = media().status(c.req.param("id"));
    if (!st) throw new NotFoundError("Không tìm thấy việc chép lời này (có thể đã quá một giờ).");
    return c.json(st);
  });
  app.delete("/api/media/:id", (c) => {
    media().cancel(c.req.param("id"));
    return c.json({ ok: true });
  });
  app.post("/api/sessions/:id/materials", async (c) => {
    if (tooBig(c, MAX_MATERIAL_BYTES + 1_000_000)) throw new TooLarge("File lớn hơn 20 MB.");
    if (isJson(c)) {
      const { mediaJob } = await body(c, MediaRef);
      await d.orch.assertCanAddMaterial(c.req.param("id"));
      const out = await d.orch.addMaterial(c.req.param("id"), media().result(mediaJob));
      media().forget(mediaJob);
      return c.json(out, 201);
    }
    const form = await c.req.parseBody({ all: true });
    const files = asFiles(form.file);
    if (files.length !== 1) throw new InputError("Gửi đúng một file mỗi lần.");
    await d.orch.assertCanAddMaterial(c.req.param("id"));
    const [m] = await readFiles(files, c.req.raw.signal);
    return c.json(await d.orch.addMaterial(c.req.param("id"), m), 201);
  });
  app.delete("/api/sessions/:id/materials/:mid", async (c) => c.json(await d.orch.removeMaterial(c.req.param("id"), c.req.param("mid"))));
  app.post("/api/sessions/:id/input", async (c) => {
    const input = await body(c, LearnerInput);
    // Thao tác luyện tập phải nói rõ bài người học đang thấy: trang bản cũ (không gửi) thì không đoán, kẻo tính nhầm sang bài
    // mới mà tab khác vừa mở.
    if (input.type.startsWith("practice_") && !("exerciseId" in input && input.exerciseId)) {
      throw new ConflictError("Trang đang mở là bản cũ của app. Tải lại trang rồi làm tiếp nhé.");
    }
    return c.json(await d.orch.submit(c.req.param("id"), input), 202);
  });
  app.post("/api/sessions/:id/abort", async (c) => {
    await d.orch.abort(c.req.param("id"));
    return c.body(null, 204);
  });
  app.post("/api/sessions/:id/review", async (c) => c.json(await d.orch.createReviewSession(c.req.param("id")), 201));
  app.get("/api/reviews", async (c) => c.json(reviewSchedule(await store.all(), new Date().toISOString())));
  app.get("/api/today", async (c) => {
    const now = new Date().toISOString();
    const [all, cs, g] = await Promise.all([store.all(), cards.all(), graphStore.load()]);
    return c.json(todayPlan({ now, cards: cs, reviews: reviewSchedule(all, now), claims: g.claims }));
  });

  app.get("/api/sessions/:id/events", async (c) => {
    const id = c.req.param("id");
    if (!(await store.load(id))) throw new NotFoundError();
    return streamSSE(c, async (stream) => {
      // Mọi lần ghi (session đầu tiên, bản publish, bản nháp) đi qua một chuỗi promise nên giữ đúng thứ tự.
      // Đăng ký nghe trước rồi mới đọc, để không lỡ lần publish xảy ra giữa hai bước; session cũ hơn bản đã gửi thì bỏ.
      // Theo dõi việc đóng trước lần await đầu tiên: client đóng lúc đang đọc session thì vẫn biết mà gỡ các listener,
      // không treo mãi (onAbort và sự kiện abort đăng ký muộn không bắn lại).
      const closed = new Promise<void>((resolve) => {
        stream.onAbort(resolve);
        c.req.raw.signal.addEventListener("abort", () => resolve());
        if (stream.aborted || c.req.raw.signal.aborted) resolve();
      });
      let chain = Promise.resolve();
      let lastAt = "";
      const write = (event: string, data: unknown) => {
        chain = chain.then(() => stream.writeSSE({ event, data: JSON.stringify(data) })).catch(() => {});
      };
      const sendSession = (s: Session) => {
        chain = chain.then(async () => {
          if (s.updatedAt < lastAt) return;
          lastAt = s.updatedAt;
          await stream.writeSSE({ event: "session", data: JSON.stringify(s) });
        }).catch(() => {});
      };
      const off = d.hub.subscribe(id, sendSession);
      // Bản nháp tới trước session đầu tiên thì client tự bỏ qua (chưa biết lượt nào đang chạy).
      const offDraft = d.hub.subscribeDraft(id, (dr) => write("draft", dr));
      const offDrawing = d.hub.subscribeDrawing(id, (ids) => write("drawing", ids));
      let ping: ReturnType<typeof setInterval> | undefined;
      // Đọc session lỗi (luồng đóng vì lỗi) thì vẫn gỡ mọi listener và timer.
      try {
        const first = await store.load(id);
        if (first) sendSession(first);
        write("drawing", d.hub.drawingOf(id));
        ping = setInterval(() => void stream.write(": ping\n\n").catch(() => {}), 15_000);
        await closed;
      } finally {
        clearInterval(ping);
        off();
        offDraft();
        offDrawing();
      }
    });
  });

  app.all("/api/*", (c) => c.json({ error: "Không có đường dẫn API này." }, 404));

  if (d.staticDir) {
    const root = d.staticDir;
    app.use("/*", serveStatic({ root }));
    app.get("/*", serveStatic({ root, path: "index.html" }));
  }
  return app;
}
