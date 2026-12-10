import { randomUUID } from "node:crypto";

type Ticket = { text: string | null; status: "pending" | "done" | "cancelled"; waiters: (() => void)[]; timer: NodeJS.Timeout };
export type VoiceResult = { status: "pending" | "done" | "cancelled" | "missing"; text: string | null };

/**
 * Trung chuyển giọng nói: app desktop tạo vé, cửa sổ Chrome nhỏ nghe rồi gửi chữ vào vé,
 * app chờ lấy chữ. Chỉ giữ trong bộ nhớ, vé tự hết hạn.
 */
export class VoiceRelay {
  private readonly tickets = new Map<string, Ticket>();
  constructor(private readonly ttlMs = 180_000) {}

  create(): string {
    const id = randomUUID().replace(/-/g, "");
    const timer = setTimeout(() => this.drop(id), this.ttlMs);
    timer.unref?.();
    this.tickets.set(id, { text: null, status: "pending", waiters: [], timer });
    return id;
  }

  /** text null nghĩa là người dùng hủy. Trả false nếu vé không còn. */
  put(id: string, text: string | null): boolean {
    const t = this.tickets.get(id);
    if (!t || t.status !== "pending") return false;
    t.text = text?.trim() || null;
    t.status = t.text ? "done" : "cancelled";
    for (const w of t.waiters.splice(0)) w();
    return true;
  }

  /** Xem trạng thái mà không lấy vé (cửa sổ Chrome hỏi xem app đã hủy chưa; vé xong vẫn để app lấy chữ). */
  peek(id: string): VoiceResult["status"] {
    return this.tickets.get(id)?.status ?? "missing";
  }

  /** Chờ tối đa ms; vé xong thì xóa luôn. */
  async wait(id: string, ms: number): Promise<VoiceResult> {
    const t = this.tickets.get(id);
    if (!t) return { status: "missing", text: null };
    if (t.status === "pending") {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, ms);
        t.waiters.push(() => { clearTimeout(timer); done(); });
      });
    }
    if (t.status !== "pending") this.drop(id);
    return { status: t.status, text: t.text };
  }

  private drop(id: string) {
    const t = this.tickets.get(id);
    if (!t) return;
    clearTimeout(t.timer);
    for (const w of t.waiters.splice(0)) w();
    this.tickets.delete(id);
  }
}
