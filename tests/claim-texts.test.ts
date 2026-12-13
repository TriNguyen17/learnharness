import { expect, test } from "vitest";
import { targetLabel } from "../web/src/claimTexts";

test("an exercise's claims are called deleted only when the loaded graph lacks them, not while loading or offline", () => {
  expect(targetLabel({ status: "loading" }, "c1")).toBe("đang tải…");
  expect(targetLabel({ status: "error" }, "c1")).toBe("không tải được mệnh đề");
  const ready = { status: "ready" as const, texts: new Map([["c1", "Đạo hàm là độ dốc"]]), looked: new Set(["c1", "c2"]) };
  expect(targetLabel(ready, "c1")).toBe("Đạo hàm là độ dốc");
  expect(targetLabel(ready, "c2")).toBe("mệnh đề đã xóa");
  // Bài mới nhắc mệnh đề c3 mà lần tải trước chưa tra: đang tải, không phải đã xóa.
  expect(targetLabel(ready, "c3")).toBe("đang tải…");
  // Lần tải lại để tra c3 bị lỗi: nói là không tải được, không "đang tải" mãi; c1 vẫn hiện chữ đã có.
  expect(targetLabel({ ...ready, failed: true }, "c3")).toBe("không tải được mệnh đề");
  expect(targetLabel({ ...ready, failed: true }, "c1")).toBe("Đạo hàm là độ dốc");
});

test("a new lookup starts from 'đang tải…': an earlier failure, even of the very first load, does not label the new claims", async () => {
  const { lookupStart } = await import("../web/src/claimTexts");
  expect(targetLabel(lookupStart({ status: "error" }), "c3")).toBe("đang tải…");
  const ready = { status: "ready" as const, texts: new Map([["c1", "Đạo hàm là độ dốc"]]), looked: new Set(["c1"]), failed: true };
  expect(targetLabel(lookupStart(ready), "c3")).toBe("đang tải…");
  expect(targetLabel(lookupStart(ready), "c1")).toBe("Đạo hàm là độ dốc");
});
