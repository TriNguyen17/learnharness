import { expect, test, vi } from "vitest";
import type { Session } from "../shared/schemas";
import { api, ApiError } from "../web/src/api";
import { loadFailure, useSession } from "../web/src/useSession";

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

const setState = vi.fn();
vi.mock("react", () => ({
  useState: (initial: unknown) => [initial, setState],
  useEffect: (effect: () => void) => effect(),
}));

test("only the latest GET since SSE opened counts, and a late success cannot reopen a stopped session", async () => {
  class Source extends EventTarget {
    static CLOSED = 2;
    readyState = 0;
    close = vi.fn();
    onopen!: () => void;
    onerror!: () => void;
    constructor() { super(); source = this; }
  }
  let source!: Source;
  vi.stubGlobal("EventSource", Source);
  const get = vi.spyOn(api, "session");
  const broken = new ApiError("hỏng", 500);
  const session = { updatedAt: "2026-01-01" } as Session;
  try {
    useSession("s");
    source.dispatchEvent(new MessageEvent("session", { data: JSON.stringify(session) }));
    let finish!: (s: Session) => void;
    const slow = new Promise<Session>((resolve) => { finish = resolve; });
    get.mockRejectedValueOnce(broken).mockRejectedValueOnce(broken).mockReturnValueOnce(slow).mockRejectedValue(broken);
    source.onerror();
    source.onopen();
    await Promise.resolve();

    source.onerror();
    source.onerror();
    for (let i = 0; i < 4; i++) {
      source.onerror();
      await Promise.resolve();
    }
    expect(source.close).not.toHaveBeenCalled();
    source.onerror();
    await Promise.resolve();
    expect(source.close).toHaveBeenCalledOnce();
    expect(setState).toHaveBeenCalledWith("Không mở được buổi học này. hỏng");

    setState.mockClear();
    finish(session);
    await slow;
    expect(setState).not.toHaveBeenCalled();
  } finally {
    get.mockRestore();
    vi.unstubAllGlobals();
  }
});
