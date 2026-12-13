import { expect, test } from "vitest";
import { ApiError } from "../web/src/api";
import { loadFailure } from "../web/src/useSession";

test("opening a session stops waiting when the server answers with an error, and keeps waiting while it cannot be reached", () => {
  expect(loadFailure(new ApiError("Không có", 404))).toBe("Không tìm thấy buổi học này. Có thể nó đã bị xóa.");
  // File buổi học hỏng: server trả 500 ở cả API lẫn SSE. Trước đây giao diện chỉ xử lý 404 nên quay "Đang mở" mãi.
  expect(loadFailure(new ApiError("Lỗi máy chủ: Không đọc được file dữ liệu /d/sessions/x.json: Unexpected end of JSON input", 500)))
    .toBe("Không mở được buổi học này. Lỗi máy chủ: Không đọc được file dữ liệu /d/sessions/x.json: Unexpected end of JSON input");
  // Mất mạng hoặc server đang khởi động lại: EventSource tự nối lại, chưa báo lỗi.
  expect(loadFailure(new TypeError("Failed to fetch"))).toBeNull();
});

test("a session already on screen stops at once when it is gone, but only after repeated server errors (a broken file), not on one blip", async () => {
  const { stopReason } = await import("../web/src/useSession");
  const broken = new ApiError("Lỗi máy chủ: hỏng", 500);
  expect(stopReason(broken, false, 1)).toContain("Không mở được buổi học này.");
  expect(stopReason(new ApiError("Không có", 404), true, 1)).toBe("Không tìm thấy buổi học này. Có thể nó đã bị xóa.");
  for (const n of [1, 2, 3, 4]) expect(stopReason(broken, true, n)).toBeNull();
  expect(stopReason(broken, true, 5)).toContain("Không mở được buổi học này.");
  // Mất mạng, server đang khởi động lại: không bao giờ dừng.
  expect(stopReason(new TypeError("Failed to fetch"), true, 50)).toBeNull();
});
