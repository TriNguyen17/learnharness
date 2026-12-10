import { useEffect, useState } from "react";
import type { Session } from "../../shared/schemas";

/** Chữ AI đang viết dở của lượt đang chạy; mất khi lượt xong (bản lưu thay vào) hoặc lượt khác bắt đầu. */
export type Draft = { startedAt: string | null; text: string };

const stillRunning = (s: Session, d: Draft) => s.turn.status === "running" && s.turn.startedAt === d.startedAt;

/** Theo dõi một buổi học qua SSE; EventSource tự nối lại khi mất kết nối. */
export function useSession(id: string): { session: Session | null; connected: boolean; draft: Draft | null } {
  const [session, setSession] = useState<Session | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    setSession(null);
    setDraft(null);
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
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, [id]);
  return { session, connected, draft };
}
