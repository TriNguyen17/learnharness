import { expect, test } from "vitest";
import { checkSessionModel, effectiveRef } from "../shared/session-model";

test("effectiveRef applies the session effort to main roles only, and the model only when the role's engine has it", () => {
  const models = { claude: ["opus", "sonnet"], gemini: ["gemini-2.5-pro"] };
  const base = { engine: "claude", model: "opus", effort: "high" } as const;
  const s = { kind: "learn" as const, modelOverride: { model: "sonnet", effort: "low" as const } };
  expect(effectiveRef(base, "teacher", s, models)).toEqual({ engine: "claude", model: "sonnet", effort: "low" });
  expect(effectiveRef(base, "reviewer", s, models)).toEqual(base);
  expect(effectiveRef({ ...base, engine: "gemini", model: "gemini-2.5-pro" }, "teacher", s, models)).toEqual({ engine: "gemini", model: "gemini-2.5-pro", effort: "low" });
  expect(effectiveRef(base, "coach", s, models)).toEqual(base);
  expect(effectiveRef(base, "teacher", { kind: "learn", modelOverride: null }, models)).toEqual(base);
});

test("checkSessionModel refuses a model the engine does not list", () => {
  const models = { claude: ["opus"], gemini: [] };
  expect(checkSessionModel({ model: "opus", effort: "max" }, "claude", models)).toBeNull();
  expect(checkSessionModel({ model: null, effort: "low" }, "gemini", models)).toBeNull();
  expect(checkSessionModel({ model: "gpt-5", effort: "low" }, "claude", models)).toMatch(/gpt-5/);
  expect(checkSessionModel(null, "gemini", models)).toBeNull();
});

test("effectiveRef keeps the configured model for effort-only overrides and limits practice and profile roles", () => {
  const models = { claude: ["opus", "sonnet"], gemini: [] };
  const base = { engine: "claude", model: "opus", effort: "high" } as const;
  const modelOverride = { model: null, effort: "low" as const };
  for (const role of ["prober", "planner", "teacher"] as const) {
    expect(effectiveRef(base, role, { kind: "learn", modelOverride }, models)).toEqual({ ...base, effort: "low" });
  }
  expect(effectiveRef(base, "coach", { kind: "practice", modelOverride }, models)).toEqual({ ...base, effort: "low" });
  expect(effectiveRef(base, "teacher", { kind: "practice", modelOverride }, models)).toEqual(base);
  expect(effectiveRef(base, "profiler", { kind: "profile", modelOverride }, models)).toEqual(base);
});

test("an override with no effort keeps each role's own effort; one with no model keeps each role's own model", () => {
  const models = { claude: ["opus", "sonnet"], gemini: [] };
  const base = { engine: "claude", model: "opus", effort: "high" } as const;
  expect(effectiveRef(base, "teacher", { kind: "learn", modelOverride: { model: "sonnet", effort: null } }, models)).toEqual({ engine: "claude", model: "sonnet", effort: "high" });
  expect(effectiveRef(base, "teacher", { kind: "learn", modelOverride: { model: null, effort: "low" } }, models)).toEqual({ engine: "claude", model: "opus", effort: "low" });
});

test("the model pill shows what the server will use: a session model from another engine does not show for a role that uses Gemini", async () => {
  const { overrideRef } = await import("../shared/session-model");
  const models = { claude: ["opus", "sonnet"], gemini: ["gemini-2.5-pro"] };
  const gemini = { engine: "gemini", model: "gemini-2.5-pro", effort: "high" } as const;
  // Buổi chọn sonnet khi vai đang dùng Claude; Cài đặt đổi vai sang Gemini: server dùng gemini-2.5-pro, pill cũng vậy.
  expect(overrideRef(gemini, { model: "sonnet", effort: "low" }, models)).toEqual({ engine: "gemini", model: "gemini-2.5-pro", effort: "low" });
  expect(overrideRef({ engine: "claude", model: "opus", effort: "high" }, { model: "sonnet", effort: null }, models)).toEqual({ engine: "claude", model: "sonnet", effort: "high" });
  expect(overrideRef(gemini, null, models)).toEqual(gemini);
});

test("with no model set, the pill names the model the engine really runs by default (sonnet for Claude), not the first in the list", async () => {
  const { shownModel } = await import("../shared/session-model");
  const models = { claude: ["opus", "sonnet", "haiku"], gemini: ["gemini-2.5-pro", "gemini-2.5-flash"] };
  expect(shownModel({ engine: "claude", model: null, effort: null }, null, models)).toBe("sonnet");
  expect(shownModel({ engine: "gemini", model: null, effort: null }, null, models)).toBe("gemini-2.5-flash");
  expect(shownModel({ engine: "claude", model: null, effort: null }, { model: "opus", effort: null }, models)).toBe("opus");
});
