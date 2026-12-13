import type { Answer, Calibration, Question, Session } from "./schemas";

/** Chấm câu trắc nghiệm có đáp án. Câu mở hoặc không có đáp án → null. */
export function gradeAnswer(q: Question, a: Answer): boolean | null {
  if (q.kind !== "choice" || q.correctIndex === null) return null;
  if (a.dontKnow) return false;
  return a.choiceIndex === q.correctIndex;
}

export const MIN_CALIBRATION = 10;

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Độ lệch tự tin: độ tự tin trung bình so với tỉ lệ đúng, trên các câu đã chấm và có độ tự tin. */
export function computeCalibration(sessions: Session[]): Calibration {
  const groups = [[0, 39], [40, 69], [70, 89], [90, 100]].map(([from, to]) => ({
    from, to, answered: 0, conf: 0, right: 0,
  }));
  let n = 0, conf = 0, right = 0;
  for (const s of sessions) {
    // Câu đoán trước khi học (predict) được phép sai: không tính vào độ tự tin so với thực tế.
    const predicts = new Set(s.events.flatMap((e) => (e.type === "question" && e.role === "predict" ? [e.question.id] : [])));
    for (const e of s.events) {
      if (e.type !== "answer" || e.correct === null || e.answer.confidence === null || e.answer.dontKnow) continue;
      if (predicts.has(e.answer.questionId)) continue;
      const value = e.answer.confidence;
      if (value < 0 || value > 100) continue;
      const group = groups.findLast((g) => value >= g.from)!;
      group.answered++;
      group.conf += value;
      if (e.correct) group.right++;
      n++;
      conf += value;
      if (e.correct) right++;
    }
  }
  const bins = groups.map(({ from, to, answered, conf, right }) => ({
    from, to, answered,
    avgConfidence: answered ? round1(conf / answered) : null,
    accuracy: answered ? round1((right / answered) * 100) : null,
  }));
  if (n === 0) return { bins, answered: 0, avgConfidence: null, accuracy: null, gap: null };
  const avg = conf / n, acc = (right / n) * 100;
  return { bins, answered: n, avgConfidence: round1(avg), accuracy: round1(acc), gap: round1(avg - acc) };
}
