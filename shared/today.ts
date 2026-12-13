// Việc học hôm nay: ghép thẻ đến hạn, buổi đến hạn ôn và mệnh đề còn yếu thành một danh sách ngắn có thời gian ước tính.
// Hàm thuần, không lưu gì: mỗi mục chỉ mở đúng việc đã có (trang ôn thẻ, buổi ôn, buổi luyện).
import { byTime, type Claim, type EvidenceEntry } from "./graph";
import type { ReviewItem } from "./review";

export type TodayItem =
  | { kind: "cards"; count: number; minutes: number }
  | { kind: "session_review"; sessionId: string; title: string; activeReviewId: string | null; minutes: number }
  | { kind: "resolve"; claimIds: string[]; texts: string[]; minutes: number }
  | { kind: "explain"; claimId: string; text: string; mistake: string; minutes: number };
export type TodayPlan = { minutes: number; items: TodayItem[] };

/** Chỉ xét lịch sử trong chừng này ngày: lỗi từ lâu đã có lịch ôn thẻ lo. */
const WINDOW_DAYS = 14;
const MAX_CARD_MINUTES = 10, REVIEW_MINUTES = 10, CLAIM_MINUTES = 5, MAX_RESOLVE = 2;

/** Tự làm đúng không cần gợi ý (không tính câu kiểm tra ngay sau bài giảng), như level(). */
const own = (e: EvidenceEntry) => e.result === "correct" && e.hintsUsed === 0 && e.source !== "check";

/** Mục lịch sử gần nhất thỏa `pick` mà sau nó chưa có lần tự làm đúng; null nếu không có hay đã quá WINDOW_DAYS. */
function openSince(c: Claim, pick: (e: EvidenceEntry) => boolean, since: number): EvidenceEntry | null {
  const log = byTime(c.evidence.log ?? []);
  const i = log.findLastIndex(pick);
  if (i < 0 || Date.parse(log[i].at) < since || log.slice(i + 1).some(own)) return null;
  return log[i];
}

export function todayPlan(i: { now: string; cards: { claimId: string | null; srs: { due: string } }[]; reviews: ReviewItem[]; claims: Claim[] }): TodayPlan {
  const now = Date.parse(i.now);
  const items: TodayItem[] = [];
  const due = i.cards.filter((c) => Date.parse(c.srs.due) <= now);
  if (due.length) items.push({ kind: "cards", count: due.length, minutes: Math.min(MAX_CARD_MINUTES, due.length) });
  const r = i.reviews.find((x) => Date.parse(x.dueAt) <= now);
  if (r) items.push({ kind: "session_review", sessionId: r.sessionId, title: r.title, activeReviewId: r.activeReviewId, minutes: REVIEW_MINUTES });

  // Mỗi mệnh đề một chỗ: thẻ đến hạn đã kiểm nó, chỗ hiểu sai được ưu tiên hơn tự giải lại.
  const taken = new Set(due.flatMap((c) => (c.claimId ? [c.claimId] : [])));
  const since = now - WINDOW_DAYS * 86_400_000;
  const free = i.claims.filter((c) => !taken.has(c.id));
  const newest = <T extends { at: string }>(xs: T[]) => xs.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const explain = newest(free.flatMap((c) => {
    const e = openSince(c, (x) => !!x.mistake, since);
    return e?.mistake ? [{ c, at: e.at, mistake: e.mistake }] : [];
  }))[0];
  if (explain) taken.add(explain.c.id);
  const resolve = newest(i.claims.filter((c) => !taken.has(c.id)).flatMap((c) => {
    const e = openSince(c, (x) => x.source === "practice" && !own(x), since);
    return e ? [{ c, at: e.at }] : [];
  })).slice(0, MAX_RESOLVE);
  if (resolve.length) items.push({ kind: "resolve", claimIds: resolve.map((x) => x.c.id), texts: resolve.map((x) => x.c.text), minutes: CLAIM_MINUTES * resolve.length });
  if (explain) items.push({ kind: "explain", claimId: explain.c.id, text: explain.c.text, mistake: explain.mistake, minutes: CLAIM_MINUTES });
  return { minutes: items.reduce((n, x) => n + x.minutes, 0), items };
}
