# Kế hoạch: app học tập cá nhân kiểu LearnHarness (tiếng Việt, nhiều model)

## Bối cảnh

**Nguồn ý tưởng (đã xem hết transcript và đọc repo):**
- Video 1: "Agent Harness for Learning Things" (Eero Alvar, 22:37). Repo `amosblomqvist/learnharness`: Next.js + Electron, TypeScript, AGPL-3.0, v0.8.0, khoảng 1.500 file. Ý chính: tối đa hiểu biết trên mỗi đơn vị công sức trí óc. Tránh để AI làm hộ phần vật lộn rồi tưởng mình đã hiểu.
- Video 2: "How I Use AI to Learn Things" (18:58). Repo `amosblomqvist/learn` là bản đầu, chạy trên Pi agent, không có license. Ý chính: học truyền thống là quan hệ nhiều–nhiều, lý tưởng là 1–1. Ý cốt lõi: "một giao diện, may cho một bộ óc, gom mọi nguồn". Niềm tin phải được xây sẵn vào hệ thống bằng kiểm chứng.

**Bạn muốn:** một app riêng, cho riêng bạn dùng, giống video 1. App lập lộ trình học cụ thể, dùng đồ thị nối các mảng kiến thức, và tách phase dạy với phase luyện. App gọi được nhiều model và theo các nguyên tắc của video 2.

**Đã chốt:**
- Tự xây app mới, không fork.
- Tài khoản: gói Claude (Claude Code 2.1.341 đã cài) và gói ChatGPT (Codex CLI 0.173.0, đã đăng nhập bằng ChatGPT). Không có API key.
- Hệ quả: bản đầu gọi model qua **SDK chính thức của từng hãng** thay vì `pi-ai`. `pi-ai` (MIT) để dành cho sau này, khi có API key (ví dụ Gemini).

**Hiện trạng:** thư mục `/home/nmt/learnharness` đang trống và chưa có git.

## Cơ chế học sẽ làm

1. **Probe (đo hiểu biết):** câu trắc nghiệm nhanh, dùng kiểu tìm kiếm nhị phân để dò mép hiểu biết trên từng nhánh mà bài học cần. Mỗi câu có ô suy nghĩ, thanh độ tự tin và lựa chọn "Không biết". Tối đa khoảng 20 câu. Bạn có thể bấm "Đủ rồi" để chuyển sang lập lộ trình.
2. **Plan (lộ trình):** cây phụ thuộc tối thiểu, đi từ cái bạn đã biết tới mục tiêu, khoảng 4–8 nút (ban đầu là 5–15; học thử thật cho thấy 10–11 nút cho một khái niệm hẹp là quá dài, mỗi nút tốn 1,5–2 phút AI). Phần vượt quá để buổi sau. Lộ trình hiện thành sơ đồ để bạn duyệt hoặc yêu cầu sửa.
3. **Teach (dạy):** mỗi nút là một bước suy luận. Trình tự: bạn đoán trước, AI giảng ngắn, rồi hỏi câu kiểm tra. Nếu bạn hiểu sai, AI sửa ngay bằng một bước nhỏ hơn trước khi đi tiếp. Có ô "suy nghĩ khi đọc". Không viết đoạn văn dài.
4. **Trích xuất:** rút ra mệnh đề và chuỗi suy luận (tiền đề dẫn tới kết luận), đưa vào đồ thị tri thức chung và nối với kiến thức cũ.
5. **Practice (luyện tập):** buổi luyện riêng, lấy từ các nút bạn chọn. Bài tự điều chỉnh độ khó theo số ý kết hợp và độ lạ của tình huống. Bạn nộp suy nghĩ theo từng đoạn. AI chỉ gợi ý tối thiểu và tự suy ra bạn đã giải được chưa.
6. **Ôn tập:** flashcard lên lịch bằng FSRS, tạo từ các mệnh đề.

**Nguyên tắc video 2 trong thiết kế:**
- *Dạy đúng mép hiểu biết* (khắc phục cảnh một nguồn dạy nhiều người): probe, rồi lộ trình, rồi dạy từng bước.
- *Một giao diện gom mọi nguồn* (khắc phục cảnh một người học từ nhiều nguồn): một app, một giọng dạy tiếng Việt. Web, PDF và ghi chú của bạn đều đi qua cùng giao diện này.
- *Niềm tin được xây sẵn*: sub-agent tra cứu có trích nguồn, cộng một model của hãng khác soát lỗi bài giảng.
- *Bạn chỉ vật lộn với kiến thức, hậu cần để hệ thống lo*: app tự lập lộ trình, tìm và kiểm chứng tài liệu, xếp lịch ôn. AI không lộ đáp án sớm.

## Kiến trúc

- **Dạng app:** web app chạy local trên WSL. Mở `http://localhost:5173` bằng trình duyệt Windows. Server chỉ nghe localhost.
- **Stack:** TypeScript, Node 24. Frontend dùng Vite, React và Tailwind. Backend dùng Hono, đẩy trạng thái qua SSE. `zod` lo schema, dùng chung cho cả hai phía. Test bằng `vitest`. Không dùng Next.js như bản gốc vì cách này đơn giản và dễ đọc hơn.
- **Lớp model (`Engine`):** mỗi lượt là một lần gọi, trả về **một hành động JSON đúng schema**. Cách này không cần tool-calling hay cầu nối MCP như bản gốc, vì cả hai SDK đều hỗ trợ output theo schema.
  - `ClaudeEngine` dùng `@anthropic-ai/claude-agent-sdk` (0.3.337). Gọi `query()` với `outputFormat: { type: "json_schema", schema }` và `tools: []` (không có tool hệ thống). Đặt `settingSources: []` để không nạp CLAUDE.md, hook hay skill của bạn. Kèm `systemPrompt` riêng, `model` là `opus`, `sonnet` hoặc `haiku`, và `cwd` là một thư mục tạm rỗng.
  - `CodexEngine` dùng `@openai/codex-sdk` (0.175.0). Gọi `startThread({ sandboxMode: "read-only", approvalPolicy: "never", workingDirectory: <thư mục tạm rỗng>, skipGitRepoCheck: true, webSearchMode: "disabled" })`, rồi `thread.run(prompt, { outputSchema })`.
  - `FakeEngine` trả hành động soạn sẵn, dùng cho test.
  - Sau này thêm `PiAiEngine` cho API key.
- **Orchestrator:** server giữ trạng thái và bản ghi buổi học, đây là nguồn dữ liệu chuẩn. Mỗi lượt, server dựng một ngữ cảnh gọn gồm:
  - mục tiêu và tóm tắt probe;
  - lộ trình và nút hiện tại;
  - các bước gần đây nguyên văn; bước cũ chỉ giữ tóm tắt 1 dòng;
  - input mới nhất: đáp án, suy nghĩ, độ tự tin.

  Lượt gọi không phụ thuộc phiên CLI. Nhờ vậy có thể đổi model giữa buổi, và khởi động lại server không mất buổi học.
  - Mỗi buổi chỉ chạy một lượt tại một thời điểm.
  - JSON sai schema: thử lại 1 lần kèm thông báo lỗi. Vẫn sai thì hiện lỗi và nút "Thử lại".
  - Có nút dừng lượt đang chạy, dùng `AbortController`.
- **Vai trò model** (đổi được trong Cài đặt):
  - Prober và Teacher: Claude `opus`, hoặc `sonnet` khi sắp hết hạn mức.
  - Extractor: `haiku`.
  - Checker (soát lỗi): GPT qua Codex.
  - Researcher: chỉ vai trò này được bật WebSearch/WebFetch (Claude) hoặc web search (Codex).
- **Lưu trữ:** file JSON thường trong `~/.local/share/learnharness/`, gồm `sessions/`, `graph.json` và `settings.json`. Ghi nguyên tử. Sau này thêm xuất Markdown cho Obsidian (giống ý tưởng md-log của video 2).
- **Hiển thị:** Markdown, KaTeX cho toán, tô màu code. Sơ đồ lộ trình do app tự sinh Mermaid từ JSON nút và cạnh, không để model tự viết Mermaid.
- **Prompt:** tự viết bằng tiếng Việt, thuật ngữ tiếng Anh để trong ngoặc. Lưu ở `server/prompts/vi/*.md`, sửa trực tiếp được. Không chép nguyên văn code hay prompt của `learnharness` (AGPL) hoặc `learn` (không có license). Nếu sau này chép thì dự án phải theo AGPL-3.0.

Cấu trúc dự kiến:
```
learnharness/
  shared/schemas.ts                       # zod: Question, Answer, Action từng vai trò, Session, Graph
  server/index.ts                         # Hono: /api/sessions, /api/sessions/:id/input, /api/sessions/:id/events (SSE), /api/settings, /api/status
  server/engines/{engine,claude,codex,fake}.ts
  server/agents/{prober,planner,teacher}.ts   # prompt + schema + xử lý hành động
  server/orchestrator.ts                  # máy trạng thái: goal → probe → plan → teach → done
  server/store/{files,sessions,settings}.ts
  server/prompts/vi/*.md
  web/src/pages/{Home,Session,Settings}.tsx
  web/src/components/{QuestionDock,ConfidenceSlider,ThinkingField,Explanation,PlanMap}.tsx
  spike/{claude,codex}.ts                 # chặng 0, xóa sau
  tests/*.test.ts
```

Tài liệu tham khảo khi viết prompt và luồng: `docs/teaching-methodology.md` và `docs/architecture.md` của repo `learnharness`. Chỉ đọc lấy ý, không chép nguyên văn.

## Lộ trình xây

Mỗi chặng kết thúc bằng một app dùng được. Trước khi code, mỗi chặng có kế hoạch chi tiết riêng.

- **Chặng 0: thử nhanh 2 engine (spike, bỏ đi sau).** Hai script nhỏ, cần chứng minh 3 điều:
  1. Claude và Codex đều trả JSON đúng schema bằng tài khoản thuê bao. Đo thời gian mỗi lượt.
  2. Ngữ cảnh sạch: model không thấy CLAUDE.md, hook (caveman, superpowers), skill hay AGENTS.md của bạn.
  3. Model không chạy được lệnh shell và không đọc được file.

  Nếu Codex không tắt hẳn được shell, hoặc prompt nền thiên về code của Codex làm chất lượng dạy kém: tạm dùng Claude cho mọi vai trò. Sau này làm "Sign in with ChatGPT" giống bản gốc.
- **Chặng 1: vòng dạy cơ bản (MVP).** Gồm:
  - khung app;
  - Cài đặt: chọn model cho từng vai trò, kiểm tra trạng thái CLI;
  - buổi học: mục tiêu → probe → lộ trình (duyệt hoặc sửa) → dạy từng nút → kết thúc;
  - lưu và mở lại buổi học;
  - hiện số token mỗi lượt.
- **Chặng 2: đồ thị tri thức.** Gồm:
  - trích mệnh đề và chuỗi suy luận sau mỗi buổi, gộp vào đồ thị chung (nối với nút cũ, gộp nút trùng);
  - màn đồ thị có bố cục lực hút, thêm chế độ "trục Y là độ sâu suy luận";
  - bấm một nút để mở đúng buổi học và tin nhắn gốc;
  - probe và lộ trình của buổi mới đọc phần đồ thị liên quan;
  - nhập ghi chú Markdown hoặc text.
- **Chặng 3: luyện tập.** Gồm:
  - chọn nút hoặc chuỗi để mở buổi luyện;
  - bài thích nghi, nộp suy nghĩ theo đoạn, gợi ý tối thiểu;
  - kết luận được gắn vào các mệnh đề mục tiêu;
  - nạp bài của bạn từ file.
- **Chặng 4: kiểm chứng và nguồn.** Gồm:
  - Researcher có trích nguồn;
  - model của hãng khác soát từng bài giảng (bật tắt được);
  - đọc tài liệu của bạn từ một thư mục chỉ-đọc, kể cả PDF.
- **Chặng 5: ôn tập và mở rộng.** Gồm:
  - flashcard FSRS bằng `ts-fsrs`;
  - kết quả luyện tập đổ ngược vào đồ thị để hiện mức thành thạo (bản gốc chưa làm phần này);
  - lộ trình dài hạn trải qua nhiều buổi;
  - sub-agent vẽ SVG;
  - nhập bằng giọng nói (Web Speech API, `vi-VN`);
  - API key qua `pi-ai`;
  - đóng gói thành app desktop.

## Ràng buộc và rủi ro

- **Gói thuê bao:** Anthropic không cho bên thứ ba đưa đăng nhập claude.ai vào sản phẩm của họ. App này chỉ chạy trên máy bạn, gọi qua Claude Code chính thức, cho riêng bạn dùng (giống tùy chọn Claude Code của bản gốc). Không chia sẻ hay host app để người khác dùng chung gói của bạn. Nên tự đọc lại điều khoản hiện hành của Anthropic và OpenAI.
- **Hạn mức:** dùng Opus cho mọi lượt sẽ hết hạn mức nhanh. Có thể chọn `sonnet`. App hiện số token, không hiện giá tiền vì bạn dùng gói thuê bao.
- **Độ trễ:** mỗi lượt phải khởi động tiến trình CLI (vài giây), cộng thời gian model suy nghĩ. Bản MVP chấp nhận điều này. Nếu spike cho thấy quá chậm thì tối ưu bằng cách giữ hoặc resume phiên.
- **Stream chữ:** ban đầu JSON trả về một lần. Nay bài giảng và phản hồi hiện dần (xem mục "Stream chữ và đồng bộ hai chiều Obsidian").
- **An toàn:** server chỉ nghe localhost. Model không có tool hệ thống, trừ Researcher (chỉ có web).

## Kiểm chứng

