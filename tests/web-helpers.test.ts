import { expect, test } from "vitest";
import { serverStatusLine, sessionStatusLine } from "../web/src/labels";
import { focusGoal } from "../web/src/focusGoal";
import { modelLabel, modelName } from "../web/src/modelNames";
import { promptAction } from "../web/src/promptBar";
import { confidenceColor, formatTokens, mainRole, nextModelChoice, steerHint, totalTokens } from "../web/src/sessionView";

test("sessionStatusLine says what the session is waiting for", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const at = "2026-12-09T12:00:00Z";
  expect(sessionStatusLine({ status: "waiting", phase: "probe", updatedAt: at }, now)).toBe("Chờ bạn trả lời · 2 ngày trước");
  expect(sessionStatusLine({ status: "running", phase: "teach", updatedAt: at }, now)).toBe("AI đang làm…");
  expect(sessionStatusLine({ status: "error", phase: "teach", updatedAt: at }, now)).toBe("Lượt AI bị lỗi");
  expect(sessionStatusLine({ status: "idle", phase: "done", updatedAt: at }, now)).toBe("Đã xong · 2 ngày trước");
  expect(sessionStatusLine({ status: "idle", phase: "teach", updatedAt: at }, now)).toBe("Đang dạy · 2 ngày trước");
});

test("sessionStatusLine tells same-titled sessions apart: step progress, which review, finished when", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const at = "2026-12-10T12:00:00Z";
  const base = { kind: "learn" as const, reviewOf: null, nodes: 6, done: 2, updatedAt: at };
  expect(sessionStatusLine({ ...base, status: "idle", phase: "teach" }, now)).toBe("Đang học · Bước 3/6 · 1 ngày trước");
  expect(sessionStatusLine({ ...base, status: "waiting", phase: "teach" }, now)).toBe("Chờ bạn trả lời · Bước 3/6 · 1 ngày trước");
  expect(sessionStatusLine({ ...base, status: "running", phase: "teach" }, now)).toBe("AI đang làm… · Bước 3/6");
  expect(sessionStatusLine({ ...base, reviewOf: "root", status: "idle", phase: "done" }, now, 2)).toBe("Ôn lần 2 · Đã xong · 1 ngày trước");
  expect(sessionStatusLine({ ...base, status: "idle", phase: "done" }, now)).toBe("Đã xong · 1 ngày trước");
  expect(sessionStatusLine({ ...base, kind: "practice", nodes: 0, done: 0, status: "idle", phase: "practice" }, now)).toBe("Luyện tập · 1 ngày trước");
});

test("the step shows only while teaching; a finished session counts from when it was completed, not from a later rename", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const base = { kind: "learn" as const, reviewOf: null, nodes: 6, updatedAt: "2026-12-10T12:00:00Z" };
  expect(sessionStatusLine({ ...base, done: 0, status: "waiting", phase: "plan" }, now)).toBe("Chờ bạn duyệt lộ trình · 1 ngày trước");
  expect(sessionStatusLine({ ...base, done: 6, status: "waiting", phase: "wrapup" }, now)).toBe("Chờ bạn trả lời · 1 ngày trước");
  expect(sessionStatusLine({ ...base, done: 6, status: "running", phase: "wrapup" }, now)).toBe("AI đang làm…");
  expect(sessionStatusLine({ ...base, done: 6, status: "idle", phase: "done", completedAt: "2026-12-08T12:00:00Z" }, now)).toBe("Đã xong · 3 ngày trước");
});

test("promptAction turns the bar text into the right request", () => {
  expect(promptAction("learn", "  Hiểu attention ", [])).toEqual({ kind: "learn", goal: "Hiểu attention" });
  expect(promptAction("learn", "  ", [])).toEqual({ kind: "empty" });
  expect(promptAction("practice", "thiên về toán", ["c1", "c2"])).toEqual({ kind: "practice_picked", claimIds: ["c1", "c2"], focus: "thiên về toán" });
  expect(promptAction("practice", "", ["c1"])).toEqual({ kind: "practice_picked", claimIds: ["c1"], focus: null });
  expect(promptAction("practice", "Tính tích phân 1/z", [])).toEqual({ kind: "practice_own", ownProblem: "Tính tích phân 1/z" });
  expect(promptAction("practice", "", [])).toEqual({ kind: "practice_weak" });
  // Quá giới hạn thì từ chối, không cắt âm thầm (cắt có thể bỏ mất kết luận của một bước đã chọn).
  expect(promptAction("practice", "x", Array.from({ length: 12 }, (_, i) => `c${i}`))).toEqual({ kind: "too_many", max: 10 });
  expect(promptAction("practice", "", Array.from({ length: 10 }, (_, i) => `c${i}`)).kind).toBe("practice_picked");
});

