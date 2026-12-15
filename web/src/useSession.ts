import { useEffect, useState } from "react";
import type { Draft } from "../../shared/draft";
import type { Session } from "../../shared/schemas";
import { ApiError, api } from "./api";

// Bản nháp mất khi lượt xong (bản lưu thay vào) hoặc lượt khác bắt đầu.

const stillRunning = (s: Session, d: Draft) => s.turn.status === "running" && s.turn.startedAt === d.startedAt;

/**
 * Kết nối tới buổi học lỗi trước khi nhận được gì, và hỏi thẳng API cũng lỗi: trả câu báo để dừng chờ, hoặc null nếu nên
 * chờ tiếp. Không tới được server (mất mạng, server đang khởi động lại; qua proxy của Vite là 502) thì chờ tiếp vì
 * EventSource tự nối lại; server trả lỗi (không có buổi này, file buổi học hỏng…) thì thử lại mãi cũng không khác.
 */
export function loadFailure(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504) return null;
  if (e.status === 404) return "Không tìm thấy buổi học này. Có thể nó đã bị xóa.";
  return `Không mở được buổi học này. ${e.message}`;
}

/** Số lần lỗi máy chủ liên tiếp (file buổi hỏng…) trước khi thôi giữ buổi đang xem và báo lỗi. */
const MAX_FAILURES = 5;

/**
 * Có dừng nối lại và báo lỗi không. Chưa có buổi trên màn hình, hay buổi không còn (404, bị xóa ở tab khác): dừng ngay. Đang
 * xem buổi mà máy chủ lỗi: có thể chỉ thoáng qua, giữ buổi và nối lại; lỗi `failures` lần liền thì dừng. Mất mạng thì không dừng.
 */
export function stopReason(e: unknown, viewing: boolean, failures: number): string | null {
  const msg = loadFailure(e);
  if (!msg || !viewing || (e instanceof ApiError && e.status === 404)) return msg;
  return failures >= MAX_FAILURES ? msg : null;
}

/**
 * Theo dõi một buổi học qua SSE. EventSource tự nối lại khi mất mạng; khi nó đóng hẳn (server hay proxy trả lỗi lúc đang
 * khởi động lại) thì hook tự nối lại sau một lúc, chờ lâu dần tới 15 giây, trừ khi server báo lỗi không thử lại được.
 */
export function useSession(id: string): { session: Session | null; connected: boolean; draft: Draft | null; error: string | null; drawing: string[] } {
  const [session, setSession] = useState<Session | null>(null);
  // Các đoạn đang được vẽ minh họa ở nền (server báo qua SSE).
  const [drawing, setDrawing] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setSession(null);
    setDraft(null);
    setDrawing([]);
    setConnected(false);
    setError(null);
    let current: Session | null = null;
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let wait = 1_000;
    let failures = 0;
    let stopped = false;
    let generation = 0;
    const show = (s: Session) => {
      if (current && s.updatedAt < current.updatedAt) return;
      current = s;
      setSession(s);
      setDraft((d) => (d && stillRunning(s, d) ? d : null));
    };
    const fail = (msg: string) => {
      stopped = true;
      es?.close();
      setError(msg);
    };
    const connect = () => {
      timer = null;
      if (stopped) return;
      const src = new EventSource(`/api/sessions/${id}/events`);
      es = src;
      src.addEventListener("session", (e) => show(JSON.parse((e as MessageEvent).data)));
      src.addEventListener("drawing", (e) => setDrawing(JSON.parse((e as MessageEvent).data)));
      src.addEventListener("draft", (e) => {
        const d: Draft = JSON.parse((e as MessageEvent).data);
        if (current && stillRunning(current, d)) setDraft(d);
      });
      src.onopen = () => {
        // Khi luồng đã nối lại, GET cũ không còn phản ánh tình trạng buổi học.
        generation++;
        wait = 1_000;
        failures = 0;
        setConnected(true);
      };
      src.onerror = () => {
        setConnected(false);
        // Mất luồng thì không còn biết hình nào đang vẽ; nối lại thì server gửi lại danh sách.
        setDrawing([]);
        // Hỏi thẳng buổi học: server báo lỗi không thử lại được (không có buổi này, file hỏng) thì dừng và báo; lấy được thì
        // hiện ngay, không đợi luồng nối lại.
        const g = ++generation;
        api.session(id).then((s) => {
          if (stopped || g !== generation) return;
          failures = 0;
          show(s);
        }, (e) => {
          if (stopped || g !== generation) return;
          // Chỉ đếm lỗi máy chủ trả lời được: lúc mất mạng thì chưa biết gì về file buổi học.
          if (loadFailure(e)) failures++;
          const msg = stopReason(e, current !== null, failures);
          if (!msg) return;
          if (current !== null) {
            current = null;
            setSession(null);
          }
          fail(msg);
        });
        // EventSource đóng hẳn thì không tự nối lại: tự mở luồng mới sau một lúc.
        if (src.readyState === EventSource.CLOSED && !stopped && !timer) {
          timer = setTimeout(connect, wait);
          wait = Math.min(wait * 2, 15_000);
        }
      };
    };
    connect();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      es?.close();
    };
  }, [id]);
  return { session, connected, draft, error, drawing };
}
