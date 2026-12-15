# Giao diện LearnHarness theo video "Agent Harness for Learning Things"

## Context

Người dùng thấy giao diện trong video (đồ thị tinh vân phát sáng phủ cả màn hình, khung tối giản, thanh nhập nổi) đẹp hơn app hiện tại. Họ muốn giao diện giống video, dùng các repo đã gửi, và làm luôn mấy tính năng màn buổi học trong video mà app chưa có. Đã chốt với người dùng:
- **Bố cục giống video:** đồ thị là màn chính; thanh bên là danh sách buổi học; thanh nhập nổi ở dưới. Môn học, Thẻ ôn, Hồ sơ, Tổng quan, Cài đặt dời xuống nhóm nhỏ cuối thanh bên và Ctrl+K.
- **Làm luôn tính năng:** ô "Hỏi, trả lời hoặc lái bài học…", mục "Suy nghĩ của AI", chân thẻ có token/Dừng/model/mức suy nghĩ đổi được trong buổi.
- **Repo:** shadcn/ui, motion, cmdk, chép vài hiệu ứng magicui (MIT); đồ thị dùng **react-force-graph-2d** (canvas). Không cài sigma.js, cytoscape, reagraph, magic-mcp.

Đã xem lại 53 khung hình phần demo (9:20–22:35) để lấy bố cục từng màn. Chỉ dựng lại theo hình trong video, tự viết code; không mở hay chép mã repo gốc (AGPL-3.0). Chữ giao diện vẫn tiếng Việt. Giữ logo hiện có.

Nhánh: `feat/giao-dien-video` tách từ HEAD hiện tại (`feat/do-thi-theo-video`, đã có commit media của phiên kia `89f4969`).

## Hình mẫu từ video (để đối chiếu khi làm)