test("formatTokens shortens like the video footer", () => {
  expect(formatTokens(950)).toBe("950");
  expect(formatTokens(9100)).toBe("9.1k");
  expect(formatTokens(1_100_000)).toBe("1.1M");
});

test("totalTokens adds input and output of every turn", () => {
  const u = (input: number, output: number) => ({ at: "t", role: "teacher" as const, engine: "claude" as const, model: null, effort: null, input, output, cacheRead: 5, cacheWrite: 5, durationMs: 1 });
  expect(totalTokens([u(100, 20), u(300, 80)])).toBe(500);
  expect(totalTokens([])).toBe(0);
});

test("confidenceColor goes from amber when unsure to green when sure; none when unset", () => {
  expect(confidenceColor(null)).toBe("var(--color-faint)");
  expect(confidenceColor(20)).toBe("var(--color-star)");
  expect(confidenceColor(50)).toBe("var(--color-nebula)");
  expect(confidenceColor(90)).toBe("var(--color-good)");
});

test("mainRole picks the role a model change applies to", () => {
  expect(mainRole({ kind: "learn", phase: "probe" })).toBe("prober");
  expect(mainRole({ kind: "learn", phase: "plan" })).toBe("planner");
  expect(mainRole({ kind: "learn", phase: "teach" })).toBe("teacher");
  expect(mainRole({ kind: "practice", phase: "practice" })).toBe("coach");
  expect(mainRole({ kind: "learn", phase: "report" })).toBe("prober");
  expect(mainRole({ kind: "profile", phase: "interview" })).toBeNull();
});

test("nextModelChoice changes only the field picked; clearing both means follow Settings", () => {
  expect(nextModelChoice(null, { effort: "low" })).toEqual({ model: null, effort: "low" });
  expect(nextModelChoice(null, { model: "sonnet" })).toEqual({ model: "sonnet", effort: null });
  expect(nextModelChoice({ model: "sonnet", effort: null }, { effort: "max" })).toEqual({ model: "sonnet", effort: "max" });
  expect(nextModelChoice({ model: null, effort: "low" }, { model: "haiku" })).toEqual({ model: "haiku", effort: "low" });
  expect(nextModelChoice({ model: "sonnet", effort: "low" }, { model: null, effort: null })).toBeNull();
});

test("steerHint says what Enter will do", () => {
  const base = { running: false, queued: false, failed: false, later: false, error: null };
  expect(steerHint(base)).toBe("↵ gửi · ⇧↵ xuống dòng");
  expect(steerHint({ ...base, later: true })).toBe("Tin nhắn được ghi lại; AI đọc ở lượt kế tiếp.");
  expect(steerHint({ ...base, running: true })).toBe("AI đang làm; ↵ để gửi ngay khi xong lượt này.");
  expect(steerHint({ ...base, running: true, queued: true })).toBe("Sẽ gửi khi AI xong lượt này.");
  expect(steerHint({ ...base, failed: true })).toBe("Lượt AI đang lỗi: tin nhắn được ghi lại, AI đọc khi bạn bấm Thử lại.");
  expect(steerHint({ ...base, running: true, error: "mất mạng" })).toBe("mất mạng");
});

test("promptAction refuses a focus longer than the server accepts (300 chars) instead of sending it", () => {
  expect(promptAction("practice", "x".repeat(300), ["c1"])).toMatchObject({ kind: "practice_picked", focus: "x".repeat(300) });
  expect(promptAction("practice", "x".repeat(301), ["c1"])).toEqual({ kind: "too_long", max: 300 });
  expect(promptAction("practice", "x".repeat(301), [])).toMatchObject({ kind: "practice_own" });
});

