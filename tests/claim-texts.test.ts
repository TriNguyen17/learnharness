import { expect, test } from "vitest";
import { lookupStart, targetLabel } from "../web/src/claimTexts";

test("an exercise's claims are called deleted only when the loaded graph lacks them, not while loading or offline", () => {
  expect(targetLabel({ status: "loading" }, "c1")).toBe("đang tải…");
  expect(targetLabel({ status: "error", failedKey: "c1" }, "c1")).toBe("không tải được mệnh đề");
  const ready = { status: "ready" as const, texts: new Map([["c1", "Đạo hàm là độ dốc"]]), looked: new Set(["c1", "c2"]) };
  expect(targetLabel(ready, "c1")).toBe("Đạo hàm là độ dốc");
  expect(targetLabel(ready, "c2")).toBe("mệnh đề đã xóa");
  // Bài mới nhắc mệnh đề c3 mà lần tải trước chưa tra: đang tải, không phải đã xóa.
  expect(targetLabel(ready, "c3")).toBe("đang tải…");
  // Lần tải lại để tra c3 bị lỗi: nói là không tải được, không "đang tải" mãi; c1 vẫn hiện chữ đã có.
  expect(targetLabel({ ...ready, failedKey: "c1,c2,c3" }, "c3")).toBe("không tải được mệnh đề");
  expect(targetLabel({ ...ready, failedKey: "c1,c2,c3" }, "c1")).toBe("Đạo hàm là độ dốc");
});

test("the first render with new ids ignores failures for the previous set but keeps known labels", () => {
  const error = { status: "error" as const, failedKey: "c1" };
  expect(targetLabel(lookupStart(error, "c1"), "c1")).toBe("không tải được mệnh đề");
  expect(targetLabel(lookupStart(error, "c1,c2"), "c2")).toBe("đang tải…");

  const ready = { status: "ready" as const, texts: new Map([["c1", "Đạo hàm là độ dốc"]]), looked: new Set(["c1"]), failedKey: "c1,c2" };
  expect(targetLabel(lookupStart(ready, "c1,c2"), "c2")).toBe("không tải được mệnh đề");
  const next = lookupStart(ready, "c1,c2,c3");
  expect(targetLabel(next, "c3")).toBe("đang tải…");
  expect(targetLabel(next, "c1")).toBe("Đạo hàm là độ dốc");
});
