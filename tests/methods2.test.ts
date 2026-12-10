import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { buildSystemPrompt } from "../server/agents/prompts";
import { METHODS } from "../server/methods/catalog";
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from "../server/store/settings";
import { FIRST_METHOD_IDS, METHOD_IDS } from "../shared/schemas";

test("every method card is complete, and the new ones sit in the practice / extract / profile / focus phases", () => {
  for (const id of METHOD_IDS) {
    const m = METHODS[id];
    expect(m.id).toBe(id);
    for (const f of [m.name, m.author, m.source, m.idea, m.learnerDoes]) expect(f.trim()).not.toBe("");
    expect(m.aiMoves.length).toBeGreaterThan(0);
    expect(m.phases.length).toBeGreaterThan(0);
  }
  expect(METHODS.polya.phases).toEqual(["practice"]);
  expect(METHODS.zettelkasten.phases).toEqual(["extract"]);
  expect(METHODS.experiment.phases).toEqual(["profile"]);
});

test("coach gets the practice cards (Pólya, interleaving…) and extractor gets Zettelkasten, without the teaching rules for non-teaching roles", async () => {
  const coach = await buildSystemPrompt("coach", [...METHOD_IDS]);
  expect(coach).toContain("4 bước giải toán");
  expect(coach).toContain("Xen kẽ");
  expect(coach).not.toContain("Zettelkasten");
  const ex = await buildSystemPrompt("extractor", [...METHOD_IDS]);
  expect(ex).toContain("Zettelkasten");
  expect(ex).not.toContain("# Luật luôn bật");
});

test("an old settings file gets the new methods switched on once, without re-enabling ones the learner turned off", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-set-"));
  const old = { ...DEFAULT_SETTINGS, enabledMethods: FIRST_METHOD_IDS.filter((m) => m !== "feynman") } as Record<string, unknown>;
  delete old.knownMethods;
  delete old.reviewLectures;
  await writeFile(join(dir, "settings.json"), JSON.stringify(old));
  const s = await loadSettings(dir);
  expect(s.enabledMethods).not.toContain("feynman");
  expect(s.enabledMethods).toContain("polya");
  await saveSettings(dir, { ...s, enabledMethods: s.enabledMethods.filter((m) => m !== "polya") });
  expect((await loadSettings(dir)).enabledMethods).not.toContain("polya");
});

test("system prompts only ask for fields the role's schema has: learnerModel for prober/planner/teacher, graded choices for prober/teacher", async () => {
  for (const role of ["profiler", "coach", "curriculum"] as const) {
    const p = await buildSystemPrompt(role, []);
    expect(p).not.toContain("Mỗi lượt cập nhật `learnerModel`");
    expect(p).not.toContain("# Câu trắc nghiệm có đáp án đúng");
    expect(p).toContain("# Luật luôn bật");
  }
  const prober = await buildSystemPrompt("prober", []);
  expect(prober).toContain("Mỗi lượt cập nhật `learnerModel`");
  expect(prober).toContain("App sẽ xáo thứ tự các phương án");
  const planner = await buildSystemPrompt("planner", []);
  expect(planner).toContain("Mỗi lượt cập nhật `learnerModel`");
  expect(planner).not.toContain("# Câu trắc nghiệm có đáp án đúng");
});
