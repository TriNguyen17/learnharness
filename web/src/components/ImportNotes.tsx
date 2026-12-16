import { FileText, Loader2, NotebookPen } from "lucide-react";
import { MAX_IMPORT_NOTES } from "../../../shared/filetypes";
import { useEffect, useRef, useState } from "react";
import type { Subject } from "../../../server/store/subjects";
import { api } from "../api";
import { relTime } from "../labels";
import { cn } from "../lib/cn";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";
import { Input, Label, Select } from "./ui/field";

const MAX = MAX_IMPORT_NOTES;
const STATUS = { new: "mới", changed: "đã sửa từ lần nhập trước", imported: "đã nhập" } as const;

/**
 * Lựa chọn sau khi nhận một danh sách mới (tìm kiếm): danh sách từ vault khác vault của các note đã chọn (tab khác vừa đổi
 * Cài đặt) thì bỏ hết lựa chọn, kẻo đường dẫn chọn ở vault cũ bị nhập từ vault mới.
 */
export function pickedAfter(cur: { vault: string | null; picked: Set<string> }, listVault: string | null): { vault: string | null; picked: Set<string>; notice: string | null } {
  if (listVault === cur.vault) return { ...cur, notice: null };
  return { vault: listVault, picked: new Set(), notice: cur.picked.size ? "Vault Obsidian vừa được đổi trong Cài đặt; đã bỏ các ghi chú đã chọn ở vault cũ. Hãy chọn lại." : null };
}

