import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { z } from "zod";
import { dataDir, readJson, serial, StoreError, writeJsonAtomic, writeTextAtomic } from "../server/store/files";
import { loadMaterialTexts, saveMaterialText } from "../server/store/materials";
import { loadProfile, saveProfile, updateProfile } from "../server/store/profile";
import { SessionStore, summarize } from "../server/store/sessions";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "../server/store/settings";
import type { LearnerProfile, MaterialMeta, Session } from "../shared/schemas";
import { choiceQ, makeSession, asRoot } from "./helpers";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lh-store-"));
  process.env.LH_DATA_DIR = dir;
});

test("summarize computes running, error, waiting and idle with turn status taking priority", () => {
  const pending = { role: "probe" as const, nodeId: null, questions: [choiceQ()] };
  const plan = { message: "m", bigPicture: "b", metalearning: { why: "w", concepts: [], facts: [], procedures: [], how: "h" }, nodes: [] };
  const base = makeSession();
  const cases: [Partial<Session>, string][] = [
    [{ pending, turn: { ...base.turn, status: "running" } }, "running"],
    [{ pending, turn: { ...base.turn, status: "error", error: "Lỗi" } }, "error"],
    [{ pending }, "waiting"],
    [{ phase: "plan", plan }, "waiting"],
    [{ phase: "report" }, "waiting"],
    [{ kind: "practice", phase: "practice" }, "waiting"],
    [{ phase: "plan", plan, planAccepted: true }, "idle"],
    [{ phase: "plan" }, "idle"],
    [{ kind: "practice", phase: "done" }, "idle"],
    [{}, "idle"],
  ];
  for (const [overrides, status] of cases) expect(summarize(makeSession(overrides)).status).toBe(status);
});

test("SessionStore.load defaults modelOverride to null for an old session file", async () => {
  const old: Record<string, unknown> = { ...makeSession() };
  delete old.modelOverride;
  delete old.unreadMessages;
  await mkdir(join(dir, "sessions"));
  await writeFile(join(dir, "sessions", "s1.json"), JSON.stringify(old));
  expect((await new SessionStore(dir).load("s1"))?.modelOverride).toBeNull();
  expect((await new SessionStore(dir).load("s1"))?.unreadMessages).toEqual([]);
});

test("writeJsonAtomic + readJson round-trip and leave no temp files in the directory", async () => {
  expect(dataDir()).toBe(dir);
  const file = join(dir, "x.json");
  await writeJsonAtomic(file, { a: 1, b: "hai" });
  await writeJsonAtomic(file, { a: 2, b: "ba" });
  expect(await readJson(file, z.object({ a: z.number(), b: z.string() }))).toEqual({ a: 2, b: "ba" });
  expect(await readdir(dir)).toEqual(["x.json"]);
});

test("readJson returns null for a missing file and throws StoreError naming the path for invalid JSON", async () => {
  expect(await readJson(join(dir, "missing.json"), z.object({}))).toBeNull();
  const bad = join(dir, "bad.json");
  await writeFile(bad, "{ không phải json");
  await expect(readJson(bad, z.object({}))).rejects.toThrow(StoreError);
  await expect(readJson(bad, z.object({}))).rejects.toThrow(bad);
});

test("SessionStore.list returns summaries sorted by updatedAt desc", async () => {
  const store = new SessionStore(dir);
  await store.save(makeSession({ id: "old", updatedAt: "2026-12-01T00:00:00.000Z" }));
  await store.save(makeSession({ id: "new", title: "Mới", updatedAt: "2026-12-09T00:00:00.000Z" }));
  const list = await store.list();
  expect(list.map((s) => s.id)).toEqual(["new", "old"]);
  expect(list[0]).toMatchObject({ id: "new", kind: "learn", title: "Mới", phase: "probe", goalType: "deep", updatedAt: "2026-12-09T00:00:00.000Z", reviewOf: null, nodes: 0, done: 0, activity: [] });
  expect((await store.load("old"))?.id).toBe("old");
  expect(await store.load("nope")).toBeNull();
  expect((await store.all()).length).toBe(2);
  expect(await readdir(join(dir, "sessions"))).toContain("old.json");
});

