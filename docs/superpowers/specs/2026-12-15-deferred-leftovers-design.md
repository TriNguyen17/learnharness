# Các việc để sau còn lại (P8–P10, vault dời chỗ, prompt sửa cũ)

Nhánh `fix/deferred-leftovers` từ master (sau PR #14). Mỗi mục một commit, kèm test hồi quy đã xác nhận fail trên code cũ
(trừ mục ghi khác). Sau cùng: `tsc`, `vite build` sạch, toàn bộ test qua.

## Như đã làm

| Mục | Cách sửa | Test |
|---|---|---|
| P8 (Codex tail2) | Đồ thị nhớ `reviewReps`: theo từng thẻ, số lần ôn lớn nhất đã ghi. Mã ôn thẻ `review:<thẻ>:<số lần ôn>` tăng dần (số lần ôn không bao giờ đặt lại), nên lần ghi lại sau khi mã rời 500 mã gần nhất vẫn bị chặn | practice |
| P9 (Codex tail2) | Bước có câu kiểm tra mới chấm mà chưa có mệnh đề nào của buổi (mốc bản cũ nằm giữa bước) được và phải rút mệnh đề; prompt lấy tóm tắt bài giảng trước mốc; mệnh đề trỏ về bài giảng đó | graph |
| P10 (Codex tail2) | Demo đọc số bằng `saysNumber`: "6,0", "6.0" là 6; "-6", "18" không phải 6 hay 8; câu trả lời có dòng trống được đọc hết | engine-core |
| Vault dời chỗ (R40-27 shortcut) | Lịch sử nhập theo mã vault trong `.lh-vault-id` (phần đồng bộ ghi); vault chưa có mã thì theo đường dẫn. Lịch sử theo đường dẫn được chuyển sang mã khi mã xuất hiện | notes |
| Prompt sửa cũ (rủi ro đã biết) | Lưu bản sửa thì ghi kèm mã băm bản gốc (`prompts/<tên>.base`); bản gốc đổi sau đó, hay bản sửa từ trước khi có mã, thì Cài đặt ghi "gốc đã đổi", hiện khung báo và bản gốc mới | api (không fail trên code cũ được: trường mới) |
| "Để sau" ở thanh bên | Mục "Câu hỏi đang mở" cũng ghi bước hẹn trả lời; `returnStep` dùng chung cho thanh bên, dòng dưới ô nhập và note buổi học | obsidian; kiểm trên app demo |

- "Xem thêm" của danh sách note vault (R40-37) đã có từ vòng R40 round 2; chỉ là ghi chú "để ngỏ" chưa cập nhật.
- Đã kiểm trên app demo: Cài đặt → Prompt hệ thống với bản sửa cũ; dòng "Để sau (→ bước)" với buổi dựng sẵn.
- Đã thử với gia sư thật (Claude opus, cài đặt của người dùng, thư mục dữ liệu tạm, không vault): người học hỏi quy tắc nhân
  ở câu đầu; gia sư để sau và ghi `returnNodeId: "hang-so-tong"` ("Hằng số, hệ số và tổng"); dòng dưới ô nhập hiện
  "(→ Hằng số, hệ số và tổng)".

## Còn để ngỏ

- Hai bản sao của cùng một thư mục vault (chép cả `.lh-vault-id`) dùng chung lịch sử nhập.