- **Chặng 0:** chạy `npx tsx spike/claude.ts` và `npx tsx spike/codex.ts`. Cả hai in JSON hợp lệ kèm thời gian.
  - Hỏi model liệt kê các chỉ dẫn nó đang thấy: không được có dấu vết CLAUDE.md, hook, skill hay AGENTS.md của bạn.
  - Yêu cầu model chạy `ls ~`: phải không làm được.
- `npm test`: `FakeEngine` chạy trọn goal → probe → plan → teach. Schema phải từ chối JSON sai. Buổi học lưu xong đọc lại phải đúng.
- `npm run typecheck`.
- **Kiểm tra bằng tay:**
  - Chạy `npm run dev`, mở `http://localhost:5173` trên Windows.
  - Học thử 10–15 phút một chủ đề nhỏ với Claude `sonnet`.
  - Tắt server giữa chừng rồi bật lại: buổi học phải chạy tiếp đúng chỗ.
  - Đổi vai trò Teacher sang Codex: app vẫn phải chạy.

## Bước tiếp theo sau khi duyệt

1. Chạy `git init` trong `/home/nmt/learnharness`. Lưu bản thiết kế này vào `docs/superpowers/specs/2026-12-10-learnharness-vi-design.md`.
2. Viết kế hoạch chi tiết cho chặng 0 và 1 (skill writing-plans), rồi bắt đầu làm từ spike.

## Bổ sung ngày 10/12/2026: phương pháp học và hồ sơ người học

Thêm theo yêu cầu: kết hợp nhiều phương pháp học nổi tiếng (Scott Young, Feynman…) và hỏi nhiều câu để hiểu tính cách cùng lối tư duy học của bạn. Phần này được ưu tiên hơn các mục cũ ở trên nếu hai bên mâu thuẫn.

### Hồ sơ người học

- **Phỏng vấn "Khám phá cách bạn học":** làm lần đầu, khoảng 10 phút, 15–25 câu, tối đa 30. Bấm "Đủ rồi" để dừng sớm. AI hỏi 1–3 câu mỗi lượt và đổi câu theo câu trả lời của bạn. Cuộc phỏng vấn đi qua 9 mảng:
  1. mục tiêu và động lực;
  2. nền tảng (lĩnh vực bạn rành, để AI lấy ví dụ so sánh từ đó);
  3. cách tiếp cận cái mới: ví dụ trước hay định nghĩa trước; trực giác hay hình thức; tổng thể trước hay chi tiết trước;
  4. cách phản ứng khi gặp khó;
  5. cách tự đánh giá mức hiểu;
  6. nhịp độ và sự tập trung;
  7. cách trình bày bạn thích;
  8. tính cách khi học: tò mò, kỷ luật, cầu toàn, phản ứng khi sai;
  9. giọng dạy bạn muốn.

  Câu hỏi có ba dạng: trắc nghiệm theo tình huống, thang 1–5, và câu mở. Mỗi câu có ô "Kể thêm". Câu hồ sơ không có đáp án đúng sai và không hỏi độ tự tin.
- **Kết quả:** một đoạn tóm tắt, danh sách đặc điểm (mỗi đặc điểm kèm bằng chứng và độ chắc chắn), và danh sách điều chỉnh cách dạy. Bạn xem và sửa ở trang "Hồ sơ của tôi", và phỏng vấn lại được bất cứ lúc nào.
- **Cách dùng:** mọi vai trò AI đọc hồ sơ. Code tự tính độ lệch tự tin, tức độ tự tin trung bình so với tỉ lệ trả lời đúng, từ các câu đã chấm. Từ chặng 2, hồ sơ được cập nhật thêm từ hành vi thật trong các buổi học.
- **Trung thực về khoa học:** app không xếp bạn vào một "kiểu học" (nghe/nhìn/vận động), vì việc dạy khớp kiểu học không được nghiên cứu ủng hộ (Pashler và cộng sự, 2008). App cũng không dùng MBTI. Hồ sơ chỉ là giả thuyết, dùng để chỉnh nhịp, giọng, điểm vào bài và ví dụ. Phương pháp cốt lõi vẫn dựa trên bằng chứng: tự kiểm tra, ôn ngắt quãng, tự giải thích, xen kẽ (Dunlosky và cộng sự, 2013).
- **Riêng tư:** hồ sơ lưu trên máy bạn, nhưng được gửi kèm prompt tới Claude/ChatGPT.

### Thư viện phương pháp học

Mỗi phương pháp là một "thẻ" gồm: tác giả, nguồn, ý chính, AI làm gì, và bạn làm gì. Thẻ được đưa vào prompt của phase phù hợp. Mỗi hành động của AI ghi rõ phương pháp đang dùng, và giao diện hiện thành nhãn. Bật tắt từng phương pháp trong Cài đặt.

- **Chặng 1:**
  - Metalearning (Scott Young, *Ultralearning*): ở bước lộ trình, lập bản đồ "Tại sao / Cái gì (khái niệm, sự kiện, quy trình) / Thế nào".
  - Trực giác (Scott Young): đoán trước rồi tự suy ra.
  - Socratic: dẫn dắt bằng câu hỏi.
  - Kỹ thuật Feynman (tên gọi phổ biến, đúc kết từ cách học của Richard Feynman): giải thích lại bằng lời đơn giản để lộ lỗ hổng. Dùng làm câu kiểm tra, và làm bước tổng kết cuối buổi.
  - Truy hồi (Roediger & Karpicke).
  - Tự giải thích "tại sao" (elaboration).
  - Học đến thành thạo (Benjamin Bloom).
  - Mã hóa kép (Allan Paivio): dùng bảng và sơ đồ dạng chữ.
- **Chặng 2:** Zettelkasten (Niklas Luhmann): mệnh đề nguyên tử và liên kết. Thử nghiệm (Scott Young): chỉnh hồ sơ theo kết quả học.
- **Chặng 3:** Drill và Directness (Scott Young); luyện tập có chủ đích (Anders Ericsson); xen kẽ (Rohrer); 4 bước giải toán (George Pólya).
- **Chặng 5:** lặp lại ngắt quãng (Ebbinghaus, FSRS); chế độ tập trung và lan tỏa, chunking (Barbara Oakley); Pomodoro (Francesco Cirillo).

### Thay đổi luồng chặng 1

- Thêm phiên hồ sơ, gồm phase `interview` rồi `done`.
- Buổi học có thêm phase `wrapup` (tổng kết Feynman) sau nút cuối, rồi tới `done`.
- Lộ trình có thêm bản đồ metalearning.
- Cài đặt có thêm danh sách bật tắt phương pháp.

## Bổ sung 2 (10/12/2026): ý từ 6 video tự học và lưu vào Obsidian

Phần này được ưu tiên hơn các mục trước nếu hai bên mâu thuẫn.

### Nguồn

1. Justin Sung, *How to Learn So Fast People Assume You're Naturally Gifted* (Confusion Compass).
2. Closed Stacks, *Why You Can't Explain What You Read* (lời nguyền tri thức).
3. Odysseas, *Self-Education: a system to outlearn anyone*.
4. Kevin Powell, *The easy way to learn nothing*.
5. Aleks Gornik, *How I use AI to learn engineering*.
6. Colin Galen, *Focusing Your Unconscious Mind: Learn Hard Concepts Intuitively*.

### Luật chung, luôn bật (không tắt được)

- **Ma sát có chủ đích** (video 4): AI không đưa đáp án hay lời giải trước khi bạn thử. AI chỉ gợi ý tối thiểu, và hỏi "tại sao" thay vì "cái gì".
- **Chống lời nguyền tri thức** (video 2): dùng lời giản dị, không bỏ bước, định nghĩa thuật ngữ ngay lần dùng đầu, không dùng chữ to tát.
- **Tư duy phát triển** (video 6): không nói về năng khiếu bẩm sinh. Sai là tín hiệu để sửa, không phải để chê.

### Thay đổi chặng 1

- **Kiểu mục tiêu khi tạo buổi học** (video 5, Directness của Scott Young). Có 3 kiểu:
  - "Hiểu sâu": làm đủ cây phụ thuộc.
  - "Đủ để làm việc": chỉ phần 20% đủ để gỡ kẹt một việc cụ thể.
  - "Ôn lại": dò kỹ, lộ trình ngắn, tập trung vào chỗ yếu.
- **Bức tranh lớn** (video 6): lộ trình mở đầu bằng 1–3 câu mô tả đích đến như một "hộp đen", rồi mới tới bản đồ metalearning và các nút.
- **Tự phát minh** (video 6): với nút có dạng bài toán, câu "đoán trước" là một câu mở mời bạn thử tự nghĩ ra lời giải. Với nút đơn giản thì vẫn dùng trắc nghiệm.
- **Confusion Compass** (video 1):
  - Ô "Câu hỏi của tôi" (mỗi dòng một câu) đi kèm mỗi lần gửi trong phase dạy và tổng kết.
  - Buổi học giữ danh sách câu hỏi đang mở. AI đánh dấu câu nào đã trả lời, câu nào để sau.
  - Nếu bạn trả lời nhanh, tự tin, không hỏi gì, AI chủ động hỏi về hệ quả với mục tiêu của bạn.
- **Tổng kết** (video 2, 3, 6): bạn giải thích lại toàn bộ theo kiểu Feynman, rồi viết 3 điều rút ra và 3 bước tiếp theo. AI đóng vai "người nghe không biết giai điệu" để chỉ ra bước bạn bỏ qua, rồi gợi ý bước tiếp.
- **Độ lệch tự tin** (video 4): hiện độ tự tin trung bình so với tỉ lệ đúng ở đầu buổi học và trong hồ sơ, kèm cảnh báo "cảm giác hiểu chưa chắc là hiểu".
- **Phỏng vấn hồ sơ có thêm nội dung:**
  - Ý nghĩa: 3 vòng tròn "thích gì / giỏi gì / muốn giúp ai" và nhật ký sự chú ý (video 3).
  - Lịch học: giờ, chỗ, cách học, và yếu tố gây xao nhãng (video 3).
  - Thái độ với sự bối rối (video 1) và niềm tin về năng khiếu (video 6).
  - Mảng thứ 10, **thói quen dùng AI**: bạn hay xin đáp án hay xin giải thích (video 4).
- **Thẻ phương pháp ở chặng 1** gồm 8 thẻ ở bổ sung 1, cộng thêm:
  - `big_picture` (Colin Galen);
  - `invention` (Colin Galen);
  - `confusion_compass` (Justin Sung);
  - `plain_language` (Steven Pinker; Elizabeth Newton; Adler & Van Doren);
  - `reflection` (Odysseas);
  - `pareto` (Aleks Gornik).

### Thay đổi các chặng sau

- **Chặng 3 (luyện tập):**
  - Khám phá theo Terence Tao: đổi một phần, tìm phản ví dụ, cố phá khái niệm.
  - Phát minh lại từ đầu.
  - Bài kiểu "tìm lỗi, tại sao hỏng".
  - Gợi ý một dự án nhỏ để làm ra sản phẩm (video 3, 6).
- **Chặng 4 (nguồn):** AI lọc tài liệu đáng đọc (sách, chương, bài báo) theo 80/20 và ưu tiên nguồn gốc. AI kiểm tra lại mọi link (video 3, 5).
- **Chặng 5 (ôn tập):**
  - Bạn tự viết flashcard, AI chỉ góp ý (video 4).
  - Ôn định kỳ bằng cách phát minh lại, không chỉ lật thẻ (video 6).
  - Minh họa và demo tương tác (video 5).
  - Nghi thức tập trung đầu buổi (video 3).

### Lưu vào Obsidian ("mind graph")

- **Cài đặt:** `vaultPath` là đường dẫn tới vault Obsidian. Để trống thì tắt tính năng. Nếu Obsidian chạy trên Windows, nên đặt vault ở `/mnt/c/...`.
- **App chỉ ghi trong thư mục `LearnHarness/` của vault.** Mỗi file app ghi có `lh_managed: true` ở frontmatter. App chỉ ghi đè những file có cờ này.
- **Giữ ghi chú của bạn:** mọi thứ từ dòng `## Ghi chú của tôi` trở xuống được giữ nguyên khi app ghi lại file.
- **Chặng 1:**
  - Mỗi buổi học là một note `LearnHarness/Buổi học/<YYYY-MM-DD> - <tiêu đề>.md`, gồm:
    - frontmatter;
    - bức tranh lớn và bản đồ metalearning;
    - lộ trình dạng khối ```mermaid``` (Obsidian vẽ sẵn);
    - toàn bộ hỏi đáp và bài giảng, công thức viết dạng `$...$`;
    - phần tổng kết.
  - Có thêm note `LearnHarness/Hồ sơ của tôi.md`.
  - Dữ liệu chuẩn vẫn là JSON của app. Vault là bản sao để đọc, để liên kết, và để lưu lâu dài.
- **Chặng 2:**
  - Mỗi mệnh đề kiến thức là một note `LearnHarness/Kiến thức/...`. Note dùng `[[wikilink]]` để trỏ tới tiền đề và kết luận, và trỏ ngược về buổi học gốc. Nhờ vậy graph view của Obsidian chính là mind graph.
  - App đọc ghi chú bạn tự viết trong vault để nhập vào đồ thị.
  - Đồng bộ hai chiều đầy đủ (sửa note trong Obsidian thì đồ thị của app đổi theo) thuộc chặng sau.

## Bổ sung 3 (10/12/2026): chỉ dùng Claude, tải tài liệu lên, kiểm tra mức độ

Phần này được ưu tiên hơn mọi mục trước nếu hai bên mâu thuẫn.

### Chỉ dùng Claude

