import { expect, test } from "vitest";
import { afterSend } from "../web/src/components/session/SteerBar";

test("after a message is sent only the sent text leaves the box; words dictated while it was sending stay", () => {
  expect(afterSend("Giải thích lại", "Giải thích lại")).toBe("");
  // Micro thêm chữ trong lúc đang gửi (ô chỉ đọc với bàn phím, nhưng micro vẫn nối chữ vào).
  expect(afterSend("Giải thích lại ví dụ thứ hai", "Giải thích lại")).toBe("ví dụ thứ hai");
  // Ô đã đổi hẳn (không còn bắt đầu bằng tin đã gửi): giữ nguyên.
  expect(afterSend("Câu khác", "Giải thích lại")).toBe("Câu khác");
  // Tin gửi đi có xuống dòng ở cuối; micro nối chữ sau khi bỏ khoảng trắng cuối: vẫn nhận ra phần đã gửi.
  expect(afterSend("Tin A B", "Tin A\n")).toBe("B");
});
