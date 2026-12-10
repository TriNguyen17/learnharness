import { useEffect, useState } from "react";
import type { Draft } from "../../shared/draft";
import type { Session } from "../../shared/schemas";
import { ApiError, api } from "./api";

// Bản nháp mất khi lượt xong (bản lưu thay vào) hoặc lượt khác bắt đầu.

const stillRunning = (s: Session, d: Draft) => s.turn.status === "running" && s.turn.startedAt === d.startedAt;

/** Theo dõi một buổi học qua SSE; EventSource tự nối lại khi mất kết nối. */
export function useSession(id: string): { session: Session | null; connected: boolean; draft: Draft | null; error: string | null } {
  const [session, setSession] = useState<Session | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setSession(null);
    setDraft(null);
    setConnected(false);
    setError(null);
    let current: Session | null = null;
    const es = new EventSource(`/api/sessions/${id}/events`);
    es.addEventListener("session", (e) => {
      const s: Session = JSON.parse((e as MessageEvent).data);
      current = s;
      setSession(s);
      setDraft((d) => (d && stillRunning(s, d) ? d : null));
    });
    es.addEventListener("draft", (e) => {
      const d: Draft = JSON.parse((e as MessageEvent).data);
      if (current && stillRunning(current, d)) setDraft(d);
    });
    es.onopen = () => setConnected(true);
    es.onerror = () => {
      setConnected(false);
      // Chưa nhận được buổi học nào mà kết nối lỗi: hỏi thẳng xem buổi có tồn tại không, để không thử lại mãi.
      if (current === null) {
        api.session(id).catch((e) => {
          if (e instanceof ApiError && e.status === 404) {
            es.close();
            setError("Không tìm thấy buổi học này. Có thể nó đã bị xóa.");
          }
        });
      }
    };
    return () => es.close();
  }, [id]);
  return { session, connected, draft, error };
}
