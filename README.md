# LearnHarness

App học cá nhân chạy trên laptop. Bạn nói điều muốn học; AI (Claude) đo xem bạn đã biết gì, vẽ lộ trình nối các mảng kiến thức, rồi dạy từng bước: bạn đoán trước, nghe giảng ngắn, tự kiểm tra ngay, cuối buổi giải thích lại bằng lời của mình. Lấy ý tưởng từ "Agent Harness for Learning Things" và các phương pháp của Scott Young, Feynman, Colin Galen, Justin Sung…

## Có gì

- **Giao diện:** màn chính là đồ thị tri thức dạng tinh vân (mỗi buổi học là một cụm có quầng sáng), thanh nhập nổi ở dưới để bắt đầu buổi mới (Học | Luyện, kiểu mục tiêu, môn, tài liệu, micro, model và mức suy nghĩ), thanh bên là danh sách buổi học (Dạy / Luyện / Tất cả) với dòng trạng thái "Chờ bạn trả lời…". Tổng quan, Môn học, Thẻ ôn, Hồ sơ, Cài đặt ở cuối thanh bên và trong ô tìm nhanh (Ctrl+K).
- **Trong buổi học:** gõ vào ô "Hỏi, trả lời hoặc lái bài học…" bất cứ lúc nào, ví dụ "vẽ demo SGD": lúc đang dạy hay đã xong thì gia sư trả lời ngay và câu hỏi đang chờ vẫn giữ nguyên; lúc đang dò hay lập lộ trình (hoặc lượt AI vừa lỗi) thì tin nhắn được ghi lại cho lượt sau; AI đang làm thì tin nhắn tự gửi khi xong lượt. Mở "Suy nghĩ của AI" để xem AI đang hiểu bạn thế nào, đổi model và mức suy nghĩ ngay ở chân thẻ câu hỏi. Ô "Suy nghĩ của bạn": Enter gửi, Shift+Enter xuống dòng.
- **Hồ sơ người học:** buổi phỏng vấn ~10 phút về mục tiêu, nhịp độ, cách bạn xử lý khi gặp khó. AI đọc hồ sơ trước mỗi buổi để chọn cách dạy. Sửa được ở trang Hồ sơ.
- **4 kiểu mục tiêu:** Hiểu sâu, Đủ để làm việc, Ôn lại, Kiểm tra mức độ (đang học dở: tải tài liệu lên, AI hỏi rồi trả bảng "bạn đang ở đâu" và chỗ nên học tiếp).
- **Vòng dạy:** đo hiểu biết → lộ trình dạng chòm sao (duyệt hoặc yêu cầu sửa) → đoán → giảng → kiểm tra → sửa hiểu sai hoặc sang bước sau → tổng kết kiểu Feynman.
- **Độ tự tin so với thực tế:** mỗi câu bạn chọn mức tự tin; app so với tỉ lệ đúng và nhắc khi "cảm giác hiểu" vượt xa hiểu thật.
- **Ôn tập giãn cách:** buổi học xong được hẹn ôn sau 1, 3, 7, 16, 35 ngày. Ôn tốt (≥ 70% đúng) thì giãn ra một mốc, ôn kém thì lùi hai mốc. Buổi ôn hỏi lại bằng câu mới, tập trung chỗ từng sai.
- **Tài liệu:** gửi gần như mọi loại tài liệu: văn bản và file code, .pdf, Word/Excel/PowerPoint mọi đời (cả .doc .xls .ppt), OpenDocument, WPS Office, .rtf, Numbers, .epub, .html, trang web lưu một file (.mht), email (.eml .msg), .ipynb, ảnh (cả .heic của iPhone), file nén .zip .rar .7z .tar .gz (≤ 20 MB/file, ≤ 30 file/buổi), và cả **video, âm thanh** (.mp4 .mkv .webm .mp3 .m4a .wav…, ≤ 2 GB, ≤ 4 giờ): app chép lời ngay trên máy và đọc chữ trên slide. App tự xác định định dạng theo nội dung file, không theo đuôi, rồi tự chuyển sang chữ. AI chọn đoạn liên quan để hỏi và dạy.
- **Giọng nói:** bấm micro để nói thay vì gõ, nói "đáp án B" để chọn, bấm loa để nghe đọc bài giảng.
- **Obsidian:** mỗi buổi học thành một note (lộ trình dạng Mermaid, hỏi đáp, bài giảng, tổng kết). Phần dưới `## Ghi chú của tôi` là của bạn, app không ghi đè.

