// Chỉ số đo thử nghiệm cách học và nhãn kết luận. Tách khỏi schemas.ts để web dùng được mà không nạp zod.
export const METRICS = {
  check_accuracy: "Tỉ lệ đúng câu kiểm tra (%)",
  calibration_gap: "Độ lệch tự tin (điểm phần trăm)",
  repairs_per_session: "Số lần giảng lại mỗi buổi",
  self_solved: "Tỉ lệ bài tự giải không xin gợi ý (%)",
  hints_per_attempt: "Số gợi ý mỗi lần nộp",
};
export const VERDICTS = { kept: "Giữ", adjusted: "Điều chỉnh", dropped: "Bỏ", inconclusive: "Chưa đủ dữ liệu" };
