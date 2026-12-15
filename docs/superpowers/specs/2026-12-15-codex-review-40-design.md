# Codex review 40 mục (commit 2d3c044): đã sửa

Nhánh `fix/codex-review-40`, tách từ `fix/deferred-tail` (PR #11). Mỗi lỗi một commit có mã `R40-xx`, kèm test hồi quy đã
được xác nhận fail trên code cũ (trừ các mục ghi "không có test tự động"). Sau cùng: 697 test, `tsc` (đã bật
`noUnusedLocals`, `noUnusedParameters`), `vite build` đều sạch.

Các lựa chọn của người dùng: chia ghi chú dài thành nhiều lượt AI (36), giữ bản của người học thành note "(xung đột)" (26),
viết lại link khi đổi tên note (38), desktop kiểm định danh server (21). Không tách file lớn (IV.1): để sau khi PR #5→#11 merge.

## Như đã làm

| Mã | Cách sửa | Test |
|---|---|---|
| 01 | pullClaims gom note theo lh_id: chỉ theo note app biết; nhiều bản mà không có note app biết thì giữ đồ thị, báo lỗi | codex40-obsidian |
| 02, 29 | exportProfile qua loadFor; vault vắng thì ghi nợ `profilePending`, lượt quét ghi lại (dep `profile` trong main.ts); chỉ đè note có `kind: profile`, không có lh_id | codex40-obsidian |
| 03 | ids và hàng xóm vào `dirty` trước mọi thao tác vault; importNotes xuất note trước khi dọn môn | codex40-obsidian |
| 04 | lưu buổi trước rồi mới xóa chữ; xóa lỗi chỉ log; `loadMaterialTexts` chỉ coi ENOENT là rỗng | orchestrator, materials |
| 05 | `unstick()`: lượt kết thúc mà buổi còn "running", hay bấm Dừng khi không có lượt, thì chuyển như khi khởi động lại (`interrupted()`) | orchestrator |
| 06 | `recent` nhận `{ok, at, op}` (vẫn đọc true/false cũ); `addRecent` chèn theo giờ làm, `regradeRecent` sửa đúng op | practice, graph, cards, api |
| 07 | rm file tạm lỗi chỉ log; chuỗi job `.catch` để luôn đi tiếp | media |
| 08 | DropTarget có `owner`; file chỉ giao khi đích lúc đọc xong vẫn là đích lúc thả | drop (chỉ hàm so sánh) |
| 09 | bỏ môn ghi `""` trong assignments; buổi ôn chỉ theo buổi gốc khi chưa từng gán | subjects |
| 10 | `openingItem` theo môn:mục, như openingReview | roadmap |
| 11 | tạo thẻ xong mà mệnh đề đã mất thì xóa thẻ, 409 | api |
| 12 | buổi Kiểm tra mức độ chỉ đánh giá khi đã có câu trả lời (trừ khi người học bấm dừng dò) | roles-probe-plan-profile, orchestrator |
| 13 | xin gợi ý: không nhận `solved`, bắt buộc có hint | practice |
| 14 | tiêu đề buổi luyện "Luyện tập <môn>: N ý" | practice; kiểm trên app demo |
| 15 | claimIds kiểm theo mệnh đề đang luyện còn trong đồ thị (ctx.practice) | practice |
| 16 | cờ dừng của Whisper chỉ xóa khi job xong; xét cờ sau VAD và sau đọc đoạn | không có test tự động (worker cần module native) |
| 17 | `frameIndexErrors`: mỗi ảnh 1..N đúng một mục; cache sai thì đọc lại | reader |
| 18 | thứ tự slide theo sldIdLst + rels, không có thì theo tên file; tiêu đề là vị trí slide | any-material, filetypes |
| 19 | `pickFrameFiles` đọc từng khung, chỉ giữ điểm ảnh khung giữ gần nhất | media |
| 20 | SSE: try/finally gỡ listener và timer | api |
| 21 | `/api/health` báo app/ui/desktop; `healthState` trong desktop/lib.cjs; chỉ tắt server do launcher bật (LH_DESKTOP=1 trong serve.sh); server bản cũ `{ok:true}` vẫn nhận | desktop, api, install-app |
| 22 | sleep gỡ listener abort; xét lại abort sau mỗi lần hỏi | web-media |
| 23 | `resolveInBatches` lô 500, có tiến độ, lô lỗi báo đã xong bao nhiêu | web-media |
| 24 | Practice khóa gửi khi đang chép ảnh; PromptEditor/Settings giữ chữ gõ trong lúc lưu; library bỏ phản hồi cũ, xóa lỗi khi tải lại được; Voice giữ cửa sổ khi gửi lỗi | không có test tự động (React); build sạch |
| 25 | note tạo lại điền ghi chú app đã đọc (userNote / sessionNotes) | codex40-obsidian |
| 26 | writeManaged đọc lại ngay trước khi thay; hard link giữ bản cũ, bị sửa đúng lúc thì để thành "… (xung đột).md" | codex40-obsidian (nhánh đọc lại) |
| 27 | danh sách và yêu cầu nhập mang `vault`; đổi vault thì 409; lịch sử nhập theo `importKey(vault, path)` | notes |
| 28 | `.md` không phân biệt hoa thường | codex40-obsidian |
| 30 | PUT /api/profile mang `base` (updatedAt), cũ thì 409; updatedAt luôn tăng | api |
| 31 | thao tác luyện tập mang `exerciseId`, khác bài hiện tại thì 409 | practice |
| 32 | chấm thẻ mang mặt trước/sau đã xem; thẻ đã sửa thì 409; trang Ôn bỏ qua thẻ 404/409 | cards |
| 33 | `startedOn`: giữ buổi chỉ khi cùng id và cùng tên hoặc mục tiêu | roadmap |
| 34 | roadmapFor cần mục trỏ đúng buổi; đổi môn thì gỡ buổi khỏi lộ trình môn cũ | roadmap |
| 35 | sessions.all chỉ coi ENOENT là rỗng | store |
| 36 | `splitNote` chia theo đoạn ≤ 12.000 ký tự; quá 120.000 ký tự thì từ chối | notes |
| 37 | danh sách vault trả `total`, nhận `q`; giao diện có ô tìm | notes |
| 38 | note mệnh đề đổi tên: hàng xóm vào `dirty` để link theo tên mới | codex40-obsidian |
| 39 | engine demo trả `interactive` khi được yêu cầu | illustrate; kiểm trên app demo |
| 40 | tooltip tách câu trả lời và phút tập trung; số ngày học chỉ tính trong 8 tháng đang hiện | kiểm trên app demo |
| IV.2 | xóa khai báo không dùng, bật noUnusedLocals/noUnusedParameters | tsc |

## Còn để ngỏ

- Lô 37 không có phân trang "Xem thêm": ô tìm đủ để tới mọi note.
- 26: khe rất nhỏ giữa lần đọc lại và lúc rename vẫn còn với trình sửa ghi file bằng rename (bản hard link giữ inode cũ); trình sửa ghi tại chỗ thì bản xung đột giữ được.
- 27: vault nhận theo đường dẫn; dời vault sang đường dẫn khác thì các note hiện lại là "mới" (`shortcut:` trong importer.ts).
- OPS_KEEP=500 (đã ghi ở spec deferred-tail): giữ nguyên.
- Tách file lớn (IV.1): chưa làm, theo lựa chọn của người dùng.