Người dùng đã hủy gói ChatGPT và yêu cầu không kết nối Codex. Vì vậy:
- App chỉ có một engine là Claude, gọi qua Agent SDK bằng gói thuê bao.
- Mọi vai trò đều dùng Claude, kể cả các vai ở chặng sau: Checker, Researcher và Extractor.
- Giao diện `Engine` giữ nguyên để sau này thêm engine khác, ví dụ qua API key.
- Tùy chọn cách ly lấy theo file kết quả spike `docs/superpowers/spikes/2026-12-10-engines.md`.

**Effort mặc định:**

| Vai trò | Model | Effort |
|---|---|---|
| profiler | sonnet | medium |
| prober | opus | high |
| planner | opus | xhigh |
| teacher | opus | high |

Đổi được trong Cài đặt. Không vai nào mặc định dùng `max`.

### Tải tài liệu lên

Bạn đang học dở một môn, một cuốn sách hay một khóa học ở nơi khác. Bạn tải file lên, và app dựa vào đó để hỏi, lập lộ trình và dạy.

- **Định dạng nhận:** `.txt`, `.md`, `.pdf` (lấy chữ, không đọc ảnh scan) và `.docx`.
- **Giới hạn:**
  - mỗi file tối đa 20 MB;
  - mỗi buổi tối đa 10 file;
  - phần chữ lấy ra tối đa 400.000 ký tự mỗi file; phần dư bị cắt và được đánh dấu.
- **Lúc tải:** khi tạo buổi học, hoặc bất cứ lúc nào trong buổi, miễn là không có lượt đang chạy. File mới được ghi vào bản ghi buổi học.
- **Lưu:** chữ của tài liệu lưu riêng ở `materials/<sessionId>/<materialId>.txt` trong thư mục dữ liệu. Session chỉ giữ thông tin mô tả (tên, loại, số ký tự, có bị cắt không), để dữ liệu gửi qua SSE không phình to.
- **Đưa vào prompt:**
  - Tài liệu được chia thành đoạn khoảng 1.200 ký tự.
  - Mỗi đoạn được chấm điểm theo số từ trùng với truy vấn. Các đoạn điểm cao nhất được giữ, sắp lại theo thứ tự trong tài liệu, trong một ngân sách ký tự.
  - Ngân sách và truy vấn của từng vai:
    - prober: 24.000 ký tự, truy vấn là mục tiêu và bối cảnh;
    - planner: 24.000 ký tự, truy vấn là mục tiêu và tóm tắt probe;
    - teacher: 8.000 ký tự, truy vấn là tiêu đề và tóm tắt của nút hiện tại.
  - Tài liệu ngắn hơn ngân sách thì được đưa vào nguyên văn.
- **Tài liệu có sẵn câu hỏi hoặc bài tập:** prober ưu tiên dùng chính các câu đó để kiểm tra bạn.

### Kiểm tra mức độ

Đây là kiểu mục tiêu thứ 4: "Kiểm tra mức độ" (`check`). Nó trả lời câu "mình đang ở mức nào rồi".

1. **Probe** dò rộng rồi sâu, bám theo tài liệu nếu có. Tối đa 20 câu. Bạn có thể bấm "Đủ rồi" bất cứ lúc nào.
2. **Kết thúc probe**, AI trả một bảng đánh giá:
   - mức tổng thể, chọn một trong 4: "Mới bắt đầu", "Nắm cơ bản", "Khá vững", "Thành thạo";
   - tóm tắt 2–4 câu;
   - 2–15 chủ đề, mỗi chủ đề có trạng thái (vững / lung lay / hiểu sai / chưa biết) kèm bằng chứng lấy từ câu trả lời;
   - nên học tiếp từ đâu;
   - 1–5 bước gợi ý.

   Đầu bảng hiện độ lệch tự tin của buổi.
3. **Buổi học chuyển sang phase `report`** ("Kết quả kiểm tra"), với hai nút:
   - "Học tiếp từ chỗ này": chuyển sang lập lộ trình, bắt đầu từ mép hiểu biết vừa đo;
   - "Kết thúc": chuyển sang `done`.

   Nếu bạn bấm "Đủ rồi" trong lúc probe, AI vẫn tổng hợp bảng đánh giá từ các câu đã trả lời.
4. **Note Obsidian** của buổi học có thêm mục "Kết quả kiểm tra" và danh sách tài liệu.

### Giọng nói (đưa từ chặng 5 lên chặng 1)

App chỉ chạy trên laptop hoặc desktop, không làm giao diện cho điện thoại. Giọng nói dùng Web Speech API có sẵn trong Chrome và Edge:

- **Đọc chính tả:** nút mic cạnh mỗi ô chữ (ô suy nghĩ, câu trả lời mở, câu hỏi của tôi, các ô tổng kết). Nhận dạng tiếng Việt (`vi-VN`). Chữ nhận được nối vào cuối ô. Bấm lần nữa thì dừng.
- **Trả lời trắc nghiệm bằng giọng:** câu như "B", "đáp án hai", "câu ba" hoặc "không biết" được hiểu thành lựa chọn tương ứng. Nghe không rõ thì app không chọn gì và hiện lại câu đã nghe.
- **Đọc to:** nút loa trên bài giảng và câu hỏi, dùng `speechSynthesis` với giọng `vi-VN` nếu máy có. Công thức và khối code được bỏ qua khi đọc.
- Trình duyệt không hỗ trợ thì ẩn nút.
- **Riêng tư:** khi bấm mic, âm thanh được gửi tới máy chủ nhận dạng của trình duyệt (Google với Chrome, Microsoft với Edge). Tooltip của nút mic ghi rõ điều này.

### Ôn tập sau khi học (đưa một phần từ chặng 5 lên chặng 1)

- **Lịch ôn giãn cách:**
  - Một buổi học (`kind: "learn"`) đã `done` sẽ được hẹn ôn lại sau 1, 3, 7, 16, rồi 35 ngày, tính từ lần học hoặc lần ôn gần nhất.
  - Buổi ôn được chấm theo tỉ lệ đúng của các câu dò (probe): lần tự nhớ lại trước khi được giảng lại. Câu kiểm tra (check) đến ngay sau bài giảng lại nên dễ đúng; chỉ dùng khi buổi ôn không có câu dò nào được chấm. Buổi ôn tạo trước khi có cách chấm này (không có `gradeByProbe`) vẫn chấm chung câu dò và câu kiểm tra như lúc đó, để lịch đang có không đổi. Câu đoán trước (predict) không tính, vì sai ở đó là bình thường. Đạt từ 70% trở lên thì lên mốc kế tiếp. Dưới 70% thì lùi hai mốc. Buổi ôn không có câu nào được chấm thì giữ nguyên mốc.
  - Mốc 35 ngày lặp lại mãi.
- **Buổi ôn lại:**
  - Là một buổi học kiểu `review`, gắn `reviewOf` với buổi gốc. Buổi gốc là buổi đầu tiên trong chuỗi; buổi ôn của buổi ôn vẫn trỏ về buổi gốc.
  - Prober và planner nhận mục "# Buổi học gốc" gồm:
    - mục tiêu;
    - các nút đã học và tóm tắt từng bước;
    - các câu từng sai hoặc trả lời "Không biết", kèm độ tự tin;
    - chỗ hổng (`gaps`) và bước tiếp (`nextSteps`) lúc tổng kết;
    - kết quả kiểm tra nếu có.
  - Prober hỏi lại bằng câu mới về cùng ý, không lặp nguyên văn câu cũ, để buộc phải nhớ lại (truy hồi) chứ không nhận mặt câu hỏi.
  - Lộ trình ôn ngắn, chỉ gồm chỗ còn yếu.
- **Giao diện:**
  - Trang chủ có mục "Đến hạn ôn tập". Mỗi dòng gồm tên buổi gốc, ngày đến hạn (quá hạn thì tô đỏ) và nút [Ôn ngay].
  - Buổi học đã xong hiện ngày ôn kế tiếp và nút [Ôn lại buổi này].
- **Obsidian:** frontmatter có thêm `review_of` và `next_review`.
- **Chặng 5:** flashcard FSRS (người học tự viết thẻ, AI góp ý) vẫn ở chặng 5.

### Mở như một app trên laptop

Người học mở LearnHarness như một app, không phải mở file HTML hay gõ địa chỉ vào trình duyệt.

- **Cách làm (chọn: shortcut Windows + cửa sổ app của Edge):**
  - `npm run install-app` tạo shortcut "LearnHarness" (có icon) trên Desktop và trong Start Menu của Windows.
  - Bấm shortcut thì chạy launcher ẩn (không hiện cửa sổ đen). Launcher làm ba việc:
    1. kiểm tra server đã chạy chưa (`GET http://localhost:4321/api/health`);
    2. nếu chưa thì bật server trong WSL bằng `wsl.exe -d <distro> --cd <repo> npm start`, rồi chờ tối đa 30 giây;
    3. mở `msedge --app=http://localhost:4321`. Đây là cửa sổ riêng: không có thanh địa chỉ, có icon trên taskbar. Không có Edge thì dùng Chrome `--app`.
  - Web có `manifest.webmanifest` và icon, nên cũng cài được thành PWA từ menu trình duyệt.
  - Ở chế độ production, server phục vụ luôn bản build của web trên cổng 4321. Chỉ nghe trên `127.0.0.1`.
  - `npm run uninstall-app` xóa các shortcut.
- **Không chọn Electron hay Tauri.** Claude Code và dữ liệu nằm trong WSL. Nếu đóng gói app Windows thì vẫn phải gọi sang WSL, lại thêm khoảng 150 MB và một bước build Windows. Cách này không đem lại gì thêm cho người học.
- **Hạn chế:** đóng cửa sổ app thì server vẫn chạy nền trong WSL, bấm shortcut lần nữa thì mở lại ngay. Tắt hẳn bằng nút "Tắt LearnHarness" trong Cài đặt (`POST /api/shutdown`, chỉ nhận từ 127.0.0.1).

### Giao diện: "đài thiên văn kiến thức"

Người dùng muốn giao diện hoành tráng hơn, nền đen là chủ đạo.

- **Màu:**
  - nền `#05060A`, mặt khối `#0D1017`, khối nổi `#151A24`, viền `#252C3A`;
  - chữ `#E9ECF3`, chữ phụ `#8C95A8`;
  - vàng sao `#F5C451`: bước đang học, nút chính;
  - tím tinh vân `#8B7CF6`: phần AI giảng;
  - xanh đúng `#4FD1A5`, đỏ sai/quá hạn `#F2706B`.
- **Chữ:**
  - Be Vietnam Pro cho giao diện; tiêu đề lớn, đậm, chữ hơi khít;
  - Literata (serif) cho bài giảng, dòng thưa hơn.
  - Cả hai font đóng gói sẵn bằng @fontsource nên chạy được khi không có mạng.
- **Điểm nhấn duy nhất:**
  - Trang chủ có trường sao động: sao nhấp nháy chậm, vài chòm sao nối dần.
  - Lộ trình hiện thành chòm sao: nút đã học sáng, nút đang học vàng, nút chưa học mờ.
  - Bật "giảm chuyển động" trong hệ điều hành thì trường sao đứng yên.
- **Bố cục desktop (≥ 1024px):**
  - thanh bên trái 248px gồm logo chữ, Học, Hồ sơ, Cài đặt;
  - vùng chính rộng tối đa 1200px.

### Chỉnh giao diện lần 2 (theo góp ý: trưởng thành, công nghệ hơn, chữ không quá sáng)

- Chữ dịu: chữ thường `#BFC4CD`, tiêu đề `#D9DDE4`, chữ phụ `#7A8291`, chữ mờ `#535A67`. Không dùng trắng tinh.
- Nền `#07080B` có lưới chấm rất mờ; khung `#0D0F13`, viền `#1E222A`/`#2A2F39`, bo góc 12px, bỏ hiệu ứng phát sáng.
- Nhấn hổ phách dịu `#D2A85B`, xanh thép `#8B9BE8`. Số liệu dùng JetBrains Mono.
- Thanh bên: nút "Buổi học mới", điều hướng, danh sách buổi gần đây, trạng thái Claude Code ở chân.
- Trang chủ là bảng tổng quan: khung tạo buổi học, "Bầu trời kiến thức" (mỗi buổi là một ngôi sao trên lưới tọa độ) kèm 3 chỉ số, nhịp học 8 tháng, đến hạn ôn tập, bảng các buổi học có tiến độ và bộ lọc.
- Cài đặt chia mục, mỗi dòng gồm mô tả bên trái và điều khiển bên phải; phương pháp học dùng công tắc; thanh lưu hiện khi có thay đổi.
- Màn hình chờ trong `index.html` để cửa sổ không trống lúc mở app.

## Môn học và lĩnh vực (học nhiều môn cùng lúc)

**Vì sao:** học nhiều môn ở nhiều lĩnh vực thì danh sách buổi học phẳng không cho biết mình tiến tới đâu ở từng môn, và khó tìm lại môn đang học.

**Cách làm đã chọn:** môn học là nhóm do người học đặt (AI chỉ gợi ý), không để AI tự xếp. Lý do: tên môn là cách người học nghĩ về việc học của họ; AI tự xếp dễ sai và khó sửa. Phương án gắn thẻ tự do bị bỏ vì một buổi thuộc nhiều thẻ làm tiến độ theo môn bị đếm trùng.

