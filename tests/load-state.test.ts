import { expect, test } from "vitest";
import { loadState } from "../web/src/lib/loadState";

test("a failed first load is an error with a retry, not an endless spinner nor an empty list", () => {
  expect(loadState(null, null)).toBe("loading");
  expect(loadState(null, "Không kết nối được máy chủ")).toBe("error");
  expect(loadState([], null)).toBe("ready");
  expect(loadState([], "lỗi lần tải lại")).toBe("ready");
});
