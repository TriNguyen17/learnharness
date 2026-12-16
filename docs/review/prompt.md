# Prompt review toàn bộ LearnHarness

Dán khối dưới vào một phiên Claude Code mới, mở tại thư mục repo. Phiên đó tự đọc `CLAUDE.md`. Muốn tốn ít lượt hơn thì thay
"toàn bộ repo" bằng một khoảng commit, ví dụ `git diff <commit>..master`.

---

Review toàn bộ repo LearnHarness (bối cảnh trong `CLAUDE.md`, người dùng trong `README.md`). Chỉ đọc và báo cáo, không sửa code,
không commit, không push.

**Tìm theo thứ tự ưu tiên:**

1. **Mất hay hỏng dữ liệu người học:** ghi đè, tranh chấp khi hai lượt cùng sửa một file (`server/store/*`, `orchestrator.ts`,
   đồng bộ Obsidian `server/obsidian*.ts`), lỗi ghi giữa chừng, migrate dữ liệu cũ, xóa nhầm note người học viết.
2. **Bảo mật:** chặn CSRF trong `server/app.ts`, đọc file nén (`archive.ts`: zip bomb, đường dẫn `../`), SSRF khi kiểm link
   (`isPrivateAddress`), lọc SVG (`sanitize-svg.ts`), iframe minh họa trong `Transcript.tsx`, prompt injection từ tài liệu tải
   lên lọt thành chỉ dẫn, `keys.json`.
3. **Sai logic học:** chấm điểm, lịch ôn (FSRS, `shared/review.ts`), mức hiểu và bằng chứng trên đồ thị (`shared/graph.ts`,
   `server/graph.ts`), reviewer bỏ lọt hay sửa sai.
4. **Treo hay rò rỉ:** lượt AI không kết thúc, SSE không gỡ listener, tiến trình con Whisper/Claude không tắt, khóa không nhả.
5. **Giao diện:** state cũ đè state mới, mất chữ đang gõ, lỗi khi cửa sổ hẹp (760px), khả năng truy cập.

**Cách làm:**

- Với mỗi phát hiện, đọc code xung quanh và tìm caller để chắc nó xảy ra thật. Nếu được, viết test vitest tạm trong `tests/`
  để chứng minh rồi xóa đi; ghi rõ phát hiện nào đã chứng minh bằng test, phát hiện nào chỉ suy ra từ code.
- Bỏ qua mục "Đã quyết có chủ ý" trong `CLAUDE.md`, chuyện style, và gợi ý refactor không sửa lỗi nào.
- Chạy `npm run typecheck && npm test` một lần ở đầu để biết nền đang xanh.
- Không gọi model thật (`npm run eval`, `npm run smoke`): tốn lượt dùng.

**Báo cáo** ghi vào `review-report-<ngày>.md` ở gốc repo, ngày theo dạng YYYY-MM-DD (ví dụ `review-report-2026-12-16.md`), để lần review sau không ghi đè báo cáo cũ. Hôm đó đã có file thì thêm `-2`, `-3`. File này không commit. Mỗi phát hiện một mục:

- Mức: nghiêm trọng / trung bình / nhỏ
- Chỗ: `file:dòng`
- Lỗi là gì, một câu
- Tình huống cụ thể gây lỗi (dữ liệu vào, thứ tự thao tác) và hậu quả
- Đã chứng minh bằng test hay chỉ suy ra
- Hướng sửa gợi ý, một hai câu

Xếp nghiêm trọng lên đầu. Cuối báo cáo liệt kê những vùng đã đọc mà không thấy gì, và những vùng chưa đọc kịp.