test("loadSettings returns DEFAULT_SETTINGS when missing; saveSettings persists vaultPath", async () => {
  const s = await loadSettings(dir);
  expect(s).toEqual(DEFAULT_SETTINGS);
  expect(s.roles.planner).toEqual({ engine: "claude", model: "opus", effort: "high" });
  expect(s.roles.profiler).toEqual({ engine: "claude", model: "sonnet", effort: "medium" });
  expect(s.roles.teacher.effort).toBe("high");
  expect(s.enabledMethods.length).toBe(24);
  await saveSettings(dir, { ...s, vaultPath: "/mnt/c/Vault" });
  expect((await loadSettings(dir)).vaultPath).toBe("/mnt/c/Vault");
});

test("loadProfile returns null when missing; saveProfile round-trips", async () => {
  expect(await loadProfile(dir)).toBeNull();
  const p: LearnerProfile = { version: 1, updatedAt: "2026-12-10T00:00:00.000Z", interviewSessionId: "s1", summary: "Thích ví dụ", traits: [], teachingAdjustments: ["Ví dụ trước"], experiments: [], adaptedAt: null };
  await saveProfile(dir, p);
  expect(await loadProfile(dir)).toEqual(p);
});

test("saveMaterialText + loadMaterialTexts round-trip in meta order; a missing file yields empty text", async () => {
  const meta = (id: string): MaterialMeta => ({ id, name: `${id}.md`, kind: "text", chars: 3, truncated: false, addedAt: "2026-12-10T00:00:00.000Z" });
  await saveMaterialText(dir, "s1", "m1", "một");
  await saveMaterialText(dir, "s1", "m2", "hai");
  const got = await loadMaterialTexts(dir, "s1", [meta("m2"), meta("m1"), meta("gone")]);
  expect(got.map((g) => [g.meta.id, g.text])).toEqual([["m2", "hai"], ["m1", "một"], ["gone", ""]]);
});

test("writeTextAtomic removes its temp file when the final rename fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-atomic-"));
  const target = join(dir, "note.md");
  await mkdir(target);
  await expect(writeTextAtomic(target, "x")).rejects.toThrow();
  expect((await readdir(dir)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
});

test("updateProfile serializes read-modify-write: two concurrent edits both survive", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-prof-"));
  const base: LearnerProfile = { version: 1, updatedAt: "t", interviewSessionId: null, summary: "", traits: [], teachingAdjustments: [], experiments: [], adaptedAt: null } as unknown as LearnerProfile;
  await saveProfile(dir, base);
  const slowAdd = (x: string) => updateProfile(dir, async (p) => {
    await new Promise((r) => setTimeout(r, 20));
    return { ...p!, teachingAdjustments: [...p!.teachingAdjustments, x] };
  });
  await Promise.all([slowAdd("a"), slowAdd("b")]);
  expect((await loadProfile(dir))!.teachingAdjustments.sort()).toEqual(["a", "b"]);
});

test("SessionStore.all reuses unchanged sessions but sees changes and deletions made through another instance", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-cache-"));
  const a = new SessionStore(dir), b = new SessionStore(dir);
  const file = join(dir, "sessions", "s1.json");
  const s1 = (xs: Session[]) => xs.find((s) => s.id === "s1")!;
  // Hai lần ghi cùng cỡ trong cùng một nhịp đồng hồ của hệ thống file: đặt cùng mtime, chỉ còn inode khác nhau.
  const tick = new Date("2026-12-10T08:00:00.000Z");
  await a.save(makeSession({ id: "s1", title: "Một" }));
  await utimes(file, tick, tick);
  await a.save(makeSession({ id: "s2", title: "Hai" }));
  const first = await a.all();
  expect(s1(await a.all())).toBe(s1(first));
  const before = await stat(file);
  await b.save(makeSession({ id: "s1", title: "Mốt" }));
  await utimes(file, tick, tick);
  const after = await stat(file);
  expect([after.size, after.mtimeMs, after.ino === before.ino]).toEqual([before.size, before.mtimeMs, false]);
  expect(s1(await a.all()).title).toBe("Mốt");
  await b.save(makeSession({ id: "s1", title: "Một (sửa thêm dài hơn)" }));
  expect(s1(await a.all()).title).toBe("Một (sửa thêm dài hơn)");
  await rm(join(dir, "sessions", "s2.json"));
  expect((await a.all()).map((s) => s.id)).toEqual(["s1"]);
});

