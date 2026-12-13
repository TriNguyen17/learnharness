import type { Draft } from "../shared/draft";
import type { Session } from "../shared/schemas";

export type { Draft };

/** Người nghe theo id; id "*" nghe mọi id. Lỗi của một người nghe không chặn người khác. */
class Listeners<T> {
  private readonly byId = new Map<string, Set<(v: T) => void>>();

  on(id: string, fn: (v: T) => void): () => void {
    let set = this.byId.get(id);
    if (!set) this.byId.set(id, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) this.byId.delete(id);
    };
  }

  emit(ids: string[], v: T): void {
    for (const id of ids) {
      for (const fn of this.byId.get(id) ?? []) {
        try {
          fn(v);
        } catch (e) {
          console.error("hub listener lỗi:", e);
        }
      }
    }
  }
}

/** Phát session mới cho người nghe (SSE) và giữ AbortController của lượt đang chạy. */
export class SessionHub {
  private readonly sessions = new Listeners<Session>();
  private readonly drafts = new Listeners<Draft>();
  private readonly controllers = new Map<string, AbortController>();
  /** Minh họa đang vẽ: id buổi → id đoạn (bài giảng, lời trả lời, bài luyện) → số lượt vẽ đang chạy cho đoạn đó. */
  private readonly drawing = new Map<string, Map<string, number>>();
  private readonly drawingListeners = new Listeners<string[]>();

  /** id "*" nghe mọi session. Trả hàm hủy đăng ký. */
  subscribe(id: string, fn: (s: Session) => void): () => void {
    return this.sessions.on(id, fn);
  }

  publish(s: Session): void {
    this.sessions.emit([s.id, "*"], s);
  }

  /** Nghe bản nháp của một session. Trả hàm hủy đăng ký. */
  subscribeDraft(id: string, fn: (d: Draft) => void): () => void {
    return this.drafts.on(id, fn);
  }

  publishDraft(id: string, d: Draft): void {
    this.drafts.emit([id], d);
  }

  /** Các đoạn của buổi đang được vẽ minh họa ở nền, để màn hình hiện "đang vẽ" ngay dưới đoạn đó. */
  drawingOf(id: string): string[] {
    return [...(this.drawing.get(id)?.keys() ?? [])];
  }

  /** Bắt đầu (on) hay xong (off) một lượt vẽ cho một đoạn; báo danh sách mới cho người nghe. */
  setDrawing(id: string, eventId: string, on: boolean): void {
    const m = this.drawing.get(id) ?? new Map<string, number>();
    const n = (m.get(eventId) ?? 0) + (on ? 1 : -1);
    if (n > 0) m.set(eventId, n);
    else m.delete(eventId);
    if (m.size) this.drawing.set(id, m);
    else this.drawing.delete(id);
    this.drawingListeners.emit([id], this.drawingOf(id));
  }

  subscribeDrawing(id: string, fn: (ids: string[]) => void): () => void {
    return this.drawingListeners.on(id, fn);
  }

  setController(id: string, c: AbortController): void {
    this.controllers.set(id, c);
  }

  controller(id: string): AbortController | undefined {
    return this.controllers.get(id);
  }

  /** Lúc tắt server: dừng mọi lượt đang chạy (kéo theo tiến trình Claude Code con). */
  abortAll(): void {
    for (const c of this.controllers.values()) c.abort();
  }

  clear(id: string): void {
    this.controllers.delete(id);
  }
}
