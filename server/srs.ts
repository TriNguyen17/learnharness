// Lịch ôn từng thẻ bằng FSRS (ts-fsrs). Lưu dạng JSON với ngày ISO.
import { createEmptyCard, fsrs, generatorParameters, type Card as FsrsCard, type Grade } from "ts-fsrs";

export type Srs = {
  due: string; stability: number; difficulty: number; scheduled_days: number; reps: number; lapses: number;
  learning_steps: number; state: number; last_review: string | null;
};
/** 1 Quên, 2 Khó, 3 Được, 4 Dễ. */
export type Rating = 1 | 2 | 3 | 4;

const scheduler = fsrs(generatorParameters({ enable_fuzz: true, request_retention: 0.9 }));

const toCard = (s: Srs): FsrsCard => ({ ...s, due: new Date(s.due), last_review: s.last_review ? new Date(s.last_review) : undefined } as FsrsCard);
const fromCard = (c: FsrsCard): Srs => ({
  due: new Date(c.due).toISOString(), stability: c.stability, difficulty: c.difficulty, scheduled_days: c.scheduled_days, reps: c.reps,
  lapses: c.lapses, learning_steps: c.learning_steps, state: c.state, last_review: c.last_review ? new Date(c.last_review).toISOString() : null,
});

export const newSrs = (now = new Date()): Srs => fromCard(createEmptyCard(now));
export const rateSrs = (s: Srs, rating: Rating, now = new Date()): Srs => fromCard(scheduler.next(toCard(s), now, rating as Grade).card);
export const isDue = (s: Srs, now = new Date()): boolean => Date.parse(s.due) <= now.getTime();
/** Lần ôn tới (ISO) cho từng mức chấm, để hiện trên nút. */
export function previewIntervals(s: Srs, now = new Date()): Record<Rating, string> {
  const r = scheduler.repeat(toCard(s), now);
  return { 1: new Date(r[1].card.due).toISOString(), 2: new Date(r[2].card.due).toISOString(), 3: new Date(r[3].card.due).toISOString(), 4: new Date(r[4].card.due).toISOString() };
}