## Yêu cầu

- Windows + WSL (Ubuntu), Node.js 24 trong WSL.
- [Claude Code](https://claude.com/claude-code) đã đăng nhập bằng gói thuê bao Claude của bạn: trong WSL chạy `claude`, gõ `/login`.
- Google Chrome trên Windows, chỉ khi muốn nói thay vì gõ (app không cần Edge hay Chrome để chạy).

## Cài và mở như một app

```bash
cd ~/learnharness
npm install
npm run install-app
```

Lệnh cuối build giao diện, tải Electron cho Windows (khoảng 110 MB, chỉ lần đầu) và cài app vào `%LOCALAPPDATA%\LearnHarness\app\LearnHarness.exe`, kèm shortcut **LearnHarness** trên Desktop và Start Menu. Bấm shortcut: app tự bật server trong WSL rồi mở trong cửa sổ riêng. Đóng cửa sổ (hoặc bấm nút nguồn ở góc dưới thanh bên) là tắt hẳn, không chạy nền.

Tài liệu: kéo thả file hoặc cả thư mục vào bất cứ đâu trong cửa sổ app. App tự xác định định dạng theo nội dung file (file .doc thực ra là trang web, .xls thực ra là bảng HTML, ảnh đặt sai đuôi hay file không đuôi đều đọc đúng) và tự chuyển sang chữ ngay trong app, không cần cài thêm chương trình nào trong WSL. Đọc được: chữ thuần (.txt .md .csv .srt…, kể cả bảng mã tiếng Việt cũ Windows-1258 và UTF-16), file code, .pdf, Word (.docx .doc .rtf, Word XML), PowerPoint (.pptx .ppt), Excel (.xlsx .xls .xlsb, Excel XML), OpenDocument (.odt .odp .ods), WPS Office (.wps .dps .et), Numbers, XPS, .epub, .html, .mht, email .eml/.msg, .ipynb; file nén .zip .rar .7z .tar .gz .bz2 .xz thì đọc từng file bên trong. Ảnh và PDF dạng scan (20 trang đầu) được gửi tới Claude để chép lại thành chữ một lần, tốn hạn mức theo số ảnh/trang; ảnh .heic .tiff .bmp .avif hoặc lớn hơn 5 MB được app đổi thành JPEG thu nhỏ trước khi gửi, TIFF nhiều trang được gửi như PDF scan. App chưa đọc: sách .mobi/.azw/.djvu (hãy chuyển sang EPUB hoặc PDF), Pages/Keynote đời mới không kèm bản xem trước PDF (hãy xuất sang PDF hoặc Word/PowerPoint), file có mật khẩu.

Video và âm thanh: app chép lời ngay trên máy bằng Whisper (mô hình large-v3-turbo), âm thanh không rời máy. Có GPU NVIDIA thì chạy GPU: bài giảng 1 giờ mất khoảng 1–2 phút; không có thì chạy CPU, chậm hơn nhiều (trong WSL, 1 giờ có thể mất khoảng 2 giờ). Lần đầu gửi video, app tự tải mô hình nhận giọng (khoảng 575 MB) và, nếu máy có GPU NVIDIA, thư viện CUDA chính thức của NVIDIA (khoảng 920 MB, chiếm khoảng 1,2 GB) vào thư mục dữ liệu của app, không cài gì vào hệ thống. Với video, app tìm các lúc slide hay bảng đổi (tối đa 30 khung hình), gửi các khung đó tới vai "Đọc ảnh" (Claude mặc định) để chép chữ trên màn hình rồi ghép vào bản chép lời theo mốc thời gian, tốn hạn mức theo số ảnh. Bản chép lời giữ nguyên ngôn ngữ gốc; nhận dạng giọng nói không đúng 100%, nhất là với bản thu kém hay nhiều tiếng ồn. Chép lời chạy nền, có hiện tiến độ và nút hủy; mỗi lúc chép một file.

Đồ thị tri thức: học xong mỗi buổi (hoặc giữa buổi, bằng nút "Ghi phần đã học vào đồ thị" ở cột lộ trình), AI rút các mệnh đề và các bước suy luận rồi nối với những gì bạn đã học trước (kể cả môn khác). Một bước có thể cần nhiều tiền đề cùng lúc, `A ∧ B ⟹ C`: trên đồ thị các nhánh nhập lại rồi thành một mũi tên. Xem ở màn chính: bố cục tự do hoặc theo độ sâu suy luận (tiền đề ở dưới, kết luận ở trên), tô màu và gom cụm theo buổi học hoặc theo môn, nút "Lực" để chỉnh lực, rê chuột vào một mệnh đề để xem nó thuộc buổi nào; tab **Chuỗi** liệt kê từng bước theo buổi, tick để chọn đem luyện. Bấm một mệnh đề để mở đúng đoạn đã học. Nếu có vault Obsidian, mỗi mệnh đề là một note có [[wikilink]] (bước nhiều tiền đề ghi `[[A]] ∧ [[B]]` trên một dòng), nên graph view của Obsidian cũng là bản đồ kiến thức.

Kiểm chứng: mặc định một model khác (sonnet) đọc soát từng bài giảng trước khi bạn thấy và sửa lỗi sai kiến thức; tắt được trong Cài đặt. Vừa tạo buổi học, Claude tự tìm nguồn trên web ở nền bằng WebSearch/WebFetch (trong lúc bạn trả lời câu dò), nên chủ đề học được gửi thành câu tìm kiếm; app tự mở kiểm từng link, rồi lộ trình và bài giảng dựa trên các nguồn đó. Tắt được trong Cài đặt ("Tự tìm nguồn khi bắt đầu học"); nút "Tìm nguồn đáng đọc" vẫn dùng được bất cứ lúc nào.

Luyện tập, thẻ ôn và thói quen học: buổi luyện tập trên các mệnh đề bạn chọn (tối đa 10, kèm trọng tâm như "thiên về toán"), trên mệnh đề yếu, hoặc xen kẽ nhiều môn; "Luyện bài của tôi" nhận đề bạn dán hoặc chép từ file (ảnh, PDF, Word…) rồi kèm bạn giải. Mỗi bài luyện ghi rõ mệnh đề nó nhắm tới. Thẻ ôn tự viết xếp lịch bằng FSRS. Nút "Minh họa" vẽ sơ đồ hoặc demo tương tác theo yêu cầu bạn gõ (cả ở buổi cũ), gia sư cũng tự đề xuất minh họa khi hình giúp hiểu hơn chữ; demo chạy trong khung cách ly, không truy cập mạng, có nút "Đảo màu" khi nền quá sáng. Phiên tập trung kiểu Pomodoro, và mục "Thử nghiệm cách học" trong Hồ sơ để AI đề xuất chỉnh cách dạy dựa trên số liệu học thật của bạn.

Nút mic: app mở một cửa sổ Chrome nhỏ để nghe (Chrome nhận giọng nói bằng máy chủ của Google), chữ nhận được tự điền vào app. Lần đầu Chrome sẽ hỏi quyền dùng micro.

Cập nhật app sau khi sửa code: đóng app rồi chạy lại `npm run install-app`.

Gỡ app và shortcut (giữ dữ liệu học): `npm run uninstall-app`.

## Chạy khi phát triển

```bash
npm run dev                 # server :4321 + giao diện Vite :5173, mở http://localhost:5173
LH_ENGINE=fake npm run dev  # chế độ demo, không gọi Claude; dữ liệu riêng ở ~/.local/share/learnharness-demo
npm test                    # test
npm run typecheck
npm run lint:install        # một lần: ESLint nằm riêng ở tools/lint (typescript-eslint chưa hỗ trợ TypeScript 7)
npm run lint                # promise bị bỏ rơi, luật hook của React
npm run knip                # file, export, dependency không còn dùng
npm run e2e                 # test giao diện bằng Playwright trên app demo (lần đầu: npx playwright install chromium)
act -j check -P ubuntu-latest=catthehacker/ubuntu:act-latest  # chạy CI (.github/workflows/ci.yml) trên máy; cần Docker
npm run eval                # đo reviewer bắt ảo giác trên evals/cases.ts (gọi model thật, tốn lượt dùng)
npm run reports             # các lần người học bấm "Báo sai", in thành mẫu nháp cho evals/cases.ts
npm run smoke               # gọi thử Claude một lần
```

## Cài đặt trong app

- **Model cho từng vai:** mặc định phỏng vấn `sonnet/medium`, đo hiểu biết `sonnet/medium`, lập lộ trình `opus/high`, giảng dạy `opus/high`. Muốn tiết kiệm hạn mức thì chuyển sang `sonnet`. `max` chậm và tốn hạn mức, ít khi cần.
- **Phương pháp học:** bật/tắt 24 phương pháp; AI chỉ dùng những cái đang bật.
- **Đồ thị:** chế độ tô màu mặc định và khôi phục lực về mặc định.
- **Prompt hệ thống:** xem và sửa prompt của từng vai AI; bản sửa lưu ở `prompts/` trong thư mục dữ liệu và dùng từ lượt kế tiếp, "Khôi phục bản gốc" để bỏ.
- **Engine cho từng vai:** Claude (gói thuê bao, mặc định) hoặc Gemini (API key Google, lấy miễn phí ở Google AI Studio). Dán key ở mục "API key Gemini" rồi chọn Gemini cho vai muốn chuyển, ví dụ khi gói Claude hết hạn mức. Vai tìm nguồn trên web vẫn cần Claude, và Gemini chưa đọc được PDF scan.
- **Vault Obsidian:** đường dẫn kiểu `/mnt/c/Users/<tên>/Documents/<Vault>`. Note nằm trong thư mục `LearnHarness/` của vault. App đọc lại những gì bạn sửa trong note mệnh đề (câu, link tiền đề, "Ghi chú của tôi") và hỏi lại trước khi xóa mệnh đề có note bị xóa.

## Dữ liệu nằm ở đâu

- `~/.local/share/learnharness/` trong WSL (đổi bằng biến `LH_DATA_DIR`): `sessions/*.json`, `profile.json`, `settings.json`, `graph.json`, `cards.json`, `subjects.json`, `focus.json`, `obsidian-sync.json`, `materials/` (chữ trích từ tài liệu của buổi học và kho tài liệu của môn), `models/` (mô hình nhận giọng), `cuda/` (thư viện GPU để chép lời), `media-tmp/` (video/âm thanh đang chép lời, tự xóa khi xong), `prompts/` (prompt bạn đã sửa), `backups/` (bản sao lưu mỗi ngày của các file nhỏ, giữ 7 ngày, không gồm `keys.json`), `server.log`, và `keys.json` (API key, quyền chỉ bạn đọc).
- App desktop (`app\`) và hồ sơ Chrome riêng cho nút micro (`voice\`): `%LOCALAPPDATA%\LearnHarness` trên Windows.

## Lưu ý riêng tư và sử dụng

- Mỗi lượt, app gửi tới Claude (hoặc Google, với các vai bạn chọn Gemini): mục tiêu, các câu hỏi và câu trả lời trong buổi, hồ sơ người học, và đoạn trích tài liệu bạn tải lên. Đừng tải lên tài liệu bạn không muốn gửi đi.
- Video/âm thanh: âm thanh chỉ được chép lời trên máy, không gửi đi; các khung hình có chữ trong video được gửi tới engine của vai "Đọc ảnh" như ảnh thường.
- Giọng nói dùng tính năng nhận dạng của trình duyệt: âm thanh được gửi tới máy chủ nhận dạng của Google/Microsoft, không qua LearnHarness.
- Server chỉ nghe ở `127.0.0.1` và từ chối request đến từ trang web khác.
- App dùng gói thuê bao Claude cá nhân của bạn qua Claude Code. Chỉ dùng cho riêng bạn: không host, không chia sẻ cho người khác dùng chung.