test("backupDaily copies small data files once a day, never keys.json, and keeps only the newest 7 days", async () => {
  const { backupDaily } = await import("../server/store/backup");
  const dir = await mkdtemp(join(tmpdir(), "lh-bak-"));
  await writeFile(join(dir, "graph.json"), '{"version":1}');
  await writeFile(join(dir, "keys.json"), '{"gemini":"secret"}');
  for (let d = 1; d <= 9; d++) {
    const day = new Date(Date.UTC(2026, 11, d, 12));
    expect(await backupDaily(dir, 7, day)).toBe(day.toISOString().slice(0, 10));
  }
  expect(await backupDaily(dir, 7, new Date(Date.UTC(2026, 11, 9, 18)))).toBeNull();
  const days = (await readdir(join(dir, "backups"))).sort();
  expect(days).toHaveLength(7);
  expect(days[0]).toBe("2026-12-03");
  expect(await readdir(join(dir, "backups", "2026-12-09"))).toEqual(["graph.json"]);
});

test("a backup that fails halfway leaves no folder, so a later start the same day backs up again", async () => {
  const { backupDaily } = await import("../server/store/backup");
  const dir = await mkdtemp(join(tmpdir(), "lh-bak-"));
  const day = new Date(Date.UTC(2026, 11, 10, 12));
  await writeFile(join(dir, "graph.json"), '{"version":1}');
  // Một thư mục mang tên profile.json: chép nó lỗi (EISDIR) sau khi đã chép vài file trước nó.
  await mkdir(join(dir, "profile.json"));
  await expect(backupDaily(dir, 7, day)).rejects.toMatchObject({ code: "EISDIR" });
  expect(await readdir(join(dir, "backups"))).toEqual([]);
  await rm(join(dir, "profile.json"), { recursive: true });
  await writeFile(join(dir, "profile.json"), "{}");
  // Thư mục tạm sót lại từ một lần máy tắt giữa chừng hôm trước cũng được dọn.
  await mkdir(join(dir, "backups", ".tmp-2026-12-01"));
  expect(await backupDaily(dir, 7, day)).toBe("2026-12-10");
  expect(await readdir(join(dir, "backups"))).toEqual(["2026-12-10"]);
  expect((await readdir(join(dir, "backups", "2026-12-10"))).sort()).toEqual(["graph.json", "profile.json"]);
});

