import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { newSrs, rateSrs, type Rating, type Srs } from "../srs";
import { readJson, writeJsonAtomic } from "./files";

const SrsSchema = z.strictObject({
  due: z.string(), stability: z.number(), difficulty: z.number(), scheduled_days: z.number(), reps: z.number(), lapses: z.number(),
  learning_steps: z.number(), state: z.number(), last_review: z.string().nullable(),
});
export const CardInput = z.strictObject({
  front: z.string().trim().min(1, "Mặt trước không được trống.").max(2000),
  back: z.string().trim().min(1, "Mặt sau không được trống.").max(4000),
  kind: z.enum(["basic", "reinvent"]),
  claimId: z.string().nullable().optional(),
  sessionId: z.string().nullable().optional(),
  subjectId: z.string().nullable().optional(),
});
export type CardInput = z.infer<typeof CardInput>;
const Card = z.strictObject({
  id: z.string(),
  subjectId: z.string().nullable(),
  claimId: z.string().nullable(),
  sessionId: z.string().nullable(),
  kind: z.enum(["basic", "reinvent"]),
  front: z.string(),
  back: z.string(),
  srs: SrsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  /**
   * Kết quả ôn chưa ghi vào đồ thị: lưu cùng lần chấm, xóa khi đồ thị đã nhận. Ghi đồ thị lỗi (hay server tắt giữa chừng) thì
   * lần chấm lại bị từ chối, hay lần khởi động sau, ghi nốt đúng kết quả này (mã thao tác op không cho cộng hai lần), theo lúc
   * chấm at (bản cũ không có thì lấy lúc ghi).
   */
  pending: z.array(z.strictObject({ op: z.string(), claimId: z.string(), correct: z.boolean(), at: z.string().optional() })).default([]),
});
export type Card = z.infer<typeof Card> & { srs: Srs };
const CardsFile = z.strictObject({ version: z.literal(1), cards: z.array(Card) });

export class CardNotFound extends Error {
  constructor() { super("Không tìm thấy thẻ."); }
}

/** Thẻ đã được chấm sau lúc người học xem nó (bấm lại, hay chấm ở tab khác). */
export class ReviewConflict extends Error {
  constructor(message = "Thẻ này vừa được chấm rồi (lần bấm trước, hay ở tab khác); không chấm thêm lần nữa.") {
    super(message);
  }
}

/** Thẻ ôn do người học tự viết, lưu ở <dir>/cards.json; ghi tuần tự. */
export class CardStore {
  private readonly path: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(dir: string) {
    this.path = join(dir, "cards.json");
  }

  async all(): Promise<Card[]> {
    return ((await readJson(this.path, CardsFile))?.cards ?? []) as Card[];
  }

  private change<T>(fn: (cards: Card[]) => T | Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const cards = await this.all();
      const out = await fn(cards);
      await writeJsonAtomic(this.path, { version: 1, cards });
      return out;
    });
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * guard: kiểm tra ngay trong lượt ghi (ví dụ mệnh đề còn trong đồ thị); ném thì không ghi thẻ. Việc gỡ liên kết thẻ khi xóa
   * mệnh đề nối đuôi trong cùng hàng đợi, nên thẻ qua được guard mà mệnh đề bị xóa ngay sau đó vẫn được gỡ liên kết.
   */
  create(i: CardInput, subjectId: string | null, guard?: () => Promise<void>): Promise<Card> {
    const now = new Date();
    const c: Card = {
      id: randomUUID().replace(/-/g, "").slice(0, 16), subjectId, claimId: i.claimId ?? null, sessionId: i.sessionId ?? null,
      kind: i.kind, front: i.front, back: i.back, srs: newSrs(now), createdAt: now.toISOString(), updatedAt: now.toISOString(), pending: [],
    };
    return this.change(async (cards) => {
      await guard?.();
      cards.push(c);
      return c;
    });
  }

  update(id: string, i: Pick<CardInput, "front" | "back" | "kind">): Promise<Card> {
    return this.change((cards) => {
      const c = cards.find((x) => x.id === id);
      if (!c) throw new CardNotFound();
      Object.assign(c, { front: i.front, back: i.back, kind: i.kind, updatedAt: new Date().toISOString() });
      return c;
    });
  }

  /** Xóa thẻ. Thẻ còn kết quả ôn chưa ghi vào đồ thị thì không xóa mà trả thẻ đó, để ghi nốt rồi xóa lại. */
  remove(id: string): Promise<Card | null> {
    return this.change((cards) => {
      const i = cards.findIndex((x) => x.id === id);
      if (i < 0) throw new CardNotFound();
      if (cards[i].pending?.length) return cards[i];
      cards.splice(i, 1);
      return null;
    });
  }

  /**
   * Chấm một lần ôn. expectReps: số lần ôn của thẻ lúc người học xem nó; thẻ đã được chấm từ đó (bấm lại sau lỗi mạng, hay
   * tab khác) thì ném ReviewConflict, không chấm thêm lần nữa.
   */
  /** shown: mặt trước/sau người học đã xem; thẻ đã được sửa từ đó (tab khác) thì không chấm theo câu hỏi cũ. */
  review(id: string, rating: Rating, now = new Date(), expectReps?: number, shown?: { front: string; back: string }): Promise<Card> {
    return this.change((cards) => {
      const c = cards.find((x) => x.id === id);
      if (!c) throw new CardNotFound();
      if (expectReps !== undefined && c.srs.reps !== expectReps) throw new ReviewConflict();
      if (shown && (shown.front !== c.front || shown.back !== c.back)) throw new ReviewConflict("Thẻ vừa được sửa ở nơi khác; xem lại nội dung mới rồi chấm.");
      c.srs = rateSrs(c.srs, rating, now);
      c.updatedAt = now.toISOString();
      if (c.claimId) c.pending = [...(c.pending ?? []), { op: `review:${c.id}:${c.srs.reps}`, claimId: c.claimId, correct: rating >= 3, at: now.toISOString() }];
      return c;
    });
  }

  /** Đồ thị đã nhận kết quả ôn op của thẻ: bỏ khỏi danh sách chờ. */
  settled(id: string, op: string): Promise<void> {
    return this.change((cards) => {
      const c = cards.find((x) => x.id === id);
      if (c) c.pending = (c.pending ?? []).filter((x) => x.op !== op);
    });
  }

  /** Môn bị xóa: thẻ vẫn giữ, thành "chưa xếp môn". Trả số thẻ đã đổi. */
  clearSubject(subjectId: string): Promise<number> {
    return this.change((cards) => {
      let n = 0;
      for (const c of cards) if (c.subjectId === subjectId) { c.subjectId = null; n++; }
      return n;
    });
  }

  /** Mệnh đề bị xóa khỏi đồ thị: thẻ vẫn giữ, chỉ bỏ liên kết. Trả số thẻ đã đổi. */
  unlinkClaims(ids: string[]): Promise<number> {
    const gone = new Set(ids);
    return this.change((cards) => {
      let n = 0;
      for (const c of cards) if (c.claimId && gone.has(c.claimId)) { c.claimId = null; n++; }
      return n;
    });
  }
}
