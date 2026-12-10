import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { z } from "zod";
import { dataDir, readJson, StoreError, writeJsonAtomic } from "../server/store/files";
import { loadMaterialTexts, saveMaterialText } from "../server/store/materials";
import { loadProfile, saveProfile } from "../server/store/profile";
import { SessionStore } from "../server/store/sessions";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "../server/store/settings";
import type { LearnerProfile, MaterialMeta } from "../shared/schemas";
import { makeSession } from "./helpers";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lh-store-"));
  process.env.LH_DATA_DIR = dir;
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
