import { expect, test } from "vitest";
import { sessionStatusLine } from "../web/src/labels";
import { promptAction } from "../web/src/promptBar";

test("sessionStatusLine says what the session is waiting for", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const at = "2026-12-09T12:00:00Z";
  expect(sessionStatusLine({ status: "waiting", phase: "probe", updatedAt: at }, now)).toBe("Chờ bạn trả lời · 2 ngày trước");
  expect(sessionStatusLine({ status: "running", phase: "teach", updatedAt: at }, now)).toBe("AI đang làm…");
  expect(sessionStatusLine({ status: "error", phase: "teach", updatedAt: at }, now)).toBe("Lượt AI bị lỗi");
  expect(sessionStatusLine({ status: "idle", phase: "done", updatedAt: at }, now)).toBe("Xong · 2 ngày trước");
  expect(sessionStatusLine({ status: "idle", phase: "teach", updatedAt: at }, now)).toBe("Đang dạy · 2 ngày trước");
});

test("promptAction turns the bar text into the right request", () => {
  expect(promptAction("learn", "  Hiểu attention ", [])).toEqual({ kind: "learn", goal: "Hiểu attention" });
  expect(promptAction("learn", "  ", [])).toEqual({ kind: "empty" });
  expect(promptAction("practice", "thiên về toán", ["c1", "c2"])).toEqual({ kind: "practice_picked", claimIds: ["c1", "c2"], focus: "thiên về toán" });
  expect(promptAction("practice", "", ["c1"])).toEqual({ kind: "practice_picked", claimIds: ["c1"], focus: null });
  expect(promptAction("practice", "Tính tích phân 1/z", [])).toEqual({ kind: "practice_own", ownProblem: "Tính tích phân 1/z" });
  expect(promptAction("practice", "", [])).toEqual({ kind: "practice_weak" });
  const many = promptAction("practice", "x", Array.from({ length: 12 }, (_, i) => `c${i}`));
  expect(many.kind).toBe("practice_picked");
  expect(many.kind === "practice_picked" && many.claimIds.length).toBe(10);
});
