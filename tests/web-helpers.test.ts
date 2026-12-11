import { expect, test } from "vitest";
import { sessionStatusLine } from "../web/src/labels";

test("sessionStatusLine says what the session is waiting for", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const at = "2026-12-09T12:00:00Z";
  expect(sessionStatusLine({ status: "waiting", phase: "probe", updatedAt: at }, now)).toBe("Chờ bạn trả lời · 2 ngày trước");
  expect(sessionStatusLine({ status: "running", phase: "teach", updatedAt: at }, now)).toBe("AI đang làm…");
  expect(sessionStatusLine({ status: "error", phase: "teach", updatedAt: at }, now)).toBe("Lượt AI bị lỗi");
  expect(sessionStatusLine({ status: "idle", phase: "done", updatedAt: at }, now)).toBe("Xong · 2 ngày trước");
  expect(sessionStatusLine({ status: "idle", phase: "teach", updatedAt: at }, now)).toBe("Đang dạy · 2 ngày trước");
});