/** Nhập ghi chú tự viết vào đồ thị: chọn note trong vault Obsidian, hoặc chọn file .md/.txt trên máy (không cần Obsidian). */
export function ImportNotes({ open, subjects, onClose, onDone }: { open: boolean; subjects: Subject[]; onClose: () => void; onDone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // File chọn trên máy; có file thì nhập các file này thay cho note trong vault.
  const [files, setFiles] = useState<File[]>([]);
  const [list, setList] = useState<Awaited<ReturnType<typeof api.vaultNotes>> | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [subjectId, setSubjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  // Vault của các note đang chọn: yêu cầu nhập gửi đúng vault này, không theo danh sách vừa tải.
  const vault = useRef<string | null>(null);
  // Một mã cho mỗi lần mở, tìm kiếm và đóng: phản hồi của lần cũ về muộn (kể cả của lần mở trước) thì bỏ.
  const gen = useRef(0);
  // Từ khóa của danh sách đang hiện, để "Xem thêm" tải tiếp đúng danh sách đó.
  const shownQ = useRef("");
  const search = (text: string, more = false) => {
    const my = ++gen.current;
    const offset = more && list ? list.notes.length : 0;
    api.vaultNotes(text, offset).then((l) => {
      if (my !== gen.current) return;
      shownQ.current = text;
      // Trang tiếp của cùng vault thì nối vào; vault đã đổi thì thay cả danh sách.
      setList((cur) => (more && cur && cur.vault === l.vault ? { ...l, notes: [...cur.notes, ...l.notes] } : l));
      const from = vault.current;
      vault.current = l.vault;
      setPicked((cur) => {
        const next = pickedAfter({ vault: from, picked: cur }, l.vault);
        if (next.notice) setError(next.notice);
        return next.picked;
      });
    }).catch((e) => { if (my === gen.current) setError((e as Error).message); });
  };

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      const my = ++gen.current;
      setResult(null);
      setError(null);
      setPicked(new Set());
      setList(null);
      setQ("");
      setFiles([]);
      shownQ.current = "";
      api.vaultNotes().then((l) => {
        if (my !== gen.current) return;
        setList(l);
        vault.current = l.vault;
        setPicked(new Set(l.notes.filter((n) => n.status !== "imported").slice(0, 5).map((n) => n.path)));
      }).catch((e) => { if (my === gen.current) setError((e as Error).message); });
      d.showModal();
    } else if (!open && d.open) {
      gen.current++;
      d.close();
    }
  }, [open]);

  const toggle = (p: string) => setPicked((s) => {
    const n = new Set(s);
    if (n.has(p)) n.delete(p); else if (n.size < MAX) n.add(p);
    return n;
  });
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.importNotes(files.length ? { files: files.slice(0, MAX), subjectId: subjectId || null } : { paths: [...picked], subjectId: subjectId || null, vault: vault.current ?? undefined });
      setResult(`Đã đọc ${r.notes} ghi chú: thêm ${r.added} mệnh đề mới, cập nhật ${r.touched - r.added} mệnh đề đã có.`);
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className="m-auto w-[620px] rounded-xl border border-line-strong bg-surface p-0 text-text shadow-[0_30px_80px_-20px_#000] backdrop:bg-black/60 backdrop:backdrop-blur-[2px]">
      <div className="flex flex-col gap-4 p-5">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><NotebookPen className="size-4 text-star" />Nhập ghi chú vào đồ thị</h2>
        <p className="text-[13px] text-muted">AI đọc ghi chú bạn tự viết, rút các mệnh đề và nối với kiến thức đã có. Mỗi lần tối đa {MAX} ghi chú; ghi chú dài tốn nhiều hạn mức hơn.</p>
        {files.length > 0 ? (
          <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto">
            {files.slice(0, MAX).map((f) => <li key={f.name} className="flex items-center gap-2 text-[13px]"><FileText className="size-3.5 text-muted" />{f.name}</li>)}
          </ul>
        ) : !list ? <p className="flex items-center gap-2 text-[13px] text-muted"><Loader2 className="size-4 animate-spin" />Đang đọc vault…</p>
          : !list.vault ? <p className="rounded-lg border border-line px-4 py-3 text-[13px] text-muted">Chưa đặt vault Obsidian trong Cài đặt. Bấm "Chọn file .md/.txt" bên dưới để nhập ghi chú có trên máy.</p>
          : (
            <div>
              <p className="mb-1.5 text-xs text-faint">Vault: {list.vault} · đã chọn <span className="tabular">{picked.size}/{MAX}</span></p>
              <form className="mb-1.5" onSubmit={(e) => { e.preventDefault(); search(q); }}>
                <Input type="search" className="h-8 text-[13px]" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm ghi chú theo tên hoặc thư mục (Enter)" aria-label="Tìm ghi chú trong vault" />
              </form>
              {list.total > list.notes.length && <p className="mb-1.5 text-xs text-faint">Đang hiện {list.notes.length} trong <span className="tabular">{list.total}</span> ghi chú (khớp đúng tên lên đầu, rồi mới sửa trước).</p>}
              <ul className="flex max-h-72 flex-col overflow-y-auto rounded-lg border border-line">
                {list.notes.map((n) => (
                  <li key={n.path}>
                    <label className={cn("flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2 text-[13px] last:border-0 hover:bg-raised/50", n.status === "imported" && "text-muted")}>
                      <input type="checkbox" checked={picked.has(n.path)} onChange={() => toggle(n.path)} className="size-3.5 accent-[#d2a85b]" />
                      <span className="min-w-0 flex-1 truncate">{n.path}</span>
                      <span className={cn("shrink-0 text-[11px]", n.status === "new" ? "text-star" : n.status === "changed" ? "text-nebula" : "text-faint")}>{STATUS[n.status]}</span>
                      <span className="w-24 shrink-0 text-right text-[11px] text-faint">{relTime(n.mtime)}</span>
                    </label>
                  </li>
                ))}
                {!list.notes.length && <li className="px-3 py-4 text-center text-[13px] text-muted">{q ? "Không có ghi chú nào khớp." : "Vault chưa có ghi chú nào (ngoài thư mục LearnHarness)."}</li>}
                {list.total > list.notes.length && (
                  <li><button type="button" className="w-full cursor-pointer px-3 py-2 text-center text-[12.5px] text-star hover:bg-raised/50" onClick={() => search(shownQ.current, true)}>Xem thêm</button></li>
                )}
              </ul>
            </div>
          )}
        <div>
          <Label htmlFor="imp-subject">Gắn vào môn</Label>
          <Select id="imp-subject" className="h-9" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
            <option value="">Chưa xếp môn</option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>
        {result && <p className="rounded-lg border border-good/30 px-4 py-3 text-[13px] text-good">{result}</p>}
        <ErrorNote message={error} />
        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          <input ref={fileInput} type="file" multiple accept=".md,.markdown,.txt" aria-label="Chọn file ghi chú" className="hidden"
            onChange={(e) => { setFiles([...(e.target.files ?? [])]); setResult(null); setError(null); e.target.value = ""; }} />
          <Button variant="ghost" size="sm" onClick={() => fileInput.current?.click()}><FileText />Chọn file .md/.txt</Button>
          {files.length > 0 && <Button variant="ghost" size="sm" onClick={() => setFiles([])}>Bỏ file đã chọn</Button>}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>{result ? "Đóng" : "Hủy"}</Button>
          <Button variant="primary" disabled={busy || (!files.length && !picked.size)} onClick={run}>
            {busy ? <Loader2 className="animate-spin" /> : <NotebookPen />}{busy ? "AI đang đọc ghi chú…" : "Nhập vào đồ thị"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
