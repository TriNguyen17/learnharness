import type { Answer, Calibration, Question, Session } from "./schemas";

/** Chấm câu trắc nghiệm có đáp án. Câu mở hoặc không có đáp án → null. */
export function gradeAnswer(q: Question, a: Answer): boolean | null {
  if (q.kind !== "choice" || q.correctIndex === null) return null;
  if (a.dontKnow) return false;
  return a.choiceIndex === q.correctIndex;
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Độ lệch tự tin: độ tự tin trung bình so với tỉ lệ đúng, trên các câu đã chấm và có độ tự tin. */
export function computeCalibration(sessions: Session[]): Calibration {
  let n = 0, conf = 0, right = 0;
  for (const s of sessions) {
    // Câu đoán trước khi học (predict) được phép sai: không tính vào độ tự tin so với thực tế.
    const predicts = new Set(s.events.flatMap((e) => (e.type === "question" && e.role === "predict" ? [e.question.id] : [])));
    for (const e of s.events) {
      if (e.type !== "answer" || e.correct === null || e.answer.confidence === null || e.answer.dontKnow) continue;
      if (predicts.has(e.answer.questionId)) continue;
      n++;
      conf += e.answer.confidence;
      if (e.correct) right++;
    }
  }
  if (n === 0) return { answered: 0, avgConfidence: null, accuracy: null, gap: null };
  const avg = conf / n, acc = (right / n) * 100;
  return { answered: n, avgConfidence: round1(avg), accuracy: round1(acc), gap: round1(avg - acc) };
}
