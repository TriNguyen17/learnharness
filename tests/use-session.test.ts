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
