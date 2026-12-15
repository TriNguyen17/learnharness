# Tách file lớn (IV.1), "Để sau" ghi bước, ngày thử nghiệm theo múi giờ

Nhánh `refactor/split-and-later` từ master (sau PR #13). 726 test, `tsc`, `vite build` sạch.

## Như đã làm

- IV.1 (không còn bản gốc của mục này trong báo cáo Codex; tách hai file trên 1000 dòng, chỉ dời code, không đổi hành vi):
  - `orchestrator.ts` 1314 → 1196 dòng: soát phần AI mới viết → `review-new.ts` (`reviewNew(d, …)`, d gồm engineFor, now,
    practiceFor); mã lần ghi đồ thị `extractOp`, `skipApplied` → `extract-op.ts`.
  - `obsidian-sync.ts` 1086 → 707 dòng: đọc và áp note mệnh đề (`parseClaimNote`, `applyClaimNote`, `userNotesOf`,
    `MAX_CLAIM_TEXT`…) → `obsidian-notes.ts`; ghi, dời, quét file vault (`writeRenamed`, `scanNotes`, `writeProfile`,
    `vaultMarker`…) → `obsidian-files.ts`.
- "Để sau" ghi bước: `QuestionUpdate.returnNodeId` và `OpenQuestion.returnNodeId` (mặc định null, buổi cũ vẫn đọc được).
  Gia sư điền id bước khi đánh dấu `parked`; id không có trong kế hoạch thì bị bắt viết lại. Prompt gia sư ghi "hẹn trả lời ở
  bước …", dòng "Để sau" dưới ô nhập và note buổi học trong Obsidian ghi tên bước.
- Ngày bắt đầu thử nghiệm trong prompt adapter theo múi giờ trình duyệt (`?tz=` khi gọi `/profile/adapt`, `dayIn`); múi giờ
  lạ thì theo giờ server.

## Còn để ngỏ

- Chưa thấy "Để sau (→ bước)" trên app demo: gia sư demo không bao giờ để sau câu hỏi.
- Prompt gia sư người học tự sửa trong Cài đặt không nói tới `returnNodeId`; trường mặc định null nên vẫn chạy.
