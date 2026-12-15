# Làm nốt các lỗi đã hoãn (2026-12-13)

## Vì sao

Mọi nhóm việc trong báo cáo gốc của Codex đã làm xong. Còn lại các lỗi đã hoãn qua các vòng soát (vòng 4, 6, 8, 9 và vòng
soát giao diện). Rà lại thì phần lớn đã được sửa ở các vòng sau; lô này chỉ làm phần đuôi còn sót.

## Làm gì

| Mã | Còn sót | Cách sửa |
|---|---|---|
| R4-28 | Lần tải chữ mệnh đề đầu tiên lỗi thì lần tra sau vẫn báo "không tải được". | Lần tra mới luôn bắt đầu từ "đang tải…" (`lookupStart`). |
| R4-25 | Buổi đang xem mà server trả lỗi 500 mãi (file buổi hỏng) thì trang vẫn như đang chạy. | Đếm lỗi server liên tiếp (mất mạng không đếm); 5 lần thì dừng, báo lỗi và nút tải lại. Lấy được buổi thì đếm lại từ 0. |
| R4-16 | Xóa môn đúng lúc đang ghi mệnh đề của buổi học vào đồ thị thì mệnh đề mang môn đã xóa. | Kiểm lại môn sau khi ghi, như `importNotes` đã làm; gom thành một hàm (`dropIfDeleted`). |
| R4-14 | Kết quả ôn thẻ chưa vào được đồ thị chỉ được ghi nốt khi khởi động lại hay chấm lại đúng thẻ đó; một thẻ lỗi chặn cả vòng ghi nốt; xóa thẻ làm mất kết quả chưa ghi. | Mở danh sách thẻ đến hạn là ghi nốt, từng thẻ độc lập. Xóa thẻ thì ghi nốt trước; đồ thị đang lỗi thì chưa xóa. |
| R8-03 | Lưu lại đúng vault ấy với cách viết khác (dấu / cuối, hoa thường trên ổ Windows, symlink) bị coi là đổi vault, quên hết note đang theo dõi. | Cùng đường dẫn sau `resolve`, hoặc cùng `dev`/`ino`, là cùng vault (Codex làm). |
| R9 | File `.md` không đọc được trong "Buổi học" làm buổi mới chờ ghi note mà không báo gì. | Trạng thái đồng bộ có `waitingSessions`; Cài đặt hiện "N buổi học chưa ghi được note" (Codex làm). |
| UI | Thanh bên phủ lên trang ở cửa sổ hẹp mà Tab vẫn đi vào trang phía sau. | App giữ trạng thái mở thanh bên và đặt `inert` cho `<main>`. Bảng bên không có nền mờ, vẫn không chặn. |
| C5 (a) | Bước có câu kiểm tra đã chấm mà extractor không trả mệnh đề nào cho bước đó thì kết quả (kể cả chỗ hiểu sai) không vào mệnh đề nào. | `extractor.check` đòi ít nhất một mệnh đề cho mỗi bước như vậy, trừ khi mệnh đề của bước đó đã ghi từ trước trong buổi (nhận kết quả qua `nodeEvidence`). |
| C5 (b) | AI chấm lại bài luyện theo kết quả khác thì sửa mục lịch sử gần nhất cùng nguồn, có thể là bài khác cùng mệnh đề. | Mục lịch sử lưu mã thao tác `op`; chấm lại sửa đúng mục đó. Mục cũ chưa có mã thì đoán như trước. `recent` vẫn đoán (ghi chú `shortcut:`). |
| C5.5/7 | Reviewer chỉ thấy mục tiêu và bối cảnh, không thấy tài liệu người học tải lên: có thể "sửa" quy ước của giáo trình, hay bỏ sót chỗ nói ngược nó. | Mọi lần soát nhận các đoạn trích chọn theo cùng truy vấn người viết đã dùng; `reviewer.md` dặn giữ quy ước của tài liệu. |
| C5.3 | Lịch sử bằng chứng không hiện ở đâu: nhãn "nhớ lâu 7/10" không giải thích được. | Khung chi tiết mệnh đề có "Các lần kiểm tra" (mới nhất trước, 8 lần, bấm xem hết). |
| Demo | Adapter demo luôn nói "tự tin hơn mức đúng"; câu vận dụng luôn đúng; coach không ghi chỗ sai, và sau một lần xin gợi ý thì không chấm nữa. | Đọc số liệu trong prompt; chấm theo câu trả lời; ghi chỗ kẹt; nhận yêu cầu gợi ý theo câu lệnh, không theo tiêu đề cũ. |

## Không làm

- Dòng "Để sau" ghi bước sẽ quay lại: cần gia sư ghi bước khi hẹn câu hỏi, là một tính năng nhỏ, không phải lỗi.
- Ngày bắt đầu thử nghiệm trong prompt adapter theo giờ UTC: server chạy giờ UTC.

## Như đã làm

