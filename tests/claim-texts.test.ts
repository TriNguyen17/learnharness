import { expect, test } from "vitest";
import { targetLabel } from "../web/src/claimTexts";

test("an exercise's claims are called deleted only when the loaded graph lacks them, not while loading or offline", () => {
  expect(targetLabel({ status: "loading" }, "c1")).toBe("đang tải…");
  expect(targetLabel({ status: "error" }, "c1")).toBe("không tải được mệnh đề");
  const ready = { status: "ready" as const, texts: new Map([["c1", "Đạo hàm là độ dốc"]]) };
  expect(targetLabel(ready, "c1")).toBe("Đạo hàm là độ dốc");
  expect(targetLabel(ready, "c2")).toBe("mệnh đề đã xóa");
});
