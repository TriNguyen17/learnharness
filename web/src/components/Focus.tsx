import { Coffee, Pause, Play, Square, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { cn } from "../lib/cn";
import { Button } from "./ui/button";
import { Input, Textarea } from "./ui/field";

type Cfg = { enabled: boolean; workMinutes: number; breakMinutes: number };
/** due: hết giờ học, chờ người học bấm nghỉ (hoặc tự nghỉ sau GRACE_MS) thay vì phủ màn hình ngay lúc đang gõ. */
type Phase = "off" | "ritual" | "work" | "due" | "break" | "recall";
const GRACE_MS = 60_000;

/** Tiếng chuông ngắn bằng Web Audio (không cần file âm thanh). */
function chime(): void {
  try {
    const ctx = new AudioContext();
    for (const [i, freq] of [660, 880].entries()) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime + i * 0.22;
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.55);
    }
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    // Không có âm thanh thì thôi; đồng hồ vẫn chạy.
  }
}

type Saved = { phase: Phase; endAt: number; paused: number | null; intention: string };
const storeKey = (id: string) => `lh.focus.state.${id}`;
/** Trạng thái đồng hồ của buổi, để rời trang rồi quay lại vẫn chạy tiếp (mốc giờ là tuyệt đối). */
function loadSaved(id: string): Saved | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(storeKey(id)) ?? "null") as Saved | null;
    return v && v.phase !== "off" && v.phase !== "ritual" ? v : null;
  } catch {
    return null;
  }
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Phiên tập trung trong buổi học: nghi thức đầu buổi, đồng hồ làm việc (Pomodoro), giờ nghỉ cho chế độ lan tỏa,
 * rồi nhẩm lại một ý vừa học. Phút tập trung được ghi lại để xem nhịp học.
 */
