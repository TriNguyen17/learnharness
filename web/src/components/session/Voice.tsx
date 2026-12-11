import { Mic, Square, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { speakableText } from "../../voice";

type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void;
};
type RecognitionCtor = new () => Recognition;

const Ctor = (): RecognitionCtor | null => {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

const PRIVACY = "Âm thanh được gửi tới máy chủ nhận dạng giọng nói của trình duyệt (Google hoặc Microsoft), không qua LearnHarness.";

/** Có trong app desktop (Electron): nghe qua một cửa sổ Chrome nhỏ, vì Electron không tự nhận giọng nói được. */
type Desktop = { desktop: true; listen: () => Promise<string | null>; cancelListen?: () => Promise<void> };
const desktop = (): Desktop | null => (window as unknown as { lh?: Desktop }).lh ?? null;

/** Nút micro: nghe tiếng Việt và trả chữ đã nhận ra. Ẩn khi trình duyệt không hỗ trợ. */
export function MicButton({ onText, label = "Nói thay vì gõ", disabled, className }: { onText: (text: string) => void; label?: string; disabled?: boolean; className?: string }) {
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  // Luôn gọi onText mới nhất, để chữ gõ trong lúc đang nghe không bị ghi đè.
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const C = Ctor();
  const lh = desktop();
  // Đang nghe qua cửa sổ Chrome của app desktop không, và nút còn trên trang không.
  const listening = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Gỡ các callback trước khi dừng: stop() vẫn bắn kết quả cuối và onend, mà ô nhập của nút này đã không còn.
      const r = rec.current;
      if (r) { r.onresult = null; r.onerror = null; r.onend = null; r.stop(); }
      // Rời trang hay gửi bài lúc đang nghe: hủy vé nghe để cửa sổ Chrome đóng và tắt micro ngay, thay vì nghe tiếp
      // tới 3 phút và chặn nút micro ở chỗ khác ("Đang nghe ở một cửa sổ khác.").
      if (listening.current) void desktop()?.cancelListen?.();
    };
  }, []);
  if (!C && !lh) return null;

  const toggle = async () => {
    if (lh) {
      // Bấm lại khi đang nghe: hủy phiên nghe (cửa sổ Chrome tự đóng, listen() trả null). Xét bằng cùng ref với bước dọn dẹp.
      if (listening.current) return void lh.cancelListen?.();
      setError(null);
      setOn(true);
      listening.current = true;
      try {
        const text = await lh.listen();
        // Nút đã bị gỡ thì bỏ chữ: ô nhập của nó không còn trên trang.
        if (text && mounted.current) onTextRef.current(text);
      } catch (e) {
        if (mounted.current) setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
      } finally {
        listening.current = false;
        if (mounted.current) setOn(false);
      }
      return;
    }
    if (!C) return;
    if (on) return rec.current?.stop();
    const r = new C();
    r.lang = "vi-VN";
    r.interimResults = false;
    r.continuous = false;
    r.onresult = (e) => {
      let text = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) text += e.results[i][0].transcript;
      if (text.trim()) onTextRef.current(text.trim());
    };
    r.onerror = (e) => setError(e.error === "not-allowed" ? "Trình duyệt chưa cho phép dùng micro." : e.error === "no-speech" ? "Chưa nghe thấy gì." : `Lỗi micro: ${e.error}`);
    r.onend = () => setOn(false);
    rec.current = r;
    setError(null);
    setOn(true);
    try {
      r.start();
    } catch (e) {
      setOn(false);
      setError(`Không bật được micro: ${(e as Error).message}`);
    }
  };

  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <button
        type="button"
        onClick={toggle}
        disabled={disabled}
        title={`${label}. ${PRIVACY}`}
        aria-label={on ? "Dừng nghe" : label}
        aria-pressed={on}
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-full border transition-colors cursor-pointer disabled:opacity-40",
          on ? "border-bad bg-bad/20 text-bad animate-pulse" : "border-line text-muted hover:border-muted hover:text-text",
        )}
      >
        {on ? <Square className="size-3.5" /> : <Mic className="size-4" />}
      </button>
      {error && <span className="text-xs text-bad">{error}</span>}
    </span>
  );
}

/** Đọc to một đoạn Markdown bằng giọng tiếng Việt nếu máy có. */
export function SpeakButton({ markdown }: { markdown: string }) {
  const [speaking, setSpeaking] = useState(false);
  const mine = useRef<SpeechSynthesisUtterance | null>(null);
  // Chỉ dừng đọc khi rời trang và đoạn đang đọc là của nút này.
  useEffect(() => () => { if (mine.current && speechSynthesis.speaking) speechSynthesis.cancel(); }, []);
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const toggle = () => {
    if (speaking) {
      speechSynthesis.cancel();
      return setSpeaking(false);
    }
    const text = speakableText(markdown);
    // Đoạn không có chữ đọc được thì không gọi speak: có máy không bao giờ báo onend và nút kẹt ở "đang đọc".
    if (!text.trim()) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "vi-VN";
    const vi = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith("vi"));
    if (vi) u.voice = vi;
    const done = () => { if (mine.current === u) mine.current = null; setSpeaking(false); };
    u.onend = done;
    u.onerror = done;
    speechSynthesis.cancel();
    mine.current = u;
    speechSynthesis.speak(u);
    setSpeaking(true);
  };
  return (
    <button type="button" onClick={toggle} title={speaking ? "Dừng đọc" : "Đọc to"} aria-label={speaking ? "Dừng đọc" : "Đọc to"} className={cn("inline-flex size-7 items-center justify-center rounded-full text-muted hover:bg-raised hover:text-text cursor-pointer", speaking && "text-nebula")}>
      {speaking ? <Square className="size-3.5" /> : <Volume2 className="size-4" />}
    </button>
  );
}
