import { CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { cn } from "../lib/cn";
import { askConfirm } from "./ConfirmDialog";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";
import { Textarea } from "./ui/field";

type P = { name: string; text: string; original: string; edited: boolean; outdated: boolean };

/**
 * Trình soạn sau khi một lần lưu (hay khôi phục) trả về p. sent: phiên mở và chữ lúc bấm lưu. Người học đã mở prompt khác thì
 * null: phản hồi không được thay trình soạn, kẻo chữ của prompt kia bị lưu nhầm vào prompt này. Gõ thêm trong lúc lưu thì giữ
 * chữ đang gõ (vẫn là thay đổi chưa lưu).
 */
export function afterSave(sent: { gen: number; before: string }, gen: number, typed: string, p: P): { cur: P; text: string } | null {
  if (gen !== sent.gen) return null;
  return { cur: p, text: typed === sent.before ? p.text : typed };
}

/** Xem và sửa prompt hệ thống của từng vai AI. Bản sửa lưu riêng trong thư mục dữ liệu; khôi phục là về bản gốc. */
export function PromptEditor() {
  const [list, setList] = useState<{ name: string; edited: boolean; outdated: boolean }[]>([]);
  const [cur, setCur] = useState<P | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => api.prompts().then(setList).catch((e) => setErr((e as Error).message));
  useEffect(() => { void refresh(); }, []);
  // Mỗi lần mở một mã: mở prompt A rồi B nhanh, A về sau thì bỏ.
  const opening = useRef(0);
  const open = async (name: string) => {
    if (cur && text !== cur.text && !(await askConfirm("Bỏ các chỗ chưa lưu trong prompt đang sửa?", { confirmLabel: "Bỏ" }))) return;
    const g = ++opening.current;
    try {
      const p = await api.prompt(name);
      if (g !== opening.current) return;
      setCur(p);
      setText(p.text);
      setSaved(false);
      setErr(null);
    } catch (e) { setErr((e as Error).message); }
  };
  const act = async (fn: () => Promise<P>) => {
    setBusy(true);
    setErr(null);
    const sent = { gen: opening.current, before: text };
    try {
      const p = await fn();
      void refresh();
      if (opening.current !== sent.gen) return;
      setCur(p);
      // Hàm cập nhật chạy lúc render: người học có thể đã mở prompt khác sau dòng kiểm ở trên, khi đó giữ chữ đang có.
      setText((t) => afterSave(sent, opening.current, t, p)?.text ?? t);
      setSaved(true);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const dirty = !!cur && text !== cur.text;
  return (
    <div className="flex gap-4 px-5 py-4">
      <ul className="flex w-44 shrink-0 flex-col gap-0.5">
        {list.map((p) => (
          <li key={p.name}>
            <button type="button" onClick={() => void open(p.name)}
              className={cn("flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-left font-mono text-[12.5px]", cur?.name === p.name ? "bg-raised text-bright" : "text-muted hover:bg-raised/60 hover:text-text")}>
              {p.name}{p.outdated ? <span className="text-[10.5px] text-bad" title="Bản gốc đã đổi sau lần bạn sửa">gốc đã đổi</span> : p.edited && <span className="text-[10.5px] text-star" title="Đã sửa">đã sửa</span>}
            </button>
          </li>
        ))}
      </ul>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {cur ? (
          <>
            {cur.outdated && (
              <div role="status" className="rounded-md border border-star/40 bg-star/10 px-3 py-2 text-[12.5px] text-text">
                Bản gốc của prompt này đã đổi sau lần bạn sửa: app có thể đã thêm hay đổi trường AI phải ghi, nên bản sửa cũ có thể
                làm AI trả lời lệch định dạng. Xem bản gốc mới rồi sửa lại và lưu, hoặc khôi phục bản gốc.
                <details className="mt-1.5"><summary className="cursor-pointer text-star">Xem bản gốc mới</summary>
                  <pre className="mt-1.5 max-h-64 overflow-auto whitespace-pre-wrap font-mono text-[12px] text-muted">{cur.original}</pre>
                </details>
              </div>
            )}
            <Textarea aria-label={`Prompt ${cur.name}`} rows={22} value={text} onChange={(e) => { setText(e.target.value); setSaved(false); }} className="font-mono text-[12.5px] leading-relaxed" spellCheck={false} />
            <ErrorNote message={err} />
            <div className="flex items-center gap-2">
              {saved && !dirty && <span className="flex items-center gap-1.5 text-[12.5px] text-good"><CheckCircle2 className="size-4" />Đã lưu, áp dụng từ lượt AI kế tiếp</span>}
              <span className="ml-auto" />
              <Button size="sm" disabled={busy || (!cur.edited && !dirty)} onClick={async () => {
                if (await askConfirm(`Khôi phục prompt "${cur.name}" về bản gốc? Bản sửa của bạn sẽ mất.`, { confirmLabel: "Khôi phục", danger: true })) void act(() => api.resetPrompt(cur.name));
              }}><RotateCcw />Khôi phục bản gốc</Button>
              <Button size="sm" variant="primary" disabled={busy || !dirty || !text.trim()} onClick={() => void act(() => api.savePrompt(cur.name, text))}>{busy && <Loader2 className="animate-spin" />}Lưu prompt</Button>
            </div>
          </>
        ) : (
          <p className="text-[13px] text-muted">Chọn một prompt bên trái để xem. <span className="font-mono">shared</span> là luật dạy chung cho mọi vai dạy học; các file khác là hướng dẫn riêng của từng vai. Sửa sai có thể làm AI trả lời lệch định dạng: khi đó bấm "Khôi phục bản gốc".</p>
        )}
        {!cur && <ErrorNote message={err} />}
      </div>
    </div>
  );
}