export function useFocus(sessionId: string, cfg: Cfg | null, autoRitual: boolean) {
  const [saved] = useState(() => loadSaved(sessionId));
  const [phase, setPhase] = useState<Phase>(saved?.phase ?? "off");
  const [endAt, setEndAt] = useState(saved?.endAt ?? 0);
  const [paused, setPaused] = useState<number | null>(saved?.paused ?? null);
  const [now, setNow] = useState(Date.now());
  const [intention, setIntention] = useState(saved?.intention ?? "");

  useEffect(() => {
    if (phase === "off" || phase === "ritual") sessionStorage.removeItem(storeKey(sessionId));
    else sessionStorage.setItem(storeKey(sessionId), JSON.stringify({ phase, endAt, paused, intention } satisfies Saved));
  }, [sessionId, phase, endAt, paused, intention]);

  // Mỗi buổi chỉ tự mời một lần trong lần mở app này, và không mời khi đang có phiên chạy dở (mời sẽ xóa đồng hồ đó).
  // Xét phase hiện tại chứ không chỉ phiên đã lưu lúc mount: trang không mount lại khi bỏ ?e= khỏi địa chỉ.
  useEffect(() => {
    if (!cfg?.enabled || !autoRitual) return;
    const key = `lh.focus.asked.${sessionId}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    setPhase((p) => (p === "off" ? "ritual" : p));
  }, [cfg?.enabled, autoRitual, sessionId]);

  useEffect(() => {
    if (phase !== "work" && phase !== "due" && phase !== "break") return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [phase]);

  const log = (minutes: number) => { if (minutes >= 1) void api.logFocus({ sessionId, minutes: Math.min(180, Math.round(minutes)), intention }).catch(() => {}); };
  const remaining = paused ?? endAt - now;

  useEffect(() => {
    if (!cfg || paused !== null || remaining > 0) return;
    if (phase === "work") {
      log(cfg.workMinutes);
      chime();
      setEndAt(Date.now() + GRACE_MS);
      setPhase("due");
    } else if (phase === "due") {
      setEndAt(Date.now() + cfg.breakMinutes * 60_000);
      setPhase("break");
    } else if (phase === "break") setPhase("recall");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, phase, paused]);

  const start = (text: string) => {
    if (!cfg) return;
    setIntention(text.trim());
    setPaused(null);
    setEndAt(Date.now() + cfg.workMinutes * 60_000);
    setNow(Date.now());
    setPhase("work");
  };
  const stop = () => {
    if (phase === "work" && cfg) log((cfg.workMinutes * 60_000 - remaining) / 60_000);
    setPaused(null);
    setPhase("off");
  };
  return {
    phase, remaining, paused: paused !== null, intention, cfg,
    openRitual: () => setPhase("ritual"),
    start,
    pause: () => setPaused(endAt - Date.now()),
    resume: () => { if (paused !== null) { const t = Date.now(); setEndAt(t + paused); setNow(t); setPaused(null); } },
    stop,
    endBreak: () => setPhase("recall"),
    takeBreak: () => { if (cfg) { setEndAt(Date.now() + cfg.breakMinutes * 60_000); setNow(Date.now()); setPhase("break"); } },
    again: () => start(intention),
    close: () => setPhase("off"),
  };
}
export type FocusState = ReturnType<typeof useFocus>;

export function FocusRitual({ f }: { f: FocusState }) {
  if (f.phase !== "ritual" || !f.cfg) return null;
  // Mỗi lần mở là một hộp mới: không giữ chữ và dấu tích của lần trước.
  return <RitualCard f={f} cfg={f.cfg} />;
}

function RitualCard({ f, cfg }: { f: FocusState; cfg: Cfg }) {
  const [text, setText] = useState(f.intention);
  const [checks, setChecks] = useState([false, false, false]);
  const items = ["Tắt thông báo trên máy và điện thoại", "Để điện thoại ngoài tầm tay", "Có sẵn giấy bút để nháp"];
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-[2px]">
      <div className="w-[480px] rounded-xl border border-line-strong bg-surface p-6 shadow-[0_30px_80px_-20px_#000]">
        <p className="flex items-center gap-2 text-[15px] font-semibold text-bright"><Timer className="size-4 text-star" />Bắt đầu phiên tập trung</p>
        <p className="mt-1 text-[13px] text-muted">{cfg.workMinutes} phút học sâu, rồi nghỉ {cfg.breakMinutes} phút để não nối ý (chế độ lan tỏa).</p>
        <label className="mt-4 block text-[13px] font-medium">Phiên này mình muốn hiểu…</label>
        <Input className="mt-1.5" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Ví dụ: vì sao đạo hàm là giới hạn" onKeyDown={(e) => { if (e.key === "Enter") f.start(text); }} />
        <ul className="mt-4 flex flex-col gap-2">
          {items.map((x, i) => (
            <li key={x}>
              <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-text">
                <input type="checkbox" checked={checks[i]} onChange={() => setChecks(checks.map((c, j) => (j === i ? !c : c)))} className="size-3.5 accent-[#d2a85b]" />{x}
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={f.close}>Bỏ qua</Button>
          <Button variant="primary" onClick={() => f.start(text)}><Play />Bắt đầu {cfg.workMinutes} phút</Button>
        </div>
      </div>
    </div>
  );
}

/** Đồng hồ nhỏ ở đầu trang buổi học. */
export function FocusTimer({ f }: { f: FocusState }) {
  if (!f.cfg?.enabled) return null;
  if (f.phase === "off" || f.phase === "ritual" || f.phase === "recall") {
    return <Button size="sm" variant="ghost" onClick={f.openRitual} title="Phiên tập trung Pomodoro"><Timer />Tập trung</Button>;
  }
  return (
    <div className={cn("flex h-7 items-center gap-1 rounded-md border px-2 text-xs", f.phase === "break" || f.phase === "due" ? "border-good/40 text-good" : "border-star/40 text-star")} title={f.intention || undefined}>
      {f.phase === "break" ? <Coffee className="size-3.5" /> : <Timer className="size-3.5" />}
      <span className="tabular w-11 text-center">{mmss(f.remaining)}</span>
      {f.phase === "work" && (f.paused
        ? <button type="button" aria-label="Tiếp tục" onClick={f.resume} className="cursor-pointer rounded p-0.5 hover:bg-raised"><Play className="size-3.5" /></button>
        : <button type="button" aria-label="Tạm dừng" onClick={f.pause} className="cursor-pointer rounded p-0.5 hover:bg-raised"><Pause className="size-3.5" /></button>)}
      <button type="button" aria-label="Dừng phiên" onClick={f.stop} className="cursor-pointer rounded p-0.5 hover:bg-raised"><Square className="size-3" /></button>
    </div>
  );
}

/** Giờ nghỉ: rời màn hình để chế độ lan tỏa làm việc. Hết giờ học thì nhắc bằng một thanh nhỏ trước, không che ngay chỗ đang gõ. */
export function BreakOverlay({ f }: { f: FocusState }) {
  if (f.phase === "due") {
    return (
      <div role="status" className="fixed top-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-good/40 bg-surface px-4 py-2.5 text-[13.5px] shadow-[0_20px_50px_-20px_#000]">
        <Coffee className="size-4 text-good" />
        <span className="text-text">Hết {f.cfg?.workMinutes} phút học. Viết nốt câu đang dở rồi nghỉ; tự nghỉ sau <span className="tabular text-good">{mmss(f.remaining)}</span>.</span>
        <Button size="sm" variant="primary" onClick={f.takeBreak}>Nghỉ ngay</Button>
      </div>
    );
  }
  if (f.phase !== "break") return null;
  return (
    <div className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-5 bg-void/95 px-6 text-center">
      <Coffee className="size-10 text-good" />
      <p className="text-[22px] font-semibold text-bright">Nghỉ {f.cfg?.breakMinutes} phút</p>
      <p className="tabular text-[40px] text-good">{mmss(f.remaining)}</p>
      <ul className="flex max-w-[52ch] flex-col gap-2 text-[14px] text-muted">
        <li>Đứng dậy, đi lại, uống nước. Đừng lướt điện thoại.</li>
        <li>Nhắm mắt, nhẩm lại 1–3 ý vừa học mà không nhìn màn hình.</li>
        <li>Lúc nghỉ, não vẫn nối các ý với nhau (chế độ lan tỏa); ý hay hay đến lúc này.</li>
      </ul>
      <Button variant="ghost" onClick={f.endBreak}>Quay lại học</Button>
    </div>
  );
}

/** Sau giờ nghỉ: viết lại một ý vừa học (truy hồi), lưu vào buổi học. */
export function RecallPrompt({ f, onSave }: { f: FocusState; onSave: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  if (f.phase !== "recall") return null;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-good/30 bg-surface p-5">
      <p className="text-[13.5px] text-text">Trước khi học tiếp: viết lại một ý vừa học, bằng lời của bạn, không nhìn bài.</p>
      <Textarea rows={2} autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={f.close}>Bỏ qua</Button>
        <Button size="sm" onClick={f.again}><Timer />Bỏ qua và tập trung tiếp</Button>
        <Button variant="primary" size="sm" disabled={busy || !text.trim()} onClick={async () => { setBusy(true); try { if (await onSave(text)) { setText(""); f.again(); } } finally { setBusy(false); } }}>Lưu và tập trung tiếp</Button>
      </div>
    </div>
  );
}
