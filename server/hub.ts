import type { Session } from "../shared/schemas";

type Listener = (s: Session) => void;

/** Phát session mới cho người nghe (SSE) và giữ AbortController của lượt đang chạy. */
export class SessionHub {
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly controllers = new Map<string, AbortController>();

  /** id "*" nghe mọi session. Trả hàm hủy đăng ký. */
  subscribe(id: string, fn: Listener): () => void {
    let set = this.listeners.get(id);
    if (!set) this.listeners.set(id, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) this.listeners.delete(id);
    };
  }

  publish(s: Session): void {
    for (const key of [s.id, "*"]) {
      for (const fn of this.listeners.get(key) ?? []) {
        try {
          fn(s);
        } catch (e) {
          console.error("hub listener lỗi:", e);
        }
      }
    }
  }

  setController(id: string, c: AbortController): void {
    this.controllers.set(id, c);
  }

  controller(id: string): AbortController | undefined {
    return this.controllers.get(id);
  }

  clear(id: string): void {
    this.controllers.delete(id);
  }
}