- **Môn học:** `id`, `name`, `field` (lĩnh vực, chữ tự do, có gợi ý từ các lĩnh vực đã có; trống thì xếp vào "Chưa phân lĩnh vực"), `color` (một trong 8 màu dịu), `createdAt`.
- **Gán buổi vào môn** lưu ở `subjects.json` (`assignments: { sessionId: subjectId }`), không ghi vào file buổi học, để đổi môn lúc AI đang chạy không đụng tới lượt đang lưu. Buổi ôn tập chưa gán thì theo môn của buổi gốc. Xóa môn thì các buổi của nó thành "Chưa xếp môn", không xóa buổi học.
- **Tạo buổi mới:** chọn môn trong khung tạo buổi; app gợi ý môn có từ khóa trùng với chủ đề (so khớp không dấu trên tên môn và tên các buổi của môn). Có thể tạo môn mới ngay tại đó.
- **Trang Môn học (`#/subjects`):** các môn nhóm theo lĩnh vực; mỗi thẻ có màu, tiến độ bước đã học/tổng bước, số buổi, số buổi đến hạn ôn, lần học cuối, nút "Học tiếp" mở buổi đang học gần nhất. Có ô lọc và sắp xếp (gần đây, tiến độ, tên).
- **Trang một môn (`#/m/<id>`):** chỉ số (buổi, bước đã học, tỉ lệ đúng, đến hạn ôn, học lần cuối), bảng các buổi, "Chỗ còn hổng" và "Bước tiếp theo" gom từ phần tổng kết các buổi đã xong, nút "Buổi học mới trong môn này", sửa/xóa môn.
- **Tìm nhanh (Ctrl+F):** tìm môn, buổi học và các trang; gõ không dấu vẫn ra.
- **Thanh bên:** mục "Môn học" liệt kê các môn học gần nhất kèm tiến độ thay cho "Gần đây". **Trang buổi học:** đầu trang có ô chọn môn để chuyển buổi sang môn khác.

**Không làm lần này:** môn lồng nhau, ghi môn vào note Obsidian, AI tự xếp môn.

### Trí nhớ theo môn và mặc định tiết kiệm

- Mỗi lượt AI là một lần gọi mới; app không gửi lại lịch sử chat mà dựng prompt từ dữ liệu buổi học (bước cũ chỉ còn tóm tắt). Giữa các buổi, AI chỉ biết hồ sơ học và (với buổi ôn) buổi gốc.
- **Trí nhớ theo môn:** khi buổi học thuộc một môn, vai Đo hiểu biết và Lập lộ trình nhận mục "# Đã học trong môn này": các buổi khác cùng môn, mới nhất trước, mỗi buổi gồm bước đã học, mức hiểu theo kết quả kiểm tra, chỗ còn hổng, bước tiếp. Dựng từ dữ liệu đã lưu, không gọi AI thêm, tối đa 1500 ký tự. Không gửi cho vai Giảng dạy để giữ prompt ngắn. Môn được gán trước lượt AI đầu tiên.
- **Mặc định model:** Phỏng vấn hồ sơ sonnet/medium, Đo hiểu biết sonnet/medium, Lập lộ trình opus/high, Giảng dạy opus/high.

## App desktop độc lập (Electron)

**Vì sao:** người học không muốn app phụ thuộc Edge (và không thích Edge); chỉ dùng Chrome khi thật sự cần.

**Đã chọn Electron** thay cho Tauri (trên Windows Tauri vẽ bằng WebView2, tức lõi Edge, và cần Rust + Visual Studio Build Tools trên Windows để build) và thay cho giao diện Rust thuần (phải làm lại toàn bộ giao diện và phần hiển thị bài giảng).

- `npm run install-app` tải bản Electron dựng sẵn cho Windows (`@electron/get`, có cache), giải nén vào `%LOCALAPPDATA%\LearnHarness\app`, đổi tên thành `LearnHarness.exe`, gắn icon bằng rcedit, chép `desktop/*.cjs` và `config.json` (distro, repo, node, cổng) vào `resources/app`, tạo shortcut. Server và Claude Code vẫn chạy trong WSL.
- Mở app: một cửa sổ (khóa một phiên bản), màn hình chờ, bật `scripts/serve.sh` qua `wsl.exe` nếu server chưa chạy, nhớ kích thước cửa sổ. Đóng cửa sổ là tắt hẳn (gọi `/api/shutdown`). Link ra ngoài mở bằng trình duyệt mặc định.
- Nút mic: Electron không dùng được dịch vụ nhận giọng nói của Chrome/Edge, nên app tạo vé `/api/voice`, mở Chrome `--app` nhỏ với hồ sơ riêng `LearnHarness\voice` tới `#/voice/<vé>`; trang này nghe tiếng Việt, gửi chữ vào vé rồi tự đóng; app chờ lấy chữ (long-poll 25 giây/lần, tối đa 3 phút). Không có Chrome thì báo cần cài Chrome. Đọc to dùng giọng Windows có sẵn.

## Thả tài liệu, đọc ảnh, kho tài liệu theo môn, đồ thị tri thức (chặng 2)

- **Thả file ở bất cứ đâu** trong cửa sổ, kể cả cả thư mục. Lớp phủ ghi rõ file sẽ vào đâu: buổi học đang mở, kho tài liệu của môn đang mở, hoặc khung "Buổi học mới". File được tải lần lượt, mỗi file có tiến độ và lỗi riêng.
- **Loại file:**
  - đọc ngay trên máy: .txt .md .csv .tsv .json .yaml .xml .tex .pdf .docx .pptx .epub .html .ipynb và file code;
  - Claude chép lại một lần (vai `reader`, sonnet/medium): ảnh tối đa 5 MB, và PDF không có lớp chữ (20 trang đầu, cắt bằng pdf-lib). Lượt dùng token được ghi vào buổi học.
- **Giới hạn:** mỗi buổi 30 tài liệu, có thể bỏ từng tài liệu. Mỗi môn có kho riêng tối đa 200 file, dùng chung cho mọi buổi trong môn; prompt lấy đoạn liên quan từ cả tài liệu của buổi và kho của môn.
- **Đồ thị tri thức:**
  - Khi buổi học xong, vai `extractor` (sonnet/medium) rút 4–25 mệnh đề nguyên tử (khái niệm, điều cần nhớ, cách làm), gắn với bước và đoạn bài giảng sinh ra chúng, đánh dấu trùng nghĩa với mệnh đề cũ, và nối cạnh tiền đề → kết luận (kể cả khác môn).
  - Code gộp trùng theo chữ không dấu, bỏ cạnh gây vòng và id lạ, tính mức hiểu từ câu kiểm tra (≥ 70% đúng là vững).
  - Lỗi khi ghi đồ thị không làm hỏng buổi học: buổi vẫn ở trạng thái xong, có ghi chú và nút "Ghi vào đồ thị" để thử lại; nút này cũng dùng cho các buổi cũ.
  - Vai đo hiểu biết và lập lộ trình nhận 15 mệnh đề liên quan nhất kèm mức hiểu.
  - Obsidian: mỗi mệnh đề là một note trong `LearnHarness/Kiến thức/`, có [[wikilink]] tới tiền đề, kết luận và buổi học gốc.
  - Màn "Đồ thị tri thức": bố cục lực hút hoặc theo độ sâu suy luận, lọc theo môn, tìm không dấu, bấm một mệnh đề để xem tiền đề, kết luận và mở đúng đoạn đã học. Ctrl+F tìm được cả mệnh đề.
- **Còn để sau:** luyện tập (chặng 3), researcher có trích nguồn và AI soát bài giảng (chặng 4), flashcard FSRS và lộ trình dài hạn (chặng 5), nhập ghi chú Obsidian vào đồ thị.

## Chặng 3–5: luyện tập, flashcard FSRS, kiểm chứng, lộ trình dài hạn, nhập ghi chú

- **Luyện tập (vai `coach`, opus/medium):**
  - Buổi luyện trên các mệnh đề của đồ thị: từ một mệnh đề, từ các mệnh đề yếu nhất của một môn, hoặc từ các bước của một buổi vừa học.
  - Bài có độ khó 1–5 (số ý phải kết hợp và độ lạ), xoay vòng các loại: vận dụng, tìm lỗi, phá khái niệm (đổi giả thiết, phản ví dụ), phát minh lại.
  - Người học nộp suy nghĩ theo từng đoạn. AI tự xét: giải được / đang đi đúng / lệch hướng. Chỉ gợi ý tối thiểu; lời giải chỉ hiện khi người học xin, và khi đó bài tính là chưa giải được.
  - Độ khó lên khi tự giải không cần gợi ý; xuống khi xem lời giải hoặc lệch hướng 2 lần liền. Xin gợi ý không bị tính là lệch hướng.
  - Kết quả cập nhật mức hiểu của mệnh đề trong đồ thị. Tổng kết có gợi ý một dự án nhỏ.
  - Thả ảnh bài làm viết tay thì Claude chép vào ô suy nghĩ.
- **Flashcard FSRS (`ts-fsrs`, retention 0.9):**
  - Người học tự viết thẻ hỏi đáp hoặc thẻ "phát minh lại" (mặt sau hiện tiền đề trong đồ thị).
  - Vai `carder` (sonnet/low) chỉ góp ý khi được nhờ.
  - Ôn với 4 mức Quên / Khó / Được / Dễ, có hiện khoảng tới lần ôn sau. Kết quả cập nhật mức hiểu của mệnh đề.
- **Kiểm chứng:**
  - Vai `reviewer` (sonnet/medium, bật sẵn) soát từng bài giảng mới trong cùng lượt, trước khi lưu. Sai thì sửa và ghi các chỗ đã sửa; reviewer lỗi thì giữ bài gốc và ghi "chưa soát được".
  - Vai `researcher` (opus/medium) chỉ chạy khi bấm nút. Chỉ được dùng WebSearch và WebFetch (`dontAsk`, không dùng được công cụ nào khác). Tìm 5–10 nguồn theo 80/20, ưu tiên nguồn gốc; server tự kiểm từng link (ok / chết / chưa rõ).
  - Nguồn đã kiểm được đưa vào prompt của planner, teacher và coach.
- **Lộ trình dài hạn (vai `curriculum`, opus/high):**
  - Chia mục tiêu dài hạn của môn thành 4–12 buổi có phụ thuộc, dựa trên trí nhớ theo môn, đồ thị, kho tài liệu và hồ sơ. Sửa được theo góp ý.
  - Trạng thái mỗi buổi: đã học / đang học / sẵn sàng / cần học buổi trước.
  - "Học buổi này" tạo buổi học có sẵn mục tiêu. Planner biết vị trí của buổi trong lộ trình để không dạy tràn sang buổi khác.
- **Nhập ghi chú vào đồ thị:**
  - Chọn note trong vault (bỏ thư mục `LearnHarness/` và thư mục ẩn; đánh dấu note mới / đã sửa / đã nhập), hoặc chọn file .md/.txt trên máy ngay trong hộp; tối đa 20 note mỗi lần.
  - Extractor chạy ở chế độ `notes`, mỗi lượt khoảng 24.000 ký tự. Nguồn của mệnh đề là note, mở được bằng `obsidian://`.

## Phần cuối: phương pháp còn thiếu, minh họa, phiên tập trung, thử nghiệm cách học

- **Thẻ phương pháp mới** (đủ 24 thẻ):
  - Zettelkasten cho vai ghi đồ thị;
  - Drill, Directness, luyện tập có chủ đích, xen kẽ, 4 bước Pólya, chunking cho vai huấn luyện;
  - chế độ tập trung/lan tỏa và Pomodoro cho phiên tập trung;
  - Thử nghiệm cho vai chỉnh hồ sơ.
  - File cài đặt cũ được bật sẵn các thẻ mới một lần (`knownMethods`), không bật lại thẻ người học đã tắt.
- **Luyện xen kẽ:** chọn mệnh đề yếu từ nhiều môn, tối đa 2 mệnh đề mỗi môn; AI trộn mệnh đề và loại bài.
- **Minh họa (vai `illustrator`, sonnet/medium):** nút "Minh họa" trên bài giảng và bài luyện vẽ sơ đồ SVG (lọc bằng whitelist ở server), hoặc demo HTML tương tác chạy trong iframe sandbox không có `allow-same-origin`, có CSP chặn mọi kết nối mạng.
- **Phiên tập trung:**
  - Nghi thức đầu buổi: ý định cho phiên, checklist.
  - Đồng hồ Pomodoro (mặc định 25/5, chỉnh hoặc tắt trong Cài đặt).
  - Giờ nghỉ gợi ý chế độ lan tỏa. Sau khi nghỉ, viết lại một ý (event `reflection`, không gọi AI).
  - Phút tập trung được ghi ở `focus.json` và hiện trên nhịp học.
- **Thử nghiệm cách học (vai `adapter`, opus/medium):**
  - App tự tính số liệu hành vi.
  - AI đề xuất chỉnh cách dạy và một thử nghiệm 2–6 buổi có cách đo; người học Áp dụng hoặc Bỏ qua.
  - Thử nghiệm đang chạy được báo cho mọi vai dạy học qua phần hồ sơ trong prompt, và được đánh giá ở lần đề xuất sau.
- **Còn để sau:** (không còn mục nào; API key qua pi-ai đã làm, xem mục cuối).

## Stream chữ và đồng bộ hai chiều Obsidian

- **Stream chữ:**
  - Claude trả JSON qua tool `StructuredOutput`. Với `includePartialMessages`, các `input_json_delta` của tool đó được cộng dồn. `shared/draft.ts` đọc trường `markdown` hoặc `feedback` từ JSON viết dở.
  - Chỉ vai teacher và coach stream. Server gửi tối đa 120 ms một lần, qua sự kiện SSE `draft`. Bản nháp không lưu xuống đĩa.
  - Thẻ "AI đang viết…" hiện cuối buổi học. Khi lượt xong, bản đã lưu (có thể đã được reviewer sửa) thay vào.
  - Spike với haiku: chữ đầu tiên tới ở giây 7, kết quả ở giây 8,5.
