/**
 * Đặt con trỏ vào ô "Bạn muốn học gì?". Màn đồ thị tải lười nên ngay sau khi chuyển trang ô có thể chưa có: thử lại mỗi
 * 50 ms, tối đa `tries` lần (mặc định 60, khoảng 3 giây), rồi thôi.
 */
export function focusGoal(
  doc: Pick<Document, "getElementById"> = document,
  later: (f: () => void) => void = (f) => setTimeout(f, 50),
  tries = 60,
): void {
  const el = doc.getElementById("goal");
  if (el) return void el.focus();
  if (tries > 0) later(() => focusGoal(doc, later, tries - 1));
}
