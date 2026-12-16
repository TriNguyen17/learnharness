import type { ReviewItem } from "../../shared/review";
import type { TodayPlan } from "../../shared/today";
import type { Calibration, EngineId, GoalType, LearnerInput, LearnerProfile, MetricSample, Session, SessionModel, Settings, Trait } from "../../shared/schemas";
import type { MethodCard } from "../../server/methods/catalog";
import type { Subject } from "../../server/store/subjects";
import type { GraphData } from "../../shared/graph";
import type { Card } from "../../server/store/cards";
import type { SyncStatus } from "../../server/obsidian-sync";

import type { AdaptProposal } from "../../server/adapt";
export type { AdaptProposal };
export type CardDraft = { front: string; back: string; kind: "basic" | "reinvent"; claimId?: string | null; sessionId?: string | null; subjectId?: string | null };
export type DueCard = Card & { preview: Record<"1" | "2" | "3" | "4", string>; claim: string | null; premises: string[] };
import type { SessionSummary } from "../../shared/summary";
import type { Status } from "../../server/status";

export type KeySummary = Record<"gemini", { set: boolean; last4: string | null }>;

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * Chế độ server (DEMO hay thật) của trang: theo phản hồi đầu tiên trang nhận được (mọi phản hồi API mang header x-lh-mode;
 * /status cũng báo), tức là chế độ của dữ liệu trang đã tải; về sau không ghi đè. Gửi kèm mọi lệnh ghi để server từ chối nếu
 * đã đổi chế độ (412). Một phản hồi sau thấy chế độ khác, hay server trả 412: trang không ghi gì nữa cho tới khi tải lại.
 */
let pageDemo: boolean | null = null;
let modeChanged = false;
function sawMode(demo: boolean): void {
  if (pageDemo === null) pageDemo = demo;
  else if (pageDemo !== demo) markModeChanged();
}
const MODE_CHANGED = "Server vừa được bật lại ở chế độ khác (DEMO hay dữ liệu thật) với trang đang hiện. Tải lại trang rồi làm lại.";
function markModeChanged(): void {
  if (modeChanged) return;
  modeChanged = true;
  if (typeof window !== "undefined") window.dispatchEvent(new Event("lh:mode-changed"));
}
/** Server đã đổi chế độ so với trang (cần tải lại trang). */
export const serverModeChanged = (): boolean => modeChanged;

async function call<T>(method: string, path: string, body?: unknown, extra: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  if (method !== "GET" && modeChanged) throw new ApiError(MODE_CHANGED, 412);
  if (method !== "GET" && pageDemo !== null) extra = { ...extra, headers: { ...extra.headers, "x-lh-demo": pageDemo ? "1" : "0" } };
  const init: RequestInit = { method, signal: extra.signal };
  // File (Blob) gửi nguyên làm thân request: trình duyệt đọc dần từ đĩa, không nạp cả file vào bộ nhớ.
  if (body instanceof FormData || body instanceof Blob) {
    init.body = body;
    init.headers = extra.headers;
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "content-type": "application/json", ...extra.headers };
  } else {
    init.headers = extra.headers;
  }
  let r: Response;
  try {
    r = await fetch(`/api${path}`, init);
  } catch (e) {
    if (extra.signal?.aborted) throw new ApiError("Đã hủy.", 0);
    throw new ApiError("Không kết nối được máy chủ LearnHarness. Kiểm tra server còn chạy không.", 0);
  }
  if (r.status === 204) return undefined as T;
  const mode = r.headers.get("x-lh-mode");
  if (mode === "demo" || mode === "real") sawMode(mode === "demo");
  const data = await r.json().catch(() => null);
  if (r.status === 412) markModeChanged();
  if (!r.ok) throw new ApiError(data?.error ?? `Lỗi ${r.status}`, r.status);
  return data as T;
}

export type NewSessionInput = { goal: string; context: string; goalType: GoalType; files: File[]; subjectId: string | null; mediaJobs?: string[]; model?: SessionModel | null };
/** Trạng thái một việc chép lời âm thanh/video (server/media/jobs.ts). */
export type MediaStatus = {
  id: string; name: string; stage: "queued" | "model" | "audio" | "transcribing" | "frames" | "reading" | "done" | "error" | "canceled";
  progress: number | null; label: string; error: string | null; kind: "audio" | "video" | null;
};
export type SubjectEdit = { name: string; field: string; color?: string };