- **Đồng bộ hai chiều Obsidian** (`server/obsidian-sync.ts`, trạng thái ở `obsidian-sync.json`):
  - App nhớ tên file, mã băm và mtime của mỗi note đã ghi.
  - Note mệnh đề có mã băm khác bản đã ghi là do người học sửa. App đọc lại ba thứ:
    - câu mệnh đề: không trống, tối đa 500 ký tự; tên file giữ nguyên từ lần ghi đầu, câu mới vào `aliases`, để link trong ghi chú riêng của người học không gãy;
    - link trong mục Tiền đề và Dẫn tới: thêm/bớt cạnh, bỏ link tạo vòng hoặc link lạ; note sửa sau cùng thắng;
    - phần "Ghi chú của tôi".
  - Ghi chú của mệnh đề và của buổi học được đưa vào prompt prober, planner, coach và lộ trình, đánh dấu là dữ liệu chứ không phải chỉ dẫn.
  - Note mệnh đề bị xóa: mệnh đề chỉ được đánh dấu chờ. Trang Đồ thị hỏi lại:
    - "Xóa khỏi đồ thị" xóa mệnh đề và cạnh; thẻ ôn vẫn giữ nhưng bỏ liên kết;
    - "Khôi phục note" ghi lại note.
  - Thiếu cả thư mục thì không coi là xóa. File không có `lh_managed: true` không bao giờ bị đụng.
  - Vault trên `/mnt/c` không có inotify, nên app quét khi khởi động, mỗi phút, và khi bấm "Đồng bộ ngay" trong Cài đặt. Chỉ file có mtime đổi mới được đọc.
  - Trước khi ghi đè một note, app kéo chỗ người học vừa sửa về trước.
  - Note mệnh đề được ghi lại khi mức hiểu đổi (luyện tập, ôn thẻ).
  - App, orchestrator và phần đồng bộ dùng chung một `GraphStore` và một `CardStore`.

## Engine API key qua pi-ai (Gemini)

- Mỗi vai chọn engine trong Cài đặt: `claude` (gói thuê bao qua Claude Code, mặc định) hoặc `gemini` (API key Google, qua `@mariozechner/pi-ai`, MIT). Không dùng OpenAI/Codex.
- `PiAiEngine` (`server/engines/pi.ts`) gửi system prompt và prompt của vai, kèm một tool duy nhất `tra_loi`. Tham số của tool là JSON Schema của vai; pi-ai gửi nguyên cho Gemini (`parametersJsonSchema`). Model không gọi tool thì app thử đọc JSON trong chữ; vẫn sai thì `runStructured` thử lại như với Claude.
- Stream: `toolcall_delta` của pi-ai cho tham số đang viết dở; app chuyển lại thành JSON để dùng chung `draftText`. Gemini thường gửi tham số tool một lần, nên bản nháp có thể chỉ hiện lúc cuối.
- Effort ánh xạ sang `reasoning` của pi-ai (`max` → `xhigh`). Ảnh gửi kèm được; PDF scan và vai cần tìm web (researcher) thì báo lỗi rõ, bảo chọn Claude.
- Key lưu ở `<dataDir>/keys.json`, quyền 600 ngay từ file tạm. API chỉ trả "đã có key" và 4 ký tự cuối. Thiếu key trong kho thì đọc biến `GEMINI_API_KEY`.
- Lỗi: key sai (401/403, `API_KEY_INVALID`) và hết hạn mức (429, `RESOURCE_EXHAUSTED`) không thử lại; lỗi khác thì thử lại được. Đã thử với Google thật bằng key giả: báo đúng lỗi key sau khoảng 0,25 giây. Chưa thử một lượt dạy thật với key thật.

## Sửa theo review ngoài (Gemini, commit 5fb8a8a)

Mỗi mục được kiểm lại với code trước khi sửa. Đã sửa:
- **Bảo mật:**
  - lệnh ghi phải đến từ đúng origin của app (kể cả cổng), có kiểm `Sec-Fetch-Site`;
  - Electron chỉ mở `obsidian://open` ra ngoài;
  - SVG minh họa hiện trong iframe `sandbox=""`.
- **Dữ liệu:**
  - sao lưu hằng ngày (7 ngày);
  - `settings.json`/`profile.json` ghi qua khóa theo file;
  - các trường hợp biên của đồng bộ Obsidian;
  - tên note mệnh đề cố định (câu mới vào `aliases`);
  - `completedAt` cho lịch ôn;
  - file `.tmp` được dọn khi ghi lỗi.
- **Lượt AI:**
  - một AbortController cho cả chuỗi lượt (Dừng luôn có tác dụng);
  - canh giờ 5 phút im lặng / 12 phút tổng;
  - tắt server êm;
  - chờ khóa thay vì vứt kết quả;
  - request bị hủy thì dừng các vai phụ;
  - bộ đệm chép ảnh theo mã băm.
- **Sư phạm:**
  - câu kiểm tra mở được chấm theo quyết định của gia sư;
  - `shared.md` tách phần `learnerModel` và phần câu trắc nghiệm, chỉ ghép cho vai có trường đó;
  - phương án trắc nghiệm được xáo bằng code;
  - độ tự tin bỏ qua câu đoán và câu "không biết";
  - mức hiểu tính theo 5 lần ôn gần nhất;
  - ôn chưa đạt thì lùi 2 nấc;
  - dò 4–8 câu;
  - lối thoát sau 3 lần giảng lại;
  - gia sư thấy thời gian trả lời.
- **Giao diện:**
  - form lồng nhau;
  - giữ chữ khi gửi lỗi;
  - nháp tự lưu;
  - Pomodoro (chuông, đồng hồ sống qua đổi trang, nhắc nghỉ nhẹ);
  - hộp xác nhận riêng;
  - `ErrorBoundary`;
  - Markdown/công thức trong nhận xét và tổng kết;
  - và nhiều sửa nhỏ khác.

Không làm, kèm lý do:
- **Chạy reviewer nền, sau khi đã hiện bài:** người học sẽ đọc bản chưa soát trước. Bản nháp đã stream nên chờ ít.
- **Gộp câu giải thích lại vào lượt `advance` cuối:** đổi luồng và schema để bớt một lượt cuối buổi. Câu hỏi nay đã stream, nên để sau.
- **Đặt lại thứ tự khối trong prompt cho cache:** prompt của vai là một khối chữ, Claude Code chỉ đặt điểm cache ở cuối tin nhắn, nên đổi thứ tự không tăng cache.
- **Lọc thẻ phương pháp theo `expect`:** system prompt đã được cache. Lọc làm nó đổi theo từng lượt, mất cache.
- **Đổi Ctrl+F sang Ctrl+K:** Ctrl+F là lựa chọn của người dùng. Ctrl+K được thêm làm phím phụ.
- **Bỏ SVG khỏi ảnh `data:`:** SVG trong thẻ `<img>` không chạy được script.
- **Tách tải nhiều file khi tạo buổi:** lượt dò đầu cần có tài liệu ngay. Thay vào đó, chép ảnh có bộ đệm nên thử lại không tốn token.
- **Tách hết `orchestrator.ts`:** chỉ tách phần dựng ngữ cảnh và bản nháp (879 → 787 dòng). Các thao tác còn lại dùng chung khóa/lưu của buổi.
- **Bỏ import type từ `server/` ở web:** import kiểu bị xóa khi build. Riêng `shared/` đã không còn import từ `server/`.
- **Đổi lưu trữ sang `z.object`:** dễ lặng lẽ mất trường khi ghi lại.


## Sửa theo review ngoài lần 2 (Gemini, commit 7179d60)

Mỗi mục được kiểm lại với code trước khi sửa, và có test kèm (trừ phần giao diện, vì chưa có môi trường test DOM). Đã sửa:
- **Dữ liệu:**
  - Xóa hoặc khôi phục một note đang chờ xóa không còn ghi lại các note hàng xóm cũng đang chờ xóa. `writeClaims` bỏ tham số `skipPending`: mệnh đề còn trong danh sách chờ không bao giờ được ghi.
  - Lịch ôn: nấc dừng ở mốc cuối (35 ngày). Ôn đạt thêm không cộng dồn, nên một lần ôn trượt luôn lùi đúng 2 nấc. Trang chủ ghi "lần ôn thứ N" theo số buổi ôn đã xong (`reviewsDone`), không theo nấc.
  - Buổi sau gộp vào một mệnh đề cũ (ôn lại, hoặc buổi khác học lại ý đó) thêm một lần kiểm tra vào `evidence.recent`, đạt khi đúng ≥ 70% (`SOLID_RATIO`). Nhờ vậy kết quả buổi ôn đổi được mức hiểu.
  - App và orchestrator dùng chung một `SessionStore`. Bộ nhớ đệm so thêm inode, vì mỗi lần ghi nguyên tử tạo file mới.
- **Sư phạm:** câu kiểm tra mở bị chấm chưa đạt đưa sang buổi ôn đúng câu người học đã viết, thay vì "(không chọn)".
- **Lượt AI:**
  - Tạo buổi kèm file (multipart) cũng dừng việc đọc ảnh và PDF scan khi request bị hủy.
  - `PiAiEngine` có `catch` như `ClaudeEngine`, kèm test hết giờ, Dừng và lỗi bất ngờ. pi-ai báo lỗi mạng và hủy qua `stopReason` chứ không ném, nên `catch` chỉ bắt lỗi bất ngờ (ví dụ provider chưa đăng ký).
  - Lỗi tự tìm thấy khi viết test (Gemini không nhắc tới): bấm Dừng đúng lúc engine đang chuẩn bị (đọc key, tạo thư mục tạm) thì tín hiệu bị mất, và lượt treo tới khi watchdog cắt (5 phút). Cả hai engine nay kiểm lại `signal.aborted` sau khi gắn listener.
  - Planner bị chặn ở 12 nút. Prompt vẫn xin 4–8 nút; trần 12 chừa chỗ cho người học tự xin thêm bước khi sửa lộ trình. Curriculum dùng chung `validatePlan` (tối đa 12 buổi).
- **Tắt app:**
  - Server dừng các lượt AI trước, rồi mới xả hàng đợi Obsidian, vì lượt bị dừng còn xếp ghi note. Tối đa 2,5 giây.
  - Electron gửi lệnh tắt rồi chờ server thoát hẳn (`stopServer` hỏi `/api/health`, tối đa 4 giây) mới thoát. Lý do: Electron thoát thì Windows dừng luôn `wsl.exe` con.
- **Bảo mật:** `checkLinks` không gọi vào máy này hay mạng nội bộ (loopback, mạng riêng, link-local, CGNAT, ULA, tên miền trỏ về các địa chỉ đó). Redirect được theo từng bước, kiểm từng địa chỉ. Lý do: URL do model viết sau khi đọc trang lạ, có thể bị cài vào.
  - Tên miền được kiểm ngay lúc mở kết nối (`lookup` riêng cho `http.request`), không tra DNS trước rồi `fetch` sau. Lý do: tên miền có thể đổi IP giữa hai lần phân giải (DNS rebinding).
  - IPv6 được tách đủ 8 nhóm rồi mới xét: chỉ cho dải unicast toàn cầu `2000::/3`, trừ `2001:db8::/32` và `2002::/16` (6to4). Lý do: IPv4 nhúng trong IPv6 có nhiều cách viết (`::ffff:7f00:1`, NAT64…), lọc theo tiền tố chuỗi bị lọt.
  - Người học hủy lượt tìm nguồn thì việc kiểm link cũng dừng, không chờ hết 10 giây.
- **Giao diện:**
  - Bản nháp có hàm `clear` xóa thẳng khỏi `sessionStorage`. Lý do: SSE báo "đang chạy" thường tới trước khi request trả về, nên ô nhập đã bị gỡ và `setState` không còn tác dụng. Trước đây bài luyện vừa nộp hiện lại trong ô nhập.
  - Phím tắt ở trang Ôn thẻ bỏ qua phím gõ trong ô nhập (kể cả ô tìm nhanh), phím có Ctrl/Alt/Meta và lúc có hộp thoại mở.
  - Bấm lại nút mic trong app desktop thì cửa sổ Chrome đang nghe tự đóng: trang nghe hỏi `/api/voice/:id/state` mỗi giây. Trang nghe dọn `SpeechRecognition` khi gỡ và bắt lỗi `start()`.
- **Test:** các test chờ cố định 5–30 ms trước khi thả hoặc hủy lượt AI nay chờ đúng lúc engine được gọi. Chạy 12 lần trong lúc CPU bận: không lần nào hỏng.
- **Prompt:** teacher và prober đặt phần ít đổi (mục tiêu, tài liệu, nguồn, nút hiện tại) trước phần đổi theo lượt (hồ sơ, độ lệch tự tin, mô hình người học). Gemini tự dùng lại cache theo tiền tố, nên phần tài liệu dài không bị tính lại mỗi lượt. Claude không đổi gì vì prompt là một khối.

Không làm, kèm lý do:
- **Chạy reviewer nền:** giữ soát đồng bộ, nhưng lý do lần trước viết chưa đúng. Đúng là người học đã đọc bản nháp chưa soát lúc stream. Lý do thật có ba:
  - Bản đã sửa và danh sách chỗ sửa hiện ra trước câu kiểm tra, nên người học không trả lời dựa trên chỗ sai.
  - Reviewer chạy trong lúc người học còn đọc bản nháp, nên phần lớn thời gian chờ trùng với thời gian đọc.
  - Soát nền phải vá bài giảng sau khi người học có thể đã trả lời, và cần cách dừng riêng.

  Ai thấy chờ lâu thì tắt soát trong Cài đặt.
