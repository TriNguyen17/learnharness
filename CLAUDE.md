# LearnHarness

App học cá nhân chạy trên laptop (Windows + WSL). AI dò hiểu biết, lập lộ trình, dạy từng bước, rút mệnh đề vào đồ thị tri thức, xếp lịch ôn. Chi tiết người dùng: `README.md`. Thiết kế gốc: `docs/superpowers/specs/2026-12-10-learnharness-vi-design.md`.

## Ngăn xếp

- Server: Node 24 + TypeScript (chạy bằng `tsx`, không build), Hono, zod. Gọi Claude qua `@anthropic-ai/claude-agent-sdk` (gói thuê bao của người dùng, tiến trình con, `childEnv` tắt CLAUDE.md và connector); Gemini qua `@earendil-works/pi-ai` (API key).
- Web: React + Vite + Tailwind, shadcn/ui (`web/src/components/ui`), KaTeX, react-markdown. Desktop: Electron (`desktop/`), cài bằng `npm run install-app`.
- Dữ liệu: file JSON trong `LH_DATA_DIR` (mặc định `~/.local/share/learnharness`), không có database.

## Bản đồ code

| Chỗ | Nội dung |
|---|---|
| `server/orchestrator.ts` | Điều phối buổi học: dò → lộ trình → dạy → tổng kết, luyện tập, ôn, lộ trình dài hạn của môn |
| `server/app.ts` | Mọi route HTTP, chặn CSRF theo Origin/Sec-Fetch-Site, SSE |
| `server/agents/*` | Từng vai AI (prober, planner, teacher, coach, extractor, profiler) và dựng prompt (`context.ts`) |
| `server/prompts/vi/*.md` | System prompt từng vai; người dùng sửa được (`prompt-files.ts`) |
| `server/reviewer.ts`, `review-new.ts` | Model thứ hai soát bài giảng/câu hỏi trước khi người học thấy |
| `server/engines/*` | Claude, Gemini, engine giả (`fake.ts`, `demo.ts` cho `LH_ENGINE=fake`), structured output |
| `server/materials.ts`, `parsers.ts`, `formats.ts`, `reader.ts`, `archive.ts`, `outline.ts` | Nhận dạng định dạng theo nội dung, lấy chữ, chọn đoạn trích (BM25) cho prompt, mục lục PDF |
| `server/media/*` | Chép lời video/âm thanh bằng Whisper trên máy, đọc slide |
| `server/obsidian*.ts`, `importer.ts` | Đồng bộ hai chiều với vault Obsidian, nhập ghi chú |
| `server/store/*` | Lưu file: ghi nguyên tử, khóa thư mục dữ liệu (`lock.ts`), sao lưu hằng ngày |
| `shared/*` | Kiểu và hàm thuần dùng chung server + web (`schemas.ts`: model trả về dùng `z.strictObject`). Web có nạp zod qua `shared/roadmap.ts` (`RoadmapCard.tsx`) |
| `web/src/pages`, `web/src/components` | Giao diện |
| `evals/`, `scripts/eval-hallucination.ts` | Đo reviewer bắt ảo giác (gọi model thật, không chạy trong CI) |
| `tests/` (vitest), `e2e/` (Playwright trên app demo) | Test |

## Lệnh

```bash
npm run typecheck && npm run lint && npm run knip && npm test   # trước mỗi commit
npm run e2e                     # giao diện, trên app demo
LH_ENGINE=fake LH_PORT=4399 LH_DATA_DIR=$(mktemp -d) npm run dev   # app demo, không tốn lượt AI; mở http://localhost:5173
```

`npm run lint:install` một lần trước (ESLint nằm riêng ở `tools/lint`, dùng TypeScript 6). CI: `.github/workflows/ci.yml`.

## Quy ước

- Chữ trên giao diện, prompt, comment và thông báo lỗi bằng tiếng Việt. Comment giải thích "vì sao", không kể lại code.
- Mỗi lần sửa lỗi kèm một test hồi quy; mỗi lỗi một commit. Message commit tiếng Anh, kiểu `fix(scope): …`.
- Object model trả về kiểm bằng `z.strictObject`; dữ liệu đọc từ đĩa hay request cũng kiểm bằng zod.
- Ghi file qua `server/store/files.ts` (ghi nguyên tử); thao tác đọc–sửa–ghi trên cùng file đi qua khóa của store tương ứng.
- Không thêm dependency khi vài dòng code là đủ.

## Đã quyết có chủ ý (đừng báo là lỗi)

- Server chỉ nghe `127.0.0.1`, một người dùng; không có đăng nhập.
- Ghi chú dùng chung giữa các vault (NEW-05); thư mục vault chỉ tạo khi lưu Cài đặt.
- Lịch sử nhập ghi chú của hai vault chép từ cùng một vault (cùng `.lh-vault-id`) dùng chung: để ngỏ.
- Mỗi lượt chọn đoạn trích bằng cách đọc chữ của mọi tài liệu trong môn; chưa có chỉ mục.
- Engine Gemini chưa thử với API thật.