export const api = {
  status: () => call<Status>("GET", "/status").then((s) => {
    sawMode(!!s.demo);
    return s;
  }),
  settings: () => call<Settings>("GET", "/settings"),
  saveSettings: (s: Settings) => call<Settings>("PUT", "/settings", s),
  models: () => call<Record<EngineId, string[]>>("GET", "/models"),
  keys: () => call<KeySummary>("GET", "/keys"),
  saveKey: (engine: "gemini", key: string | null) => call<KeySummary>("PUT", "/keys", { engine, key }),
  methods: () => call<MethodCard[]>("GET", "/methods"),
  profile: () => call<{ profile: LearnerProfile | null; calibration: Calibration; current?: MetricSample; elapsed?: number }>("GET", "/profile"),
  saveProfile: (p: { summary: string; traits: Trait[]; teachingAdjustments: string[]; base?: string | null }) => call<LearnerProfile>("PUT", "/profile", p),
  startInterview: () => call<Session>("POST", "/profile/interview"),
  sessions: () => call<SessionSummary[]>("GET", "/sessions"),
  session: (id: string) => call<Session>("GET", `/sessions/${id}`),
  createSession: (i: NewSessionInput) => {
    const mediaJobs = i.mediaJobs ?? [];
    const model = i.model ?? null;
    if (!i.files.length) return call<Session>("POST", "/sessions", { goal: i.goal, context: i.context, goalType: i.goalType, subjectId: i.subjectId, mediaJobs, model });
    const f = new FormData();
    f.append("goal", i.goal);
    f.append("context", i.context);
    f.append("goalType", i.goalType);
    if (i.subjectId) f.append("subjectId", i.subjectId);
    if (model) f.append("model", JSON.stringify(model));
    for (const file of i.files) f.append("files", file);
    for (const id of mediaJobs) f.append("mediaJobs", id);
    return call<Session>("POST", "/sessions", f);
  },
  /** Gửi file âm thanh/video để chép lời (chạy nền); trả trạng thái job. */
  uploadMedia: (file: File, signal?: AbortSignal) =>
    call<MediaStatus>("POST", "/media", file, { signal, headers: { "x-file-name": encodeURIComponent(file.name), "content-type": file.type || "application/octet-stream" } }),
  mediaStatus: (id: string) => call<MediaStatus>("GET", `/media/${id}`),
  cancelMedia: (id: string) => call<{ ok: boolean }>("DELETE", `/media/${id}`),
  addMaterialFromJob: (id: string, mediaJob: string) => call<Session>("POST", `/sessions/${id}/materials`, { mediaJob }),
  addSubjectMaterialFromJob: (id: string, mediaJob: string) => call<Subject>("POST", `/subjects/${id}/materials`, { mediaJob }),
  addMaterial: (id: string, file: File) => {
    const f = new FormData();
    f.append("file", file);
    return call<Session>("POST", `/sessions/${id}/materials`, f);
  },
  removeMaterial: (id: string, mid: string) => call<Session>("DELETE", `/sessions/${id}/materials/${mid}`),
  input: (id: string, input: LearnerInput) => call<Session>("POST", `/sessions/${id}/input`, input),
  abort: (id: string) => call<void>("POST", `/sessions/${id}/abort`),
  review: (id: string) => call<Session>("POST", `/sessions/${id}/review`),
  reviews: () => call<ReviewItem[]>("GET", "/reviews"),
  today: () => call<TodayPlan>("GET", "/today"),
  subjects: () => call<{ subjects: Subject[] }>("GET", "/subjects").then((r) => r.subjects),
  createSubject: (s: SubjectEdit) => call<Subject>("POST", "/subjects", s),
  updateSubject: (id: string, s: SubjectEdit) => call<Subject>("PUT", `/subjects/${id}`, s),
  addSubjectMaterial: (id: string, file: File) => {
    const f = new FormData();
    f.append("file", file);
    return call<Subject>("POST", `/subjects/${id}/materials`, f);
  },
  removeSubjectMaterial: (id: string, mid: string) => call<Subject>("DELETE", `/subjects/${id}/materials/${mid}`),
  deleteSubject: (id: string) => call<{ ok: boolean }>("DELETE", `/subjects/${id}`),
  setSessionSubject: (id: string, subjectId: string | null) => call<{ ok: boolean }>("PUT", `/sessions/${id}/subject`, { subjectId }),
  practice: (i: { claimIds?: string[]; sessionId?: string; subjectId?: string; interleave?: boolean; focus?: string; ownProblem?: string; model?: SessionModel | null; continueOf?: string }) => call<Session>("POST", "/practice", i),
  setModel: (id: string, model: SessionModel | null) => call<Session>("PUT", `/sessions/${id}/model`, { model }),
  message: (id: string, text: string) => call<Session>("POST", `/sessions/${id}/input`, { type: "message", text }),
  transcribe: (file: File) => {
    const f = new FormData();
    f.append("file", file);
    return call<{ text: string }>("POST", "/transcribe", f);
  },
  cards: () => call<Card[]>("GET", "/cards"),
  dueCards: () => call<DueCard[]>("GET", "/cards/due"),
  createCard: (c: CardDraft) => call<Card>("POST", "/cards", c),
  updateCard: (id: string, c: CardDraft) => call<Card>("PUT", `/cards/${id}`, c),
  deleteCard: (id: string) => call<{ ok: boolean }>("DELETE", `/cards/${id}`),
  /** reps: số lần ôn của thẻ lúc người học xem; thẻ đã được chấm từ đó thì server trả 409, không chấm lại. */
  reviewCard: (id: string, rating: 1 | 2 | 3 | 4, reps: number, shown?: { front: string; back: string }) => call<Card & { preview: DueCard["preview"] }>("POST", `/cards/${id}/review`, { rating, reps, ...shown }),
  cardFeedback: (c: CardDraft) => call<{ ok: boolean; issues: string[]; front: string; back: string }>("POST", "/cards/feedback", c),
  planRoadmap: (id: string, goal: string, feedback: string | null) => call<Subject>("POST", `/subjects/${id}/roadmap`, { goal, feedback }),
  startRoadmapItem: (id: string, item: string) => call<Session>("POST", `/subjects/${id}/roadmap/${item}/start`),
  reportError: (id: string, eventId: string, note: string) => call<{ id: string }>("POST", `/sessions/${id}/reports`, { eventId, note }),
  reports: (id: string) => call<{ eventId: string; at: string }[]>("GET", `/sessions/${id}/reports`),
  illustrate: (id: string, eventId: string, request?: { kind: "svg" | "demo" | null; idea: string }) =>
    call<Session>("POST", `/sessions/${id}/illustrate`, { eventId, ...(request ? { request } : {}) }),
  research: (id: string) => call<Session>("POST", `/sessions/${id}/research`),
  researchSubject: (id: string) => call<Subject>("POST", `/subjects/${id}/research`),
  vaultNotes: (q = "", offset = 0) => call<{ vault: string | null; total: number; notes: { path: string; mtime: string; size: number; status: "new" | "changed" | "imported" }[] }>("GET", `/notes/vault?q=${encodeURIComponent(q)}&offset=${offset}`),
  importNotes: (i: { paths?: string[]; files?: File[]; subjectId: string | null; vault?: string }) => {
    if (i.files?.length) {
      const f = new FormData();
      for (const file of i.files) f.append("files", file);
      if (i.subjectId) f.append("subjectId", i.subjectId);
      return call<{ added: number; touched: number; notes: number }>("POST", "/notes/import", f);
    }
    return call<{ added: number; touched: number; notes: number }>("POST", "/notes/import", { paths: i.paths ?? [], subjectId: i.subjectId, ...(i.vault ? { vault: i.vault } : {}) });
  },
  logFocus: (i: { sessionId: string | null; minutes: number; intention: string }) => call<unknown>("POST", "/focus", i),
  focus: () => call<{ at: string; minutes: number; sessionId: string | null; intention: string }[]>("GET", "/focus"),
  adapt: () => call<AdaptProposal>("POST", `/profile/adapt?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`),
  acceptAdapt: (p: AdaptProposal) => call<LearnerProfile>("POST", "/profile/adapt/accept", p),
  graph: () => call<GraphData>("GET", "/graph"),
  obsidianSync: () => call<SyncStatus>("GET", "/obsidian/sync"),
  obsidianSyncNow: () => call<SyncStatus>("POST", "/obsidian/sync"),
  obsidianDeletions: (ids: string[], action: "delete" | "restore") => call<SyncStatus>("POST", "/obsidian/deletions", { ids, action }),
  extract: (id: string) => call<Session>("POST", `/sessions/${id}/graph`),
  rename: (id: string, title: string) => call<Session>("PUT", `/sessions/${id}/title`, { title }),
  prompts: () => call<{ name: string; edited: boolean; outdated: boolean }[]>("GET", "/prompts"),
  prompt: (name: string) => call<{ name: string; text: string; original: string; edited: boolean; outdated: boolean }>("GET", `/prompts/${encodeURIComponent(name)}`),
  savePrompt: (name: string, text: string) => call<{ name: string; text: string; original: string; edited: boolean; outdated: boolean }>("PUT", `/prompts/${encodeURIComponent(name)}`, { text }),
  resetPrompt: (name: string) => call<{ name: string; text: string; original: string; edited: boolean; outdated: boolean }>("DELETE", `/prompts/${encodeURIComponent(name)}`),
  shutdown: () => call<{ ok: boolean }>("POST", "/shutdown"),
};