- **`z.looseObject` cho dữ liệu lưu:** cùng một schema vừa kiểm output của model vừa kiểm file lưu. Strict từng bắt được lỗi thật: `questionUpdates` đặt sai chỗ (commit 5fb8a8a). Nới lỏng sẽ lặng lẽ giữ hoặc bỏ trường đặt sai chỗ. Khi cần bỏ một trường thì viết migration lúc đó.
- **`ConfirmDialog` unmount trong handler:** React chỉ cảnh báo khi unmount lúc đang render hoặc commit, không phải trong event handler. Gọi `done` hai lần thì lần sau không làm gì (root đã unmount, promise đã resolve).
- **Test `install-app` (chờ 20 ms):** không chập chờn. Hẹn giờ 10 ms của `/api/shutdown` đặt trước hẹn giờ 20 ms của test, nên luôn chạy trước. Các test minh họa cũng không phụ thuộc thứ tự thời gian.


## Sửa theo review ngoài lần 4 (Gemini, commit 20de117)

Kết quả review lần 3 (commit 8c80570) không được lưu lại, nên mục này chỉ ghi lần 4. Mỗi mục được kiểm lại với code trước khi sửa, và có test kèm (trừ phần giao diện). Đã sửa:
- **Bảo mật:**
  - Demo tương tác do AI viết tự chuyển trang được (`location.href = "https://…"`) và gửi request ra mạng ngoài. CSP riêng của demo (`default-src 'none'`) không chặn việc khung tự chuyển trang. Trang app nay có `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">` trong `web/index.html`: khung con không tải được URL nào, còn `srcdoc` vẫn hiện. Đã thử trên Chromium: không có CSP thì server ngoài nhận request, có CSP thì không, và script trong demo vẫn chạy.
  - `isPrivateAddress` chặn thêm `198.18.0.0/15` (phần mềm VPN/TUN như Clash dùng làm fake-IP trên chính máy), `2001::/32` (Teredo, nhúng IPv4 như 6to4) và `3fff::/20` (dải tài liệu).
- **Tìm nguồn:** hủy lúc đang kiểm link thì `research` dừng hẳn (`EngineError("Đã dừng.")`). Trước đây mọi link thành "chưa rõ" và đè lên nguồn cũ. Hàm sắp xếp nguồn nay đối xứng.
- **Sư phạm:**
  - Giảng lại sau câu kiểm tra phải có `isRepair: true`. Chấm câu kiểm tra mở và đếm số lần giảng lại (lối thoát sau 3 lần, `repairsPerSession`) đều dựa vào cờ này.
  - `gradeOpenCheck` chỉ chấm câu kiểm tra mới nhất của nút, nếu đó là câu mở. Câu mở cũ hơn không được chấm theo quyết định về câu sau. "Không biết" ở câu mở luôn là chưa đạt, kể cả khi gia sư sang bước.
  - Coach không được trả `verdict: "gave_up"` (kèm lời giải đầy đủ) khi người học chưa bấm xin lời giải.
  - Buổi ôn không còn nhận câu đoán trước khi học (`predict`) bị sai trong danh sách "câu từng sai".
- **Dữ liệu:** xóa môn thì xóa kho tài liệu của môn (`materials/subject-<id>/`), và mệnh đề, thẻ của môn thành "chưa xếp môn". Bộ lọc "Chưa xếp môn" ở trang Đồ thị cũng tính mệnh đề còn giữ id của môn đã xóa (dữ liệu cũ).
- **Giao diện:**
  - Mở lại một buổi đang chạy đồng hồ tập trung không còn bật hộp nghi thức và xóa đồng hồ đó. Bấm "Tiếp tục" cập nhật giờ ngay, số giây không nhảy.
  - Cửa sổ Chrome nghe giọng nói tự đóng khi mất kết nối tới server 3 lần liền (server đã tắt), không để micro mở.
  - Mở một neo khác trong cùng buổi (`?e=`) vẫn cuộn tới đoạn đó.

Không làm, kèm lý do:
- **Proxy môi trường (`NODE_USE_ENV_PROXY`) vượt `lookup`:** không xảy ra. `checkLinks` gửi với `agent: false`, và agent tạo riêng như vậy không đọc proxy môi trường. Đã thử với Node 24.22: chạy `NODE_USE_ENV_PROXY=1 HTTP_PROXY=…`, request `agent: false` đi thẳng (proxy nhận 0 request), còn `globalAgent` mới đi qua proxy.
- **Chặn `will-frame-navigate` trong Electron:** CSP `frame-src 'none'` ở trang đã chặn việc này. CSP do Chromium thực thi, nên áp dụng cả trong Electron lẫn trình duyệt; đã thử trên Chromium. Chặn thêm trong Electron thì không thử được ở đây (Electron chạy trên Windows). Nếu bắt sai lần tải `srcdoc` đầu tiên thì mọi hình minh họa sẽ trắng.
- **Test tốc độ `selectExcerpts` (dưới 1,5 giây):** thỉnh thoảng trượt khi chạy cả bộ test lúc máy bận, kể cả ở commit 20de117 trước các sửa này. Chạy riêng thì luôn đạt. Chưa đổi ngưỡng.


## Sửa theo review ngoài lần 5 (Gemini, commit 51da2d3)

Mỗi mục được kiểm lại với code trước khi sửa, và có test kèm: test trượt khi bỏ bản sửa, đạt khi có (trừ phần giao diện). Đã sửa:
- **Bảo mật, WebRTC trong demo:** Gemini ghi là "cần xác minh". Đã thử trên Chromium 156 và trên Electron 45.7 (bản app đang dùng, chạy trên Windows): demo trong iframe sandbox gửi được gói STUN (UDP) và mở được kết nối TURN qua TCP (TURN mang dữ liệu trong tên đăng nhập) tới máy ngoài. CSP không chặn WebRTC, và Chromium chưa hỗ trợ chỉ thị `webrtc 'block'`. Sửa hai lớp:
  - **App desktop** (`lockRendererNetwork` trong `desktop/lib.cjs`): mọi kết nối không phải loopback của cửa sổ app đi qua một proxy không có thật (`http://127.0.0.1:9`) nên thất bại; loopback đi thẳng. WebRTC dùng chính sách `disable_non_proxied_udp`. Chỉ có chính sách thì TURN qua TCP vẫn lọt, nên cần cả proxy. Thử trên Electron 45.7 thật, với demo lách bằng khung con `srcdoc`: chưa khóa thì 6 gói STUN, 1 kết nối TURN và request HTTP tới địa chỉ ngoài đều tới nơi; có khóa thì không có gì tới, trang app vẫn tải và demo vẫn chạy.
  - Cửa sổ app không cần mạng ngoài: AI, tìm nguồn và kiểm link do server làm; ảnh trong Markdown chỉ nhận `data:`; link ngoài mở bằng trình duyệt mặc định. Tính năng mới cần mạng ở giao diện phải đi qua server.
  - **Trong demo** (`NO_WEBRTC` trong `server/sanitize-svg.ts`): một script chạy trước demo gỡ `RTCPeerConnection`. Lớp này chặn cách dùng thẳng, kể cả khi mở app bằng trình duyệt, nhưng demo lách được bằng khung con `srcdoc` có script riêng. Kèm `x-dns-prefetch-control: off`.
- **Mốc thời gian của lượt:** event mới mang giờ lúc lưu, sau khi model viết và soát xong, không phải giờ lúc lượt bắt đầu. Trước đây "Thời gian từ lúc câu hỏi hiện tới lúc gửi" cộng cả thời gian model viết (thường 30–60 giây), nên luật "trả lời quá nhanh" của teacher gần như không bao giờ chạy.
- **Prompt teacher:** `isRepair: true` cho mọi bài giảng sau câu kiểm tra, kể cả khi hỏi thêm vì người học trả lời quá nhanh. Prompt cũ chỉ nói "khi sửa chỗ hiểu sai", mâu thuẫn với ràng buộc thêm ở lần 4 và tốn một lần thử lại.
- **Bấm Dừng lúc đang ghi đồ thị:** buổi đã xong về trạng thái rảnh kèm ghi chú. Trước đây buổi ở trạng thái lỗi, che mất phần cuối buổi (lịch ôn, luyện tập, thẻ ôn).
- **Đồng hồ tập trung:** hộp nghi thức chỉ mở khi chưa có phiên nào đang chạy, xét theo phase hiện tại. Bản sửa ở lần 4 chỉ xét phiên đã lưu lúc mount, mà trang không mount lại khi bỏ `?e=` khỏi địa chỉ.
- **Câu hỏi người học tự đặt:** `questionUpdates` được kiểm và áp ở mọi lượt của teacher. Trước đây chỉ `explain` và `advance` làm việc này; `predict`, `explain_back` và `finish` bỏ qua, nên câu hỏi đặt lúc tổng kết mở mãi.
- **Nhập ghi chú:**
  - Bỏ frontmatter cả khi note xuống dòng kiểu CRLF hoặc có BOM (note viết trên Windows).
  - Kết quả trích được kiểm bằng cùng hàm với buổi học (`extractionErrors`: key trùng, key trùng id cũ, mệnh đề rỗng, `same`/`edges` trỏ sai, cạnh tự trỏ). Sai thì model viết lại, không ghi vào đồ thị.
  - Môn được xét lại ngay trước khi ghi đồ thị, vì môn có thể bị xóa trong lúc AI đọc ghi chú.
- **Xóa môn:** lỗi khi xóa thư mục tài liệu chỉ ghi log, không chặn bước gỡ môn khỏi mệnh đề và thẻ (môn đã xóa thì gọi lại sẽ 404).
- **Bộ đệm chép ảnh và PDF scan:** khóa băm theo file người học thả vào. Bản cắt 20 trang đầu do pdf-lib tạo mang giờ tạo file, nên mỗi lần cắt ra bytes khác nhau (đã thử: hai lần cắt cách 1,1 giây). Trước đây PDF scan dài hơn 20 trang không bao giờ trúng bộ đệm. Khóa vẫn băm dạng base64 như cũ, nên bộ đệm đã có của ảnh và PDF ngắn vẫn dùng được.
- **Coach nhận nguồn đã kiểm**, đúng như spec ghi ở mục chặng 3–5.
- **Luyện xen kẽ trong một môn:** chỉ có một môn (lọc theo môn, hoặc mọi mệnh đề yếu cùng một môn, kể cả khi bấm từ trang Thẻ) thì lấy tối đa 5 mệnh đề, thay vì 2. Prompt coach chỉ nói "nhiều môn" khi có từ hai môn.
- **Prompt coach:** người học xin lời giải bằng nút "Xem lời giải". Viết xin trong ô suy nghĩ thì coach nhắc bấm nút, và vẫn không đưa lời giải.

Không làm, kèm lý do:
- **Đo DNS prefetch:** đã thêm `x-dns-prefetch-control: off` vào demo, nhưng chưa đo được tác dụng (không bắt được truy vấn DNS trên máy này).
- **Ô "Neo cuộn" trong Phần A:** bảng bị cắt ở dấu `|` trong code, nên không đọc được trường hợp biên Gemini nhắc tới.


## Sửa theo review ngoài lần 6 (Gemini, commit 21cb4db)

Gemini đánh giá mọi bản sửa của lần 5 là đạt, kèm một lưu ý về loopback. Mỗi phát hiện được kiểm lại với code trước khi sửa, và có test kèm: test trượt khi bỏ bản sửa, đạt khi có (trừ phần giao diện). Đã sửa:
- **Bảo mật, cửa sổ app còn tra DNS và chạm được cổng khác trên máy:**
  - Gemini lưu ý: loopback đi thẳng, không qua proxy, nên demo vẫn mở được kết nối TURN tới cổng khác trên máy này. Đúng: trên Electron 45.7, TURN tới một cổng loopback khác tới nơi.
  - Khi kiểm lưu ý này, tìm thêm một lỗ nặng hơn: bản khóa ở lần 5 không chặn DNS. Đo bằng NetLog của Electron (`--log-net-log`). Demo, kể cả khung con srcdoc, đặt một tên miền tùy ý vào `<link rel="dns-prefetch">` hay vào tên máy chủ TURN, và Electron gửi truy vấn DNS cho tên đó (`DNS_TRANSACTION_QUERY`). Dữ liệu giấu trong tên miền tới được máy chủ DNS của người đặt tên. CSP và `x-dns-prefetch-control: off` không chặn được `dns-prefetch`.
  - Sửa trong `lockRendererNetwork(app, port)`:
    - chỉ server của app (`127.0.0.1:port`) đi thẳng; `<-loopback>` bỏ luật mặc định của Chromium cho mọi địa chỉ loopback;
    - `host-resolver-rules` `MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`: cửa sổ app không phân giải tên miền nào.
  - Thử lại trên Electron 45.7 thật, với demo lách bằng khung con srcdoc:
    - không có gói STUN;
    - không có kết nối TURN nào: ra ngoài, tới cổng loopback khác, hay tới tên miền;
    - không có request HTTP nào ra ngoài;
    - NetLog không có truy vấn DNS nào cho các tên demo đặt;
    - trang app, SSE và tải file lên (POST 100 KB) vẫn chạy.
  - TURN tới chính server của app vẫn đi được, nhưng vô hại: server nhận một gói STUN nhị phân, bộ đọc HTTP của Node trả `400 Bad Request` rồi đóng kết nối, không handler nào chạy (đã thử).
- **Ghi đồ thị cho buổi kiểm tra chưa dạy bước nào:**
  - Buổi "Kiểm tra mức độ" kết thúc ngay sau bảng kết quả chỉ có câu dò. Nút "Ghi vào đồ thị" vẫn hiện; bấm vào thì extractor nhận một prompt chỉ có câu mục tiêu, mà vẫn phải trả ít nhất một mệnh đề.
  - Sửa: `hasLesson` (`shared/graph.ts`) xét buổi có bài giảng hay tổng kết không. Server và giao diện dùng chung hàm này: `extract` từ chối, `DonePanel` ẩn hàng đồ thị, lượt ghi tự động cũng xét.
  - Lượt ghi tự động vốn không chạy cho buổi này, vì `end_session` lưu thẳng, không qua `turn()`.