- Codex soát lô này (`codex-review/report-tail.md`, 12 lỗi), Claude kiểm từng lỗi rồi sửa hết:
  - Thẻ: xóa thẻ kiểm lại kết quả chờ ngay trong lượt ghi thẻ (lần chấm ở tab khác không mất); kết quả chờ lưu lúc chấm và ghi
    nốt theo lúc đó; lượt ghi nốt dừng khi một thẻ không bỏ được kết quả đồ thị đã nhận (kẻo mã thao tác bị đẩy khỏi 500 mã gần
    nhất rồi cộng hai lần).
  - Môn bị xóa: lần dọn xét mọi môn mệnh đề còn trỏ tới (đọc đồ thị trước danh sách môn), nên lần thử lại vẫn dọn được; thử lại
    phần đã ghi thì xuất lại note các mệnh đề của buổi. Thay `dropIfDeleted`.
  - Vault: state lưu định danh thư mục note (`vaultId`, theo đúng đường dẫn đọc ghi); đường dẫn mới chỉ là vault cũ khi thư mục
    note ở đó có đúng định danh ấy. Chưa kiểm được (lỗi I/O, vòng symlink) thì lượt đó lỗi, không lưu gì. `waitingSessions` đếm
    cả buổi đọc lỗi, chỉ bỏ buổi đã xóa.
  - Web (Codex làm, Claude soát): GET buổi học đánh số lượt; trạng thái đồng bộ cũ không đè kết quả thao tác; "Buổi học mới"
    đóng thanh bên đồng bộ rồi mới focus; lỗi tải chữ mệnh đề gắn với tập id đã tra.

- Mỗi lỗi một commit, có test hồi quy (R4-16 tái hiện bằng cách xóa môn đúng sau lần đọc môn của lượt ghi). R8-03 và R9 do
  Codex làm trong worktree riêng, Claude soát và ghép (thêm `waitingSessions: 0` vào trạng thái "chưa bật" của API).
- Vòng soát thứ hai của Codex không chạy xong (hết hạn mức lúc 10:08, có lại sau 13:42). Claude tự soát các commit mới và sửa
  thêm một chỗ: đọc tài liệu lỗi thì reviewer vẫn soát, chỉ không có tài liệu.
- Đã chạy thử bản demo qua API: buổi học trả lời sai câu vận dụng vẫn đi trọn, câu đó ghi chỗ hiểu sai; bài luyện xin gợi ý
  rồi giải đúng thì được chấm, lịch sử mệnh đề ghi 1 gợi ý và chỗ kẹt. Màn đồ thị hiện lịch sử kiểm tra (chụp ở 1280px).
- `inert` đã thử trên bản demo ở 900px: thanh bên mở thì Tab không vào trang; Esc hay bấm nền mờ vẫn đóng. "Buổi học mới" từ
  thanh bên (đang ở `#/`, `#/overview`, `#/cards`) đưa con trỏ vào ô mục tiêu.
- Vòng soát thứ hai của Codex chạy được lúc 13:44 (`codex-review/report-tail2.md`): 8/12 lỗi vòng 1 sửa đúng, 4 chưa đủ; 7 việc
  trước merge, Claude kiểm từng việc rồi sửa:
  - P4, P5 (430bbfa): kết quả ghi muộn đứng trong `recent` theo lúc làm; kết quả chờ của bản cũ (không có lúc chấm) lấy lúc ôn
    cuối của thẻ; bài thử lại cùng kết quả mà đã xin gợi ý thì mục lịch sử nhận số gợi ý và chỗ sai mới, không cộng thêm.
  - P6 (037d49e): reviewer đọc đúng các đoạn tài liệu người viết đã đọc ở lượt đó (cùng truy vấn, cùng giới hạn), cộng đoạn theo
    bước kế tiếp hay đề bài nếu khác. Không còn lần đọc tài liệu thứ hai.
  - P7 (a866d5f): dọn môn lỗi vẫn xuất note các mệnh đề vừa ghi; lượt ghi bỏ qua phần đã vào đồ thị thì xuất lại note của buổi.
  - P1–P3 (ca296d2): vault nhận ra bằng file `LearnHarness/.lh-vault-id` (mã riêng), so cả khi đường dẫn không đổi. Ổ chưa gắn
    (chính thư mục vault không thấy) thì giữ nguyên trạng thái, thử lại. Thư mục vault có mà chưa có file đánh dấu là vault mới:
    trạng thái mới, nhưng note app còn phải ghi (buổi, mệnh đề) vẫn ghi vào vault đang dùng. Yêu cầu ghi note lúc chưa kiểm được
    vault vẫn được ghi nhận. Trạng thái của bản cũ: cùng đường dẫn là cùng vault cho tới khi file đánh dấu được ghi.
- Để sau (Codex đồng ý để sau): P8 mã thao tác của một lần ôn có thể bị đẩy khỏi 500 mã gần nhất khi hàng chờ rất lớn (> 500
  thẻ chờ), lần ghi lại thành cộng hai lần; P9 buổi cũ có mốc ghi nằm giữa một bước; P10 demo chấm theo chữ số ("6,0 m/s" sai).
  Thay đổi nghĩa: xóa cả thư mục LearnHarness trong vault thì app coi như vault mới (không báo lỗi, không mệnh đề nào chờ xóa).
