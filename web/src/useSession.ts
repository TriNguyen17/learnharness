import { useEffect, useState } from "react";
import type { Session } from "../../shared/schemas";

/** Theo dõi một buổi học qua SSE; EventSource tự nối lại khi mất kết nối. */
export function useSession(id: string): { session: Session | null; connected: boolean } {
  const [session, setSession] = useState<Session | null>(null);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    setSession(null);
    const es = new EventSource(`/api/sessions/${id}/events`);
    es.addEventListener("session", (e) => setSession(JSON.parse((e as MessageEvent).data)));
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, [id]);
  return { session, connected };
}
