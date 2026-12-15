# Codex review vòng 2 của R40 (master 17b4e7c): đã sửa

Nhánh `fix/codex-r40-round2`, tách từ `master` (đã có PR #5→#12). Mỗi mục một commit có mã `R40b-xx` hay `NEW-xx`, kèm test hồi
quy đã kiểm là fail trên code cũ (trừ mục ghi "không có test tự động"). Sau cùng: 724 test, `tsc`, `vite build` sạch; app demo
mở các trang chính không có lỗi console, lưu đường dẫn vault mới trong Cài đặt thì thư mục được tạo.

Lựa chọn của người dùng: NEW-05 (ghi chú cá nhân dùng chung mọi vault) là đúng ý, không sửa. R40-02: thư mục vault tạo lúc lưu
Cài đặt, đồng bộ nền không bao giờ tạo.

## Như đã làm

| Mã | Cách sửa |
|---|---|
| NEW-01, R40-05 | `unstick()` giữ khóa buổi suốt đọc–xét–lưu (`lockWhenFree`), chờ khi buổi bận |
| NEW-02 | `afterSave`: phản hồi lưu của prompt không còn mở chỉ tải lại danh sách |
| NEW-03, NEW-09 | ImportNotes: một mã phiên cho mở/tìm/đóng; lựa chọn gắn vault (`pickedAfter`), tìm ra vault khác thì bỏ lựa chọn |
| NEW-04, R40-11 | `CardStore.create(…, guard)`: kiểm mệnh đề trong chính lượt ghi thẻ, bỏ xóa bù |
| R40-01 | id có note chính đọc lỗi thì không theo bản nào khác |
| R40-03 | ghi nợ ids xuống đĩa trước khi đọc đồ thị; hàng xóm thêm khi đọc được |
| R40-26 | `keepAside`: hard link vào tên "(xung đột N)" còn trống; lỗi khác ổ-không-hỗ-trợ thì không thay note |
| R40-30 | bản nháp hồ sơ giữ `base` riêng (`draftAfter`) |
| NEW-06 | `exportProfile` không ném; chưa đọc được buổi học thì `profileLater()` ghi nợ |
| R40-02 | PUT settings tạo thư mục vault khi đường dẫn đổi; `loadFor` lần đầu cũng đòi vault có sẵn |
| R40-35 | `sessions.all` ném lỗi I/O từng file (`StoreError.io`), chỉ bỏ qua file hỏng nội dung |
| R40-06 | `regradeRecent`: không thấy op thì chỉ đoán trong true/false cũ |
| R40-33, 34 | `sameItem` khi gắn buổi; lập lại lộ trình chỉ lấy liên kết từ bản đang lưu |
| R40-38 | đầu kia của cạnh có đầu đổi tên luôn vào nợ, kể cả khi cũng đổi tên |
| R40-36 | `hardSplit` không cắt giữa cặp surrogate |
| R40-27 | `migrateImportHistory`: khóa cũ chuyển một lần sang vault đang dùng |
| R40-37 | khớp đúng tên lên đầu; `offset` và nút "Xem thêm" |
| NEW-07 | chuẩn hóa Target (`posix.normalize`), slide không tra được vẫn đọc ở cuối |
| R40-23, NEW-08 | `resolveDeletes` trả `done`; lô dừng báo đúng số đã xử lý, giữ thông báo, cập nhật trang sau mỗi lô |
| R40-31 | `practice_end` mang `exerciseId`; API đòi `exerciseId` cho mọi thao tác luyện (409 khi thiếu) |
| R40-32 | API chấm thẻ đòi `front`/`back` (409 khi thiếu) |
| R40-21 | `ownsFrom`: chỉ tắt server báo `desktop: true` |
| R40-08 | owner của bản nháp buổi mới mang mã bản nháp và môn (không có test tự động) |
| R40-24 | Practice đếm số ảnh đang chép; Voice giữ chữ khi mất kết nối (không có test tự động) |
| NEW-10 | `calendarDays` tăng theo ngày lịch |

## Còn để ngỏ

- NEW-05: theo lựa chọn, ghi chú cá nhân đi theo mệnh đề sang mọi vault.
- R40-03: đọc đồ thị lỗi thì lượt đó chỉ nợ đúng các id, chưa kèm hàng xóm (thêm ở lần xuất kế tiếp của chúng).
- R40-26: ổ không có hard link chỉ còn bước đọc lại ngay trước khi thay.
- R40-33: buổi mở trong lúc lộ trình đổi hẳn mục vẫn mang `roadmapItemId` cũ, nhưng roadmapFor không dùng vì mục không trỏ về nó.