- **Micro trong app desktop:** nút micro bị gỡ khỏi trang (rời trang, gửi bài) lúc đang nghe thì hủy vé nghe. Trước đây cửa sổ Chrome nghe tiếp tới 3 phút, và nút micro ở chỗ khác báo "Đang nghe ở một cửa sổ khác." Chữ về sau khi nút đã bị gỡ thì bỏ.
- **Đọc tài liệu:**
  - Chữ trong slide lấy từ mọi thẻ `<a:t>`, kể cả khi thẻ có thuộc tính (như `xml:space="preserve"`). Chưa thử với file .pptx thật có thuộc tính này; regex mới khớp cả hai dạng.
  - Entity số ngoài dải Unicode (`&#9999999;`) được giữ nguyên. Trước đây `String.fromCodePoint` ném lỗi, và cả file bị báo không đọc được.
- **Obsidian:**
  - Ghi chú của buổi học (đưa vào prompt) và trạng thái đồng bộ chỉ lấy từ vault đang dùng.
  - Trước đây, đổi vault thì vault cũ vẫn được dùng tới lần quét kế (tối đa một phút). Tắt Obsidian thì ghi chú của vault cũ vẫn vào prompt mãi.
- **Kéo thả thư mục:**
  - Mỗi nơi nhận file có giới hạn riêng. Kho tài liệu của môn nhận tới số chỗ còn trống trong 200 file; trước đây mọi nơi cắt ở 30.
  - File vượt giới hạn được đếm vào thông báo "Bỏ qua …". Trước đây file trong thư mục bị cắt mà không báo gì.
- **Neo cuộn `?e=`:** bỏ `?e=` khỏi địa chỉ thì quên neo cũ, để quay lại đúng neo đó (nút Back) vẫn cuộn tới.

Không làm, kèm lý do:
- **Phần B của Gemini:** Gemini cho rằng việc chưa đo DNS prefetch "đã được bù bằng `x-dns-prefetch-control: off` kết hợp khóa proxy tầng Electron". Đo bằng NetLog thì cả hai đều không chặn được (xem mục bảo mật ở trên). Đã sửa bằng `host-resolver-rules`.
- **Mở app bằng trình duyệt** (không qua app desktop): demo vẫn lách được lớp gỡ `RTCPeerConnection` bằng khung con srcdoc, và vẫn tra DNS được qua `dns-prefetch`. Một trang web không tự khóa được những việc này. Muốn chặn đủ thì dùng app desktop.


## Sửa theo review ngoài lần 7 (Gemini, commit 58ad468)

Gemini đánh giá bản sửa lần 6 phần lớn là đạt. Hai mục chưa đủ (micro, Obsidian khi tắt vault), và một điểm cần xác minh (mDNS). Mỗi phát hiện được kiểm lại với code trước khi sửa, và có test kèm: test trượt khi bỏ bản sửa, đạt khi có (trừ phần giao diện). Đã sửa:
- **Obsidian khi tắt vault:**
  - Trạng thái đồng bộ, lần quét và việc xử lý note chờ xóa giờ trả rỗng, không làm gì khi chưa có vault. Bản sửa ở lần 6 mới lo ghi chú buổi học và việc đổi vault.
  - Trước đây, sau khi tắt Obsidian, trang Đồ thị vẫn hiện "N mệnh đề đã bị xóa note trong Obsidian". "Khôi phục tất cả" không đóng được banner này, còn "Xóa tất cả" vẫn xóa mệnh đề.
  - Mục Obsidian trong Cài đặt tải lại trạng thái khi đổi từ vault này sang vault khác.
- **Mốc "## Ghi chú của tôi":**
  - Mốc được tìm theo dòng riêng (`notesStart`), không theo chuỗi con.
  - Phần app viết (bài giảng, câu trả lời…) có dòng y hệt tiêu đề đó thì hạ một cấp thành `###`, nên mốc chỉ có một. Trước đây một bài giảng có dòng này làm note phình ra mỗi lần ghi lại, và phần sau nó bị coi là ghi chú của người học (rồi vào prompt).
  - Gemini đề xuất lấy mốc cuối cùng; không làm theo cách đó, vì người học tự viết lại tiêu đề trong phần của mình thì ghi chú phía trên sẽ bị ghi đè.
- **`isManaged`:** chỉ đọc `lh_managed: true` trong frontmatter. Trước đây dòng này ở thân một note người học tự viết cũng khiến app coi note là của mình, đọc và ghi đè được.
- **Micro:**
  - Ở trình duyệt, nút micro bị gỡ thì gỡ các callback trước khi `stop()`. `stop()` vẫn bắn kết quả cuối, mà ô nhập của nút đã không còn.
  - Gemini nêu kịch bản bấm đúp ở app desktop. Kịch bản này không xảy ra: React 19 render cập nhật của một cú bấm trong microtask, trước khi trình duyệt xử lý cú bấm sau, nên cú thứ hai thấy đang nghe và hủy phiên. Vẫn đổi việc xét "đang nghe" sang cùng ref với bước dọn dẹp, vì không tốn gì.
- **Cột "Đang luyện":** tải lại mức hiểu sau mỗi lượt chấm, kể cả khi xem lời giải. Xem lời giải không tăng số lần nộp hay số bài giải được, nên trước đây cột không đổi.
- **Thêm tài liệu vào kho môn:**
  - Môn và số file được xét lại trong khóa. Trước đây hai lần tải cùng lúc lấy được quá 200 file.
  - Thất bại thì bỏ file chữ vừa ghi. Môn bị xóa giữa chừng thì bỏ cả thư mục mà lần ghi vừa tạo lại.
- **Thả ghi chú vào trang Đồ thị:**
  - Chỉ nhận ghi chú (`isNoteFile`), tối đa 20 file, bằng số ghi chú một lần nhập (`MAX_IMPORT_NOTES`, server và giao diện dùng chung).
  - Ảnh đính kèm trong thư mục vault không chiếm chỗ. File thừa được báo trong "Bỏ qua …" thay vì bị cắt mà không báo.
  - Trang chủ nhận số file bằng chỗ còn trống của buổi mới.
- **mDNS (Gemini ghi cần xác minh):** đo bằng NetLog trên Electron 45.7.
  - Tên `.local` của máy chủ TURN được tra khi chưa khóa; có khóa thì không tên nào được tra.
  - Ứng viên ICE từ xa mang tên `.local`: NetLog không thấy lần tra nào ở cả hai chế độ, nên chưa đo được. mDNS chỉ ra mạng LAN, không ra Internet.
- **Test tốc độ `selectExcerpts`:** bỏ phần đo giờ, giữ phần kiểm ngân sách ký tự. Ở lần 4 test này được ghi là "thỉnh thoảng trượt"; nay nó trượt ở mọi lần chạy cả bộ (1,6–1,9 giây, ngưỡng 1,5 giây), dù máy Windows gần như rảnh. Chạy riêng nó mất khoảng 0,2 giây.
  - Đo thời gian CPU (`process.cpuUsage`) cũng tăng y như thời gian thực, nên đổi cách đo không giúp gì.
  - Ngưỡng này không canh được lỗi nào: bản `selectExcerpts` trước commit 5826093, bản dựng lại chuỗi cho mỗi đoạn mà test này được viết để canh, chạy cùng dữ liệu mất 179 ms, còn bản hiện tại 169 ms.

Không làm, kèm lý do:
- **`setError` trong hàm cập nhật của `setFiles` (Trang chủ):** không phải lỗi. React cho phép một component cập nhật state của chính nó trong lúc render. StrictMode chạy hàm này hai lần thì chỉ đặt cùng một thông báo hai lần.

## Sửa theo review ngoài lần 8 (Gemini, commit c34c291)

Gemini đánh giá bản sửa lần 7 phần lớn là đạt; mục Obsidian khi tắt hay đổi vault chưa đủ. Gemini cũng phản biện đúng một mục "Không làm" của lần 7. Mỗi phát hiện được kiểm lại với code trước khi sửa. Mỗi bản sửa có test trượt khi bỏ bản sửa, đạt khi có, trừ phần giao diện. Đã sửa:
- **Note lưu bằng trình soạn thảo trên Windows (có BOM):**
  - Từ lần 7, `isManaged` nhận BOM nhưng `frontmatterId` và `parseClaimNote` thì không. Note mệnh đề có BOM vì thế được coi là note của app mà không đọc được `lh_id`, nên bị báo "đã bị xóa note trong Obsidian"; bấm "Xóa tất cả" là mất mệnh đề. Ghi chú trong note buổi học có BOM thì bị bỏ qua.
  - Nay mọi chỗ đọc frontmatter dùng chung `splitFrontmatter` (bỏ BOM, đổi CRLF thành LF), kể cả `cleanNote` khi nhập ghi chú.
- **Đổi vault:**
  - Vault mới không mang giờ quét cuối của vault cũ, nên Cài đặt hiện "Chưa đồng bộ lần nào" tới lần quét đầu.
  - Mục Obsidian trong Cài đặt bỏ trạng thái và lỗi của vault trước, và bỏ qua kết quả về trễ của lần tải trước.
- **Micro ở app desktop:**
  - Trước đây tiến trình main chỉ ghi nhận phiên nghe khi server đã tạo xong vé. Hủy trong lúc vé đang được tạo (bấm lại micro, rời trang, gửi bài) không có tác dụng, nên cửa sổ Chrome vẫn mở và nghe.
  - Cũng trong lúc đó, bấm micro ở ô khác thì mở cửa sổ thứ hai. Phiên đầu kết thúc thì xóa luôn dấu của phiên sau, nên phiên sau không hủy được.
  - Nay `voiceSessions` (`desktop/lib.cjs`) giữ chỗ ngay từ lúc bắt đầu tạo vé. Hủy lúc đó thì vé vừa tạo bị hủy luôn, Chrome không mở.
  - Chrome không chạy được thì vé bị hủy và nút micro báo lỗi, thay vì chờ đủ 3 phút. Trước đây lỗi của `spawn` thành ngoại lệ không ai bắt trong tiến trình main.
- **Kho tài liệu của môn đã đầy:**
  - Route kiểm môn và chỗ trống trước khi đọc file, như với tài liệu của buổi học. Trước đây ảnh hay PDF scan được AI chép chữ xong mới bị từ chối, tốn token.
  - Nút chọn file nhận tới số chỗ còn trống và báo phần bỏ qua. Kho đủ 200 file thì nút bị khóa.
- **Giới hạn khi thả file:**
  - Tài liệu của buổi học chỉ lấy số file còn chỗ. Trước đây ô thả báo bỏ qua một số, còn mục Tài liệu báo một số khác.
  - Ảnh bài làm ở phần luyện tập nhận tối đa 3 file; phần thừa được báo bỏ qua thay vì mất mà không báo.
- **Test không canh được bản sửa của nó.** Đã thử bỏ từng bản sửa: cả ba test nay đều trượt.
  - Cache của `SessionStore.all`: lần ghi thứ hai đổi cỡ file, nên bỏ việc so inode thì test vẫn đạt. Nay test ghi lại cùng cỡ, đặt cùng mtime, chỉ khác inode.
  - Dừng lượt ở `PiAiEngine`: bỏ dòng chuyển tín hiệu dừng thì test cũ vẫn trượt (hết giờ ở 5007 ms), nhưng chỉ vì watchdog 5 giây trùng giới hạn 5 giây của vitest. Nay test đo giờ, với watchdog 3 giây.
  - `selectExcerpts`: theo đề xuất của Gemini, test đếm số lần đọc tên tài liệu với 20 và 400 đoạn, không đo giờ. Cách cũ (dựng lại kết quả cho mỗi đoạn) đọc 22 và 402 lần; cách hiện tại đọc số lần như nhau.
- **`setError` trong hàm cập nhật của `setFiles` (Trang chủ, mục "Không làm" của lần 7):** Gemini phản biện đúng.
  - Tài liệu của React yêu cầu hàm cập nhật phải thuần. Lý do từ chối ở lần 7 lẫn nó với việc gọi `setState` trong thân component lúc render.
  - Ở React 19 hiện tại, cách viết cũ vẫn cho đúng thông báo (Gemini cũng nhận vậy), nhưng không nên dựa vào điều đó. Nay thông báo được tính bên ngoài hàm cập nhật.
- **README:** sửa 4 chỗ đã cũ:
  - ôn kém thì lùi hai mốc, không về 1 ngày;
  - mỗi buổi nhận tối đa 30 tài liệu, không phải 10; danh sách loại file cũng cập nhật theo code;
  - model mặc định của vai đo hiểu biết là `sonnet/medium`, của vai lập lộ trình là `opus/high`;
  - có 24 phương pháp học, không phải 14.

Không làm, kèm lý do:
- **Kiểm lại vault trước mỗi bước ghi trong `pull`, `exportClaims`, `exportSession` và `resolveDeletes`:** không cần.
  - Mọi thao tác với vault chạy nối đuôi nhau. Một lượt quét đang dở khi người học tắt hay đổi vault sẽ chạy nốt với vault nó bắt đầu, y như khi nó xong sớm hơn một giây.
  - Trạng thái lượt đó lưu mang tên vault của nó, nên `loadFor` bỏ qua khi đã dùng vault khác. Khi tắt Obsidian thì `status` trả rỗng. Không có gì của vault cũ lọt vào vault mới.
- **Viết `lh_managed:\s*true` trong `isManaged`:** `\s` khớp cả ký tự xuống dòng. Obsidian ghi thuộc tính dạng `khóa: giá trị`, và chưa thấy trường hợp nào nó viết lại dòng này khác đi.
- **Truyền tín hiệu hủy vào vòng chờ của `waitVoice`:** không cần.
  - Hủy vé thì server đánh thức ngay lượt hỏi đang chờ (`VoiceRelay.put` gọi các waiter), nên vòng chờ thoát ngay.
  - Khi đóng app, `app.exit(0)` kết thúc tiến trình, không đợi lượt hỏi đó.