test("a corrupt data file is never backed up, the other files still are, and the newest good copy of the corrupt one is kept", async () => {
  const { backupDaily } = await import("../server/store/backup");
  const dir = await mkdtemp(join(tmpdir(), "lh-bak-"));
  const day = (d: number) => new Date(Date.UTC(2026, 11, d, 12));
  await writeFile(join(dir, "graph.json"), '{"version":1}');
  await writeFile(join(dir, "focus.json"), '{"version":1,"entries":[]}');
  expect(await backupDaily(dir, 7, day(1))).toBe("2026-12-01");
  // focus.json hỏng mà không ai để ý: đồ thị vẫn phải được sao lưu mỗi ngày.
  await writeFile(join(dir, "focus.json"), '{"version":1, "entries": [');
  for (let d = 2; d <= 10; d++) {
    await writeFile(join(dir, "graph.json"), `{"version":1,"day":${d}}`);
    await expect(backupDaily(dir, 7, day(d))).rejects.toThrow("focus.json");
  }
  const kept = (await readdir(join(dir, "backups"))).sort();
  // 7 ngày gần nhất, cộng ngày 01: bản focus.json tốt gần nhất.
  expect(kept).toEqual(["2026-12-01", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
  expect(await readFile(join(dir, "backups", "2026-12-10", "graph.json"), "utf8")).toBe('{"version":1,"day":10}');
  expect(await readdir(join(dir, "backups", "2026-12-10"))).toEqual(["graph.json"]);
  expect(await readFile(join(dir, "backups", "2026-12-01", "focus.json"), "utf8")).toBe('{"version":1,"entries":[]}');
  // Lần chạy sau trong ngày (đã có bản sao) cũng không xóa bản focus.json tốt đó.
  await expect(backupDaily(dir, 7, day(10))).rejects.toThrow("focus.json");
  expect(await readdir(join(dir, "backups"))).toContain("2026-12-01");
  // Người dùng dời focus.json hỏng đi để dùng lại app: bản tốt cuối cùng của nó vẫn được giữ.
  await rm(join(dir, "focus.json"));
  for (let d = 11; d <= 13; d++) expect(await backupDaily(dir, 7, day(d))).toBe(`2026-12-${d}`);
  expect(await readdir(join(dir, "backups"))).toContain("2026-12-01");
  expect(await readFile(join(dir, "backups", "2026-12-01", "focus.json"), "utf8")).toBe('{"version":1,"entries":[]}');
});

test("demo mode (LH_ENGINE=fake) gets its own data folder unless LH_DATA_DIR says otherwise", () => {
  expect(dataDir({ LH_ENGINE: "fake" })).toMatch(/[/\\]\.local[/\\]share[/\\]learnharness-demo$/);
  expect(dataDir({})).toMatch(/[/\\]\.local[/\\]share[/\\]learnharness$/);
  expect(dataDir({ LH_ENGINE: "fake", LH_DATA_DIR: "/tmp/lh-x" })).toBe("/tmp/lh-x");
  expect(dataDir({ LH_DATA_DIR: "/tmp/lh-y" })).toBe("/tmp/lh-y");
});

test("R40-35: a sessions folder that cannot be read is an error, not an empty list", async () => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { SessionStore } = await import("../server/store/sessions");
  const dir = await mkdtemp(join(tmpdir(), "lh-sess40-"));
  expect(await new SessionStore(dir).all()).toEqual([]);
  // Một file ở chỗ thư mục sessions: readdir lỗi ENOTDIR.
  await writeFile(join(dir, "sessions"), "x");
  await expect(new SessionStore(dir).all()).rejects.toThrow();
});

test.skipIf(asRoot)("R40b-35: one session file that cannot be read (not corrupt) is an error; a corrupt one is skipped", async () => {
  const { mkdtemp, writeFile, mkdir, chmod } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { SessionStore } = await import("../server/store/sessions");
  const { makeSession } = await import("./helpers");
  const dir = await mkdtemp(join(tmpdir(), "lh-sess40b-"));
  const st = new SessionStore(dir);
  await st.save(makeSession({ id: "s1" }));
  await mkdir(join(dir, "sessions"), { recursive: true });
  await writeFile(join(dir, "sessions", "hong.json"), "{ không phải json");
  expect((await st.all()).map((s) => s.id)).toEqual(["s1"]);
  await chmod(join(dir, "sessions", "s1.json"), 0o000);
  await expect(new SessionStore(dir).all()).rejects.toThrow();
  await chmod(join(dir, "sessions", "s1.json"), 0o644);
});

test("serial runs a store's operations one after another, in call order, and a failed one does not block the next", async () => {
  const queue = serial();
  const log: string[] = [];
  const op = (name: string, ms: number, fail = false) => queue(async () => {
    log.push(`${name}+`);
    await new Promise((r) => setTimeout(r, ms));
    log.push(`${name}-`);
    if (fail) throw new Error(name);
    return name;
  });
  const results = await Promise.allSettled([op("a", 20), op("b", 5, true), op("c", 1)]);
  expect(log).toEqual(["a+", "a-", "b+", "b-", "c+", "c-"]);
  expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
});
