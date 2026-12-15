// Tên đầy đủ cho tên viết tắt của model Claude. App vẫn gửi tên viết tắt (Claude Code tự trỏ tới bản mới nhất của dòng đó);
// bảng này chỉ để hiển thị. Khi Anthropic ra bản mới, sửa số phiên bản ở đây.
const FULL: Record<string, string> = {
  opus: "Opus 5.5",
  sonnet: "Sonnet 5.5",
  haiku: "Haiku 5.5",
  fable: "Fable 5.2",
};

/** "opus" → "Opus 5.5"; model khác (Gemini…) giữ nguyên. */
export function modelName(id: string): string {
  return FULL[id] ?? id;
}

/** "opus" → "Opus 5.5 (opus)", cho ô chọn model; model khác giữ nguyên. */
export function modelLabel(id: string): string {
  const full = FULL[id];
  return full ? `${full} (${id})` : id;
}