test("focusGoal keeps trying until the goal box exists, then focuses it once; gives up after the last try", () => {
  let calls = 0;
  let focused = 0;
  const el = { focus: () => { focused++; } };
  const queue: (() => void)[] = [];
  const doc = { getElementById: (id: string) => (id === "goal" && ++calls > 3 ? el : null) };
  focusGoal(doc as never, (f) => queue.push(f), 10);
  while (queue.length) queue.shift()!();
  expect(focused).toBe(1);
  expect(calls).toBe(4);
  let tries = 0;
  const never = { getElementById: () => { tries++; return null; } };
  focusGoal(never as never, (f) => queue.push(f), 5);
  while (queue.length) queue.shift()!();
  expect(tries).toBe(6);
});

test("modelLabel adds the full Claude name to an alias and leaves other ids alone", () => {
  expect(modelLabel("opus")).toBe("Opus 5.5 (opus)");
  expect(modelLabel("sonnet")).toBe("Sonnet 5.5 (sonnet)");
  expect(modelLabel("haiku")).toBe("Haiku 5.5 (haiku)");
  expect(modelLabel("fable")).toBe("Fable 5.2 (fable)");
  expect(modelLabel("gemini-2.5-pro")).toBe("gemini-2.5-pro");
  expect(modelName("opus")).toBe("Opus 5.5");
  expect(modelName("gemini-2.5-pro")).toBe("gemini-2.5-pro");
});

test("secondary text colours stay readable: faint text has at least WCAG AA contrast (4.5:1) on both dark backgrounds, muted is brighter", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../web/src/styles.css", import.meta.url), "utf8");
  const color = (name: string) => css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`))![1];
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const bg of ["surface", "void", "raised"]) expect(ratio(color("faint"), color(bg))).toBeGreaterThanOrEqual(4.5);
  expect(lum(color("muted"))).toBeGreaterThan(lum(color("faint")) * 1.25);
});

test("serverStatusLine says DEMO, and only promises separate data when the demo really uses its own folder", () => {
  const claude = { ok: true, version: "2.1", error: null };
  expect(serverStatusLine(null)).toBe("Đang kiểm tra…");
  expect(serverStatusLine({ claude })).toBe("Claude sẵn sàng");
  expect(serverStatusLine({ claude: { ...claude, ok: false } })).toBe("Claude chưa sẵn sàng");
  expect(serverStatusLine({ claude, demo: true, demoDataSeparate: true })).toBe("DEMO · dữ liệu riêng");
  expect(serverStatusLine({ claude, demo: true, demoDataSeparate: false })).toBe("DEMO · dùng LH_DATA_DIR");
});

test("no component paints text with the old dim colours directly (SVG labels included); they use the theme variables", async () => {
  const { readFile, readdir } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const root = new URL("../web/src/", import.meta.url).pathname;
  const files = (await readdir(root, { recursive: true })).filter((f) => /\.(tsx|ts)$/.test(f));
  const bad: string[] = [];
  for (const f of files) {
    const text = await readFile(join(root, f), "utf8");
    if (/#535a67|#7a8291/i.test(text)) bad.push(f);
  }
  expect(bad).toEqual([]);
});

test("exerciseTried: the knowledge a practice problem trains stays hidden until the learner has tried that problem", async () => {
  const { exerciseTried } = await import("../web/src/sessionView");
  const ev = (id: string, type: string, extra: object = {}) => ({ id, type, at: "2026-12-12T00:00:00.000Z", ...extra });
  const events = [
    ev("x1", "exercise"), ev("a1", "attempt", { text: "thử", wantHint: false, solution: false }), ev("c1", "coach"),
    ev("x2", "exercise"),
  ] as unknown as Parameters<typeof exerciseTried>[0];
  expect(exerciseTried(events, "x1")).toBe(true);
  // Bài mới: chưa thử thì chưa hiện, dù bài trước đã thử.
  expect(exerciseTried(events, "x2")).toBe(false);
  // Xin gợi ý hay xem lời giải cũng là đã thử.
  expect(exerciseTried([...events, ev("a2", "attempt", { text: "", wantHint: true, solution: false })] as typeof events, "x2")).toBe(true);
  expect(exerciseTried([...events, ev("a3", "attempt", { text: "", wantHint: false, solution: true })] as typeof events, "x2")).toBe(true);
});
