// In các lần người học "Báo sai" thành mẫu nháp cho bộ đo ảo giác (evals/cases.ts). Mẫu nháp còn phải điền tay đoạn sai
// (error.quote) hay đáp án đúng (error.correctIndex): người học chỉ nói chỗ sai bằng lời.
//   npm run reports            mọi lần báo
//   npm run reports -- --since 2026-12-01
import { parseArgs } from "node:util";
import { dataDir } from "../server/store/files";
import { ReportStore, type Report } from "../server/store/reports";

const { values: a } = parseArgs({ options: { since: { type: "string" } } });
const all = (await new ReportStore(dataDir()).all()).filter((r) => !a.since || r.at >= a.since);
if (!all.length) {
  console.log("Chưa có lần báo sai nào.");
  process.exit(0);
}

const slug = (r: Report) => `report-${r.at.slice(0, 10)}-${r.id.slice(0, 6)}`;
const draft = (r: Report) => {
  const note = r.note || "(người học không ghi chú)";
  if (r.eventType === "question" && r.question) {
    return { id: slug(r), kind: "questions", goal: r.goal, context: "Câu hỏi người học báo sai.", questions: [r.question], error: { questionId: r.question.id, note } };
  }
  // Bài giảng, câu trả lời, phản hồi của coach: soát như một đoạn chữ tự do.
  return { id: slug(r), kind: "solution", goal: r.goal, exercise: `(${r.eventType}) điền đề bài hay bước học tương ứng`, solution: r.content, error: { quote: "ĐIỀN ĐOẠN SAI", note } };
};

for (const r of all) {
  const who = r.author ? `${r.author.role} · ${r.author.engine} · ${r.author.model ?? "mặc định"}` : "không rõ";
  console.log(`## ${r.at.slice(0, 16).replace("T", " ")} · ${r.eventType} · viết bởi ${who}`);
  console.log(`Mục tiêu: ${r.goal}\nNgười học ghi: ${r.note || "(trống)"}\n\n${r.content}\n`);
  console.log(`Mẫu nháp:\n${JSON.stringify(draft(r), null, 2)},\n`);
}
console.log(`${all.length} lần báo sai.`);
