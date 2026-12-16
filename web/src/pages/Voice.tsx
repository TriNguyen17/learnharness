import { Mic, MicOff, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Logo } from "../components/Logo";
import { Button } from "../components/ui/button";
import { cn } from "../lib/cn";

type Rec = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void;
};

const post = (id: string, text: string | null) =>
  fetch(`/api/voice/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });

const LOST = "Phiên nghe đã hết (app vừa khởi động lại hoặc chờ quá lâu), không gửi về app được nữa. Chép chữ dưới đây rồi dán vào app, hoặc Hủy để bỏ.";

/**
 * Sau một lần hỏi trạng thái phiên nghe (status null: không gọi được server, fails lần liền): null là nghe tiếp, "close" là
 * đóng cửa sổ, còn lại là lời báo: tắt micro nhưng giữ cửa sổ và chữ chưa gửi. App chủ động hủy thì vẫn đóng.
 */
export function afterPoll(status: string | null, fails: number, text: string): string | null {
  const over = status ? status === "cancelled" || status === "missing" : fails >= 3;
  if (!over) return null;
  if (!text || status === "cancelled") return "close";
  // Vé chỉ ở trong bộ nhớ server: "missing" là server đã khởi động lại hay vé hết hạn, gửi lại cũng 404.
  return status ? LOST : "Mất kết nối với app. Chữ vẫn còn ở đây: bấm Gửi khi app chạy lại, hoặc Hủy để bỏ.";
}

/**
 * Cửa sổ Chrome nhỏ mà app desktop mở khi bấm mic: nghe tiếng Việt, gửi chữ về app rồi tự đóng.
 * Chrome nhận giọng nói bằng máy chủ của Google.
 */
export function VoicePage({ id }: { id: string }) {
  const [final, setFinal] = useState("");
  const [interim, setInterim] = useState("");
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sent = useRef(false);
  const rec = useRef<Rec | null>(null);
  const text = `${final} ${interim}`.trim();
  // Chữ đang có, cho bộ theo dõi kết nối (chạy trong effect, không thấy giá trị mới của state).
  const textRef = useRef(text);
  textRef.current = text;

  const finish = async (value: string | null) => {
    if (sent.current) return;
    sent.current = true;
    rec.current?.stop();
    // Gửi chữ không được (server bận, mất kết nối): giữ cửa sổ và chữ để bấm Gửi lại, không đóng mất câu vừa nói.
    const res = await post(id, value).then((r) => r.status, () => 0);
    if (res !== 200 && value !== null) {
      sent.current = false;
      setError(res === 404 ? LOST : "Chưa gửi được chữ về app. Bấm Gửi để thử lại.");
      return;
    }
    window.close();
  };

  const start = () => {
    const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
    const C = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!C) return setError("Trình duyệt này không nhận giọng nói được.");
    const r = new C();
    r.lang = "vi-VN";
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => {
      let f = "", i = "";
      for (let k = 0; k < e.results.length; k++) (e.results[k].isFinal ? (f += e.results[k][0].transcript) : (i += e.results[k][0].transcript));
      setFinal(f.trim());
      setInterim(i.trim());
    };
    r.onerror = (e) => setError(e.error === "not-allowed" ? "Chrome chưa được phép dùng micro. Bấm biểu tượng ổ khóa trên thanh địa chỉ để cho phép." : e.error === "no-speech" ? "Chưa nghe thấy gì. Bấm mic để nói lại." : `Lỗi micro: ${e.error}`);
    r.onend = () => setListening(false);
    // Phiên nghe cũ (nếu còn) thôi báo về trước khi dừng, để onend của nó không tắt trạng thái của phiên mới.
    const old = rec.current;
    if (old) { old.onresult = null; old.onerror = null; old.onend = null; old.stop(); }
    rec.current = r;
    setError(null);
    try {
      r.start();
      setListening(true);
    } catch (e) {
      setError(`Lỗi micro: ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    document.title = "LearnHarness: đang nghe";
    start();
    const cancel = () => { if (!sent.current) navigator.sendBeacon(`/api/voice/${id}/cancel`); };
    window.addEventListener("pagehide", cancel);
    // App hủy phiên nghe (bấm lại nút mic), vé hết hạn, hoặc server đã tắt (mất kết nối 3 lần liền):
    // thôi nghe và đóng cửa sổ, không để micro mở.
    let fails = 0;
    const poll = async () => {
      if (sent.current) return;
      const r = await fetch(`/api/voice/${id}/state`).then((x) => (x.ok ? (x.json() as Promise<{ status: string }>) : null), () => null).catch(() => null);
      fails = r ? 0 : fails + 1;
      const next = afterPoll(r?.status ?? null, fails, textRef.current);
      if (next && !sent.current) {
        rec.current?.stop();
        if (next !== "close") return setError(next);
        sent.current = true;
        window.close();
      }
    };
    const watch = setInterval(() => void poll(), 1000);
    return () => {
      clearInterval(watch);
      window.removeEventListener("pagehide", cancel);
      rec.current?.stop();
    };
  }, [id]);

  // Nói xong một câu thì tự gửi.
  useEffect(() => {
    if (!listening && final && !error) void finish(final);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listening, final, error]);

  return (
    <div data-voice className="flex h-screen flex-col items-center justify-center gap-5 px-6 text-center">
      <div className="flex items-center gap-2 text-xs text-faint"><Logo className="size-4" />LearnHarness</div>
      <button type="button" onClick={() => (listening ? rec.current?.stop() : start())} aria-label={listening ? "Dừng nghe" : "Nói lại"}
        className={cn("relative flex size-20 cursor-pointer items-center justify-center rounded-full border transition-colors",
          listening ? "border-star/60 bg-star-dim text-star" : "border-line-strong bg-raised text-muted hover:text-text")}>
        {listening && <span className="absolute inset-0 animate-ping rounded-full border border-star/40" />}
        {listening ? <Mic className="size-8" /> : <MicOff className="size-8" />}
      </button>
      <p className={cn("min-h-12 max-w-[40ch] text-[15px] leading-relaxed", text ? "text-bright" : "text-muted")}>
        {error ?? (text || (listening ? "Đang nghe, bạn nói đi…" : "Bấm mic để nói"))}
      </p>
      {/* Đang báo lỗi thì chữ vẫn hiện, để gửi lại hay chép tay. */}
      {error && text && <p className="max-w-[40ch] select-all text-[15px] leading-relaxed text-bright">{text}</p>}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => void finish(null)}><X />Hủy</Button>
        <Button variant="primary" disabled={!text} onClick={() => void finish(text)}><Send />Gửi</Button>
      </div>
    </div>
  );
}