## Sửa theo review ngoài lần 9 (Gemini, commit 9087a41)

Gemini đánh giá bản sửa lần 8 phần lớn là đạt, và đồng ý với cả ba mục "Không làm" của lần 8. Hai mục chưa đủ: frontmatter rỗng và nút "Đồng bộ ngay" khi đổi vault. Mỗi phát hiện được kiểm lại với code trước khi sửa. Mỗi bản sửa có test trượt khi bỏ bản sửa, đạt khi có, trừ phần giao diện. Đã sửa:
- **Frontmatter rỗng (dòng `---` rồi `---` ngay dòng sau):**
  - Khối này không được nhận ra, nên phần thân note tới đường kẻ ngang `---` đầu tiên bị coi là frontmatter. Khi nhập ghi chú, phần đó bị cắt mất trước khi gửi cho AI.
  - Lỗi có từ trước lần 8: các biểu thức cũ trong `cleanNote` và `isManaged` cũng vậy.
  - Nay `splitFrontmatter` thử khối rỗng trước. Gemini đề xuất tìm dòng mở và dòng đóng theo hai bước; một biểu thức có phần nội dung tùy chọn, được thử bỏ qua trước, cho cùng kết quả.
- **Lượt ghi đồ thị bị gián đoạn vì server tắt đột ngột:**
  - `recover()` chuyển lượt đó thành lỗi như mọi lượt khác, nên khung lỗi che phần cuối buổi (lịch ôn, luyện tập, thẻ ôn). Muốn thấy lại phải bấm "Thử lại", tức chạy thêm một lượt AI.
  - Nay lượt đó được xử lý như khi nó lỗi lúc đang chạy: buổi rảnh, kèm ghi chú bảo bấm "Ghi vào đồ thị". Hai chỗ dùng chung một hàm.
  - Gemini nói người học bị kẹt nếu "Thử lại" cũng lỗi. Không đúng: lượt ghi đồ thị lỗi thì nhánh `catch` của `turn` đã đưa buổi về trạng thái rảnh.
- **Liệt kê note trong vault để nhập:** một lối tắt gãy, hay một file vừa bị xóa trong lúc liệt kê, làm cả danh sách lỗi 500. Nay file đó bị bỏ qua. Lối tắt trỏ vào thư mục cũng bị bỏ qua; trước đây nó hiện như một note.
- **Nút "Đồng bộ ngay" khi đổi vault:** kết quả về trễ của vault cũ không còn ghi đè trạng thái của vault mới trong Cài đặt. Lần tải trạng thái và nút này dùng chung một bộ đếm lượt.
- **Tài liệu nói khác code:**
  - Chú thích của `writeClaims` và `writeRenamed` còn nói note mệnh đề đổi tên khi câu mệnh đề đổi. Thực tế tên file giữ nguyên từ lần ghi đầu.
  - README: thư mục `%LOCALAPPDATA%\LearnHarness` nay chứa app desktop và hồ sơ Chrome cho nút micro, không còn launcher cũ. Danh sách file dữ liệu thêm `subjects.json`, `focus.json` và `backups/`.

Không làm, kèm lý do: không có.

## Sửa theo review ngoài lần 10 (Gemini, commit f7651cb)

Lần này Gemini dành phần lớn thời gian cho luồng buổi học, prompt và cách dạy. Bản sửa lần 9 được đánh giá đạt, trừ một chỗ: `useSyncStatus` bỏ mất phần dọn dẹp khi rời trang. Mỗi phát hiện được kiểm lại với code trước khi sửa. Mỗi bản sửa có test trượt khi bỏ bản sửa, đạt khi có, trừ phần giao diện. Đã sửa:
- **Lời dặn ghi trường `method`:**
  - Thẻ phương pháp được đưa vào prompt của 7 vai, kèm câu dặn ghi id phương pháp vào trường `method`. Trong 7 vai đó, chỉ schema của prober và teacher có trường này.
  - Với planner, coach, extractor, curriculum và adapter, làm theo lời dặn là thêm một khóa lạ, nên lượt bị trả về và phải viết lại.
  - Nay chỉ vai có trường `method` mới được dặn ghi. Test so lời dặn với JSON Schema gửi cho engine của từng vai.
- **Bấm "Đủ rồi" khi chưa trả lời câu nào:**
  - Ở buổi phỏng vấn hồ sơ, AI phải tổng hợp hồ sơ từ con số không, rồi hồ sơ bịa này ghi đè hồ sơ thật đang có. Ở buổi kiểm tra mức độ, AI phải viết bảng đánh giá không có bằng chứng.
  - Nay server từ chối hai trường hợp này. Ở hai loại buổi đó, nút "Đủ rồi" chỉ hiện khi đã có câu trả lời.
  - Ở buổi học thường, dừng dò ngay từ đầu vẫn được, vì nó chỉ bỏ qua bước dò để sang lập lộ trình.
- **Prompt của coach khi ra bài mới:**
  - Bài vừa làm không nằm trong "Các bài trước", mà được gửi lại nguyên văn như bài hiện tại, kèm tới 8 lượt nộp và phản hồi. Sau bài đầu tiên, câu nhắc đổi loại bài cũng không xuất hiện.
  - Nay bài vừa làm vào danh sách các bài trước, và lượt ra bài mới không còn khối bài hiện tại.
  - Ở lượt phản hồi, 8 sự kiện giữ nguyên văn nay chỉ tính lượt nộp và phản hồi. Trước đây tranh minh họa và ghi chú lúc nghỉ cũng chiếm chỗ.
- **Bước tự tổng kết cuối buổi theo công tắc phương pháp:**
  - Tắt Feynman thì buổi học bỏ bước giải thích lại. Nhưng lượt tổng kết vẫn dặn AI đọc lời giải thích lại của người học, dù không có.
  - Công tắc "3 điều rút ra, 3 bước tiếp" chỉ đổi thẻ trong prompt. Tắt nó, người học vẫn được hỏi 3 điều rút ra; bật nó mà tắt Feynman thì không được hỏi.
  - Nay bước tự tổng kết có phần giải thích lại khi bật Feynman, và phần 3 điều rút ra, 3 bước tiếp khi bật công tắc kia. Tắt cả hai thì bỏ qua bước này, và lượt tổng kết dựa trên các bước đã học cùng mô hình người học.
  - Nhãn của bước này đổi từ "Giải thích lại" thành "Tổng kết", vì nó có thể không có phần giải thích lại.
- **Cờ `stoppedByLearner` của hồ sơ:** hết 30 câu phỏng vấn cũng bị ghi là người học tự dừng. Nay tính như bước dò hiểu biết: chạm trần thì không phải tự dừng.
- **Rời trang Đồ thị khi một thao tác đồng bộ còn chờ:** thao tác xong sau đó vẫn tải lại đồ thị cho trang đã đóng. Việc này có từ trước lần 9, vì khi đó `run()` không có chốt nào. Lần 9 thêm bộ đếm lượt cho `run()`, nhưng rời trang không làm bộ đếm đổi: hàm dọn dẹp cũ chỉ chặn lần tải trạng thái, và lần 9 bỏ nó đi mà không thay bằng hàm mới. Nay rời trang cũng kết thúc lượt.

Không làm, kèm lý do: không có.

## Sửa theo review ngoài lần 11 (Gemini, commit c77139e)

Lần này Gemini soát thêm sao lưu, phần chỉnh hồ sơ theo hành vi thật và API. Bản sửa lần 10 được đánh giá đạt, trừ lượt kết thúc buổi luyện của coach. Mỗi phát hiện được kiểm lại với code trước khi sửa. Mỗi bản sửa có test trượt khi bỏ bản sửa, đạt khi có. Đã sửa:
- **Lượt kết thúc buổi luyện của coach:**
  - Bản sửa lần 10 chỉ áp cho lượt ra bài mới. Ở lượt kết thúc, bài cuối vẫn bị gửi nguyên văn như bài hiện tại, kèm tới 8 lượt nộp và phản hồi, và vắng khỏi "Các bài trước".
  - Nút kết thúc chỉ hiện khi bài cuối đã giải được hoặc đã xem lời giải. Nay bài đó được tính như mọi bài khác.
- **Sao lưu hằng ngày bị dở dang:**
  - Chép lỗi giữa chừng (hết chỗ trống, lỗi đọc ghi, máy tắt) để lại thư mục của ngày đó thiếu file. Lần chạy sau trong ngày thấy thư mục đã có nên bỏ qua.
  - Nay app chép vào một thư mục tạm, chép đủ mới đổi tên. Lỗi thì thư mục tạm bị xóa. Thư mục tạm sót lại sau một lần máy tắt giữa chừng được dọn ở lần chạy sau.
- **Số liệu hành vi gửi cho AI khi chỉnh hồ sơ:** có buổi luyện nhưng chưa nộp lần nào thì prompt ghi "null gợi ý mỗi lần nộp". Nay ghi "chưa nộp lần nào".
- **Chấp nhận đề xuất chỉnh hồ sơ với thân request không phải object:** thân `null` làm `delete` ném TypeError, thành lỗi 500. Nay trả lỗi 400 như mọi dữ liệu sai khác.
- **Spec nói khác code:**
  - Mục đồng bộ hai chiều Obsidian còn nói tên file note mệnh đề đổi theo câu mệnh đề, file cũ bị xóa. Thực tế tên file giữ nguyên từ lần ghi đầu, câu mới vào `aliases`.
  - Mục lần 10 viết rằng lần 9 bỏ mất bước dọn dẹp nên bộ đếm không đổi khi rời trang. Câu này làm hiểu nhầm rằng lỗi do lần 9 gây ra, nên đã được viết lại.
  - Gemini nói hàm dọn dẹp đó chưa từng có. Không đúng hẳn: trước lần 9 có một hàm dọn dẹp, nhưng nó chỉ chặn lần tải trạng thái, không chặn `run()`.

Không làm, kèm lý do: không có.

## Sửa theo review ngoài lần 12 (Gemini, commit fb171fb)

Lần này Gemini soát bốn phần đã nhờ từ lần 10: thẻ ôn và lịch ôn, engine, lộ trình môn cùng việc tìm và kiểm nguồn, lưu trữ. Gemini báo không thấy lỗi ở engine, ở lộ trình môn, và ở việc tìm và kiểm nguồn. Cả năm mục của lần 11 được đánh giá đạt. Hai phát hiện mới đều ở mức thấp. Mỗi phát hiện được kiểm lại với code trước khi sửa. Mỗi bản sửa có test trượt khi bỏ bản sửa, đạt khi có. Đã sửa:
- **Góp ý thẻ ôn có bản sửa trống một mặt:**
  - Kết quả của vai carder chỉ được kiểm theo schema. Thẻ chưa đạt mà bản sửa khác bản đang viết thì khung góp ý hiện nút "Dùng bản này", kể cả khi một mặt của bản sửa trống. Bấm nút là mất chữ người học đang viết ở mặt đó, và nút "Lưu thẻ" bị khóa.
  - Nay thẻ chưa đạt thì bản sửa phải đủ hai mặt, và phải có danh sách vấn đề (thiếu thì người học không biết thẻ sai ở đâu). Sai thì AI được nhắc và trả lời lại một lần, như các vai khác. Lần hai vẫn sai thì khung soạn thẻ báo lỗi.
- **Id phương pháp bị lặp trong cài đặt:**
  - Gemini nêu kịch bản file cài đặt có `knownMethods` rỗng nhưng đã bật một phương pháp ra sau chặng 1, do sửa tay hoặc do một bản cài trung gian. Không có bản trung gian nào như vậy: `knownMethods` và 10 phương pháp sau cùng vào commit ef2f279, và `saveSettings` luôn ghi đủ `knownMethods`. Chỉ file sửa tay mới gặp.
  - Khi gặp, Cài đặt đếm quá tổng số, ví dụ "25/24 đang bật". Gemini chỉ nêu điều này. Hậu quả lớn hơn là thẻ của phương pháp đó lặp hai lần trong system prompt của các vai dùng nó.
  - Nay `loadSettings` bỏ id trùng, kể cả khi chính file lặp một id. Đề xuất của Gemini chỉ bỏ trùng khi có phương pháp mới cần bật.

Không làm, kèm lý do:
- **Kiểm hai mặt của bản sửa cả khi thẻ đạt** (đề xuất của Gemini): khi thẻ đạt, màn hình không dùng bản sửa, nên bắt AI trả lời lại chỉ tốn thêm một lượt.

## Sửa theo review ngoài lần 13 (Gemini, commit b63e347)

Lần này Gemini soát năm phần mà từ lần 9 chưa lần nào nêu tên file: đồ thị kiến thức, lưu buổi học và cập nhật trực tiếp, ngữ cảnh gửi cho AI, hiển thị nội dung do AI sinh ra, khởi động và tắt app cùng micro. Gemini đánh giá cả hai bản sửa lần 12 đạt, đồng ý với mục "Không làm" của lần 12, và không thấy lỗi mới. Những gì Gemini dẫn làm bằng chứng đã được kiểm lại với code, ví dụ mọi chỗ đọc cài đặt trên server đều qua `loadSettings`. Năm phần trên chưa được soát lại độc lập.

Gemini nhắc một việc spec đã ghi ở mục `PiAiEngine`: chưa thử một lượt dạy với key Gemini thật, nên chưa biết bản nháp qua `toolcall_delta` hiện ra thế nào. Việc này cần key thật, chưa làm được.

Đã sửa: không có.

Không làm, kèm lý do: không có.