- **Nền và chữ:** xám đen trung tính (~#111, không ngả xanh), viền ~`rgba(255,255,255,.07)`. Nhãn nhỏ viết hoa bằng chữ mono (PROBE, CONFIDENCE, YOUR THINKING, BACKGROUND AGENTS). Tiêu đề buổi học dùng chữ serif lớn. Nội dung dùng sans.
- **Màn chính:** đồ thị canvas phủ kín. Mỗi buổi học là một cụm có quầng màu mờ, các cụm xòe quanh tâm như bông hoa. Nút là chấm trắng nhỏ, cạnh mảnh, nhãn cụm mono màu nhạt. Góc trên phải có thanh công cụ mono nhỏ (Tìm nút…, Physics, Import notes). Rê chuột vào nút hiện thẻ nổi gồm câu mệnh đề và danh sách buổi chứa nó.
- **Thanh bên (~200px, chữ nhỏ dày):** ô tìm, tab TEACHING | PRACTICE | ALL. Danh sách buổi, mỗi dòng là tên buổi cộng một dòng mờ "Waiting for your answer · 2d ago". Cuối thanh là BACKGROUND AGENTS và SETTINGS.
- **Thanh nhập nổi (giữa, cạnh dưới):** ô "What do you want to learn?" kèm nút ↵. Dưới ô là pill TEACH | PRACTICE, nút Dictate, pill model, pill mức suy nghĩ.
- **Màn buổi học:**
  - Một cột giữa (~720px), tiêu đề serif.
  - Thẻ câu hỏi: nhãn mono, đề có KaTeX, các phương án đóng khung mảnh, dòng "I don't know". Thanh CONFIDENCE đổi màu theo giá trị, kèm %. Ô YOUR THINKING với gợi ý "↵ submits · ⇧↵ newline", nút "Submit answer".
  - Chân thẻ: token "9.1k / 1.1M · $…", nút Stop đỏ, sóng âm khi đọc chính tả, pill model, pill mức.
  - Dòng "RESEARCH complete · 18 sources · view brief". Mục "AGENT'S THINKING ⌄" thu gọn được.
  - Cột phải có bản đồ lộ trình nhỏ. Cuối trang là ô "Ask, answer, or steer the lesson…".
- **Danh sách chuỗi:** cây thư mục mono, ô tick (app đã có, chỉ chỉnh lại kiểu).

## Cách làm

### 0. Tài liệu và nền móng
- Ghi bản thiết kế này vào `docs/superpowers/specs/2026-12-11-giao-dien-theo-video-design.md`, commit, rồi lập kế hoạch chi tiết bằng skill writing-plans.
- Cài thư viện: `motion`, `cmdk`, `react-force-graph-2d`, và các gói Radix mà component shadcn cần.
- Thêm alias `@` → `web/src` (`vite.config.ts`, `tsconfig.json`), tạo `components.json`. Chép component shadcn vào `web/src/components/ui/`: dialog, popover, dropdown-menu, tooltip, slider, tabs, command, scroll-area. Thay `ui/button`, `ui/field` hiện có theo cùng kiểu, giữ tên export để các trang không phải sửa import.
- `web/src/styles.css`:
  - đổi token màu sang xám trung tính kiểu video (void/surface/raised/line);
  - thêm lớp `.label-mono` (JetBrains Mono, 10.5–11px, chữ hoa, giãn chữ);
  - giữ Be Vietnam Pro, Literata, JetBrains Mono (đã cài).
- Chép (MIT, ghi nguồn ở đầu file) từ magicui vào `web/src/components/magicui/`: `border-beam` (viền sáng chạy quanh thanh nhập khi AI đang làm) và `animated-shiny-text` (chữ "AI đang nghĩ…").

### 1. Khung app và thanh bên
- **`web/src/App.tsx`:**
  - route `/` là màn đồ thị;
  - Tổng quan cũ thành `/overview`;
  - `/graph` chuyển về `/` (giữ `?c=`).
- **`web/src/router.ts`:** thêm route `overview`.
- **Thanh bên mới** (`web/src/components/Sidebar.tsx`, tách khỏi App.tsx):
  - logo, nút Ctrl+K;
  - tab Dạy | Luyện | Tất cả (pill trượt bằng motion `layoutId`);
  - danh sách buổi lấy từ `useLibrary()` (`web/src/library.ts`): tên buổi, dòng trạng thái ("Chờ bạn trả lời · 2 ngày trước" / "AI đang làm…" / "Xong"), dùng nhãn trạng thái sẵn có trong `web/src/labels.ts`;
  - nhóm cuối: Tổng quan (số thẻ đến hạn), Môn học, Thẻ ôn, Hồ sơ, Cài đặt, rồi trạng thái Claude và nút tắt (giữ `requestShutdown`).
- **`web/src/components/CommandPalette.tsx`:** viết lại bằng `cmdk` (component `command` của shadcn), giữ phím tắt và các mục tìm hiện có.

### 2. Màn đồ thị tinh vân (`web/src/pages/Graph.tsx`)
- Thay `<svg>` bằng `ForceGraph2D` (react-force-graph-2d) chạy lực thật, có chuyển động như video. Giữ mọi tính năng đang có: tìm, lọc môn, hai chế độ sắp xếp, Ctrl+bấm chọn nhiều, thanh chọn kèm trọng tâm, tab Chuỗi suy luận (`ChainList.tsx`), Nhập ghi chú, Luyện bài của tôi, Luyện xen kẽ, khung chi tiết `Detail`.
- **Lực** qua `ref.d3Force(...)`, đọc từ bảng Chỉnh lực đang có (`PHYSICS_RANGE`, `readPhysics` trong `web/src/graphView.ts`):
  - `charge` cho lực đẩy;
  - `link` cho độ dài và lực hút cạnh;
  - lực cụm tự viết (chuyển `clusterForce` sang dạng dùng được với react-force-graph);
  - **điểm hút theo góc** cho mỗi cụm: hàm thuần mới `clusterAnchors(keys, R)` với θk = 2πk/N, áp bằng forceX/forceY, để các cụm xòe như bông hoa;
  - chế độ độ sâu: forceY theo `depths()` (`shared/graph.ts`), tiền đề ở dưới.
- **Vẽ:**
  - `onRenderFramePre`: mỗi cụm một `createRadialGradient` theo màu cụm (`clusterColor`), độ mờ ~0.12 ở tâm về 0 ở rìa, bán kính bao các nút của cụm;
  - `nodeCanvasObject`: chấm trắng nhỏ có quầng nhẹ; viền thể hiện mức hiểu (vững / chưa chắc / chưa kiểm như hiện nay); nhãn khi phóng to hoặc rê chuột;
  - cạnh một tiền đề vẽ bằng `linkCanvasObject`;
  - bước nhiều tiền đề (`inferencesOf`) ẩn cạnh lẻ (`linkVisibility`), rồi ở `onRenderFramePost` vẽ các nhánh nhập ở `junction()` và một mũi tên tới kết luận (giữ cách hiển thị `A ∧ B ⟹ C` đã làm);
  - nhãn cụm mono đặt trên đỉnh cụm.
- **Thẻ nổi khi rê chuột:** câu mệnh đề cộng danh sách buổi (như video). Bấm vẫn mở khung chi tiết bên phải.
- **Thanh công cụ góc trên phải**, kiểu mono nhỏ: Tìm nút…, Chuỗi suy luận, Màu theo, Chỉnh lực (popover shadcn chứa các thanh trượt sẵn có), Nhập ghi chú.
- `graphView.ts`: bỏ `layout()` tính một lần (react-force-graph tự chạy), thêm `clusterAnchors`. `tests/graph-view.test.ts` cập nhật theo.

### 3. Thanh nhập nổi (`web/src/components/PromptBar.tsx`, đặt trên màn đồ thị)
- Ô "Bạn muốn học gì?" (Enter gửi, Shift+Enter xuống dòng), nút ↵. Hàng dưới gồm:
  - pill **Học | Luyện**;
  - ở chế độ Học: kiểu mục tiêu (Hiểu sâu / Đủ để làm việc / Ôn lại / Kiểm tra mức độ) và môn;
  - đính kèm tài liệu (dùng lại `useUploader`, `useDropTarget` trong `web/src/drop.ts` và luồng tạo buổi có tài liệu của `NewSessionForm` trong `Home.tsx`);
  - mic (`MicButton` trong `components/session/Voice.tsx`);
  - pill model và pill mức suy nghĩ (danh sách model lấy như trang Cài đặt). Lựa chọn này thành model riêng của buổi mới (xem mục 5).
- **Chế độ Luyện:**
  - đang chọn mệnh đề trên đồ thị: chữ trong ô là trọng tâm, gọi `api.practice({ claimIds, focus })`;
  - không chọn gì và có chữ: đó là đề bài của bạn, gọi `ownProblem`;
  - ô trống: luyện mệnh đề yếu.
- `BorderBeam` chạy quanh thanh khi đang tạo buổi.
- Chưa có hồ sơ người học: thẻ nhỏ mời phỏng vấn ngay trên thanh (lấy từ `ProfileBanner` của Home).
- `Home.tsx` thành trang `/overview`: bỏ form tạo buổi (đã chuyển vào thanh nhập), giữ Ôn hôm nay, chòm sao, số liệu.

### 4. Màn buổi học (`SessionPage.tsx`, `QuestionDock.tsx`, `Transcript.tsx`, `PlanPanel.tsx`)
- **Bố cục:** một cột giữa ~720px, tiêu đề serif lớn (giữ `TitleEdit`). Cột phải là bản đồ lộ trình nhỏ (`PlanMap`), các mục khác của `PlanPanel` (bức tranh lớn, metalearning, câu hỏi mở, nguồn, tài liệu) thu gọn được.
- **Thẻ câu hỏi:**
  - nhãn mono (ĐO HIỂU BIẾT / ĐOÁN TRƯỚC / KIỂM TRA…);
  - phương án đóng khung mảnh, dòng "Không biết";
  - thanh ĐỘ TỰ TIN dùng `slider` shadcn, màu theo giá trị (vàng thấp, xanh cao);
  - ô SUY NGHĨ CỦA BẠN: Enter gửi, Shift+Enter xuống dòng, có dòng gợi ý phím;
  - nút "Gửi câu trả lời".
- **Chân thẻ:** token lượt cuối và tổng, nút Dừng đỏ khi đang chạy, pill model và mức suy nghĩ (đổi được, xem mục 5).
- **Dòng nghiên cứu:** "TÌM NGUỒN xong · N nguồn · xem", hoặc đang chạy kèm `animated-shiny-text`. Dữ liệu từ `researchStartedAt` và `sources`.
- `Transcript.tsx`: đổi kiểu bài giảng và thẻ theo video; thêm khối "SUY NGHĨ CỦA AI ⌄" và tin nhắn hai chiều (mục 5). `TurnStatus` thay bằng dòng trạng thái mono kèm chữ chạy sáng.
- **Ô lái bài học** ở cuối trang: "Hỏi, trả lời hoặc lái bài học…", có ở buổi học (mọi giai đoạn) và buổi đã xong.
- Buổi luyện: `PracticeDock` và `PracticePanel` đổi theo cùng kiểu (nhãn BÀI LUYỆN, ô "Làm ở đây, nghĩ thành lời", nút "Gửi suy nghĩ").

### 5. Tính năng mới phía server
- **Tin nhắn lái bài học:**
  - `LearnerInput` thêm `{ type: "message", text ≤ 4000 }`, lưu event `learner_message`;
  - buổi học ở giai đoạn teach/wrapup/done và đang rảnh: chạy teacher với expect mới `reply`;
  - `TEACH_ACTIONS.reply = { kind: "reply", markdown, illustrate }` (`shared/schemas.ts`), lưu event `teacher_reply`; câu hỏi đang chờ giữ nguyên; `illustrate` vẽ nền như bài giảng (`orchestrator.illustrate`);
  - giai đoạn probe/plan hoặc đang chạy: chỉ lưu, và tin nhắn chưa trả lời được đưa vào prompt của prober/planner/teacher ở lượt sau;
  - `server/agents/teacher.ts`: `schemaFor("reply")`, prompt kèm tin nhắn; `server/prompts/vi/teacher.md` thêm mục trả lời tin nhắn (trả lời ngắn, làm theo yêu cầu đổi hướng, không lộ đáp án câu đang chờ);
  - test fixture cũ không phải sửa, nhờ kiểu `default(null)` đã dùng cho `illustrate`.
- **Suy nghĩ của AI:** mỗi lượt prober/planner/teacher có `learnerModel` thì ghi event `agent_note { role, text }` (giữ `session.learnerModel` như cũ). Transcript hiện khối thu gọn.
- **Model riêng cho buổi:**
  - `Session.modelOverride: { model: string | null; effort: Effort } | null` (default null);
  - `PUT /api/sessions/:id/model`;
  - trong `orchestrator.turn()`, vai chính của buổi (prober/planner/teacher với buổi học, coach với buổi luyện) dùng model và effort này, engine vẫn theo Cài đặt;
  - `createLearnSession` và `createPracticeSession` nhận `model` tùy chọn từ thanh nhập.
- `web/src/api.ts` thêm `message`, `setModel`.

### 6. Cài đặt
- Giữ trang hiện có (có mục Prompt hệ thống), đổi kiểu theo video: menu trái gồm Chung / Model AI / Phương pháp / Prompt / Đồ thị; nội dung dùng `label-mono`.

## Kiểm chứng
- **Test server** (vitest, FakeEngine):
  - tin nhắn lúc teach thì chạy reply mà câu đang chờ không đổi;
  - tin nhắn lúc probe chỉ lưu, và xuất hiện ở prompt lượt sau;
  - reply có `illustrate` thì vẽ nền;
  - `agent_note` được ghi mỗi lượt;
  - `modelOverride` đổi model và effort gửi tới engine, và chỉ cho vai chính;
  - API `PUT /model` từ chối model rỗng hoặc mức lạ.
- **Test web thuần:** `clusterAnchors`; logic chọn hành động của thanh nhập (Học / Luyện chọn mệnh đề / Luyện bài của tôi / Luyện chỗ yếu) tách thành hàm thuần.
- `npm run typecheck`, `npm test`, `npx vite build` (ghi kích thước bundle trước và sau).
- **Chụp màn hình bằng Playwright** ở chế độ `LH_ENGINE=fake`, dữ liệu mẫu trong thư mục tạm (đồ thị nhiều cụm có bước `A ∧ B ⟹ C`). Chụp màn chính, rê chuột vào nút, bảng chỉnh lực, chuỗi suy luận, một buổi học đang dò, bài giảng kèm "Suy nghĩ của AI", tin nhắn lái bài, buổi luyện, Cài đặt. Đặt cạnh khung hình video tương ứng để so; không có lỗi console.
- **Tay:** `npm run install-app`, học thử một buổi ngắn với Claude `sonnet`. Gõ "vẽ demo SGD" vào ô lái bài để xem minh họa ra, và đổi mức suy nghĩ giữa buổi.
