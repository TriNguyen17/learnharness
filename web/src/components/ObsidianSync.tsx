import { RefreshCw, Trash2, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { SyncStatus } from "../../../server/obsidian-sync";
import { api } from "../api";
import { relTime } from "../labels";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";

/** Mục Cài đặt: lần đồng bộ cuối, lỗi gần nhất, nút đồng bộ ngay. */
export function ObsidianSyncRow({ vaultSet }: { vaultSet: boolean }) {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.obsidianSync().then(setSt).catch((e) => setError((e as Error).message)); }, [vaultSet]);
  const now = async () => {
    setBusy(true);
    setError(null);
    try {
      setSt(await api.obsidianSyncNow());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!vaultSet) return <p className="text-[13px] text-muted">Nhập đường dẫn vault ở trên để bật.</p>;
  return (
    <div className="flex flex-col gap-2.5 text-[13px]">
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={now} disabled={busy}><RefreshCw className={busy ? "animate-spin" : ""} />Đồng bộ ngay</Button>
        <span className="text-muted">{st?.lastSync ? `Lần cuối: ${relTime(st.lastSync)}` : "Chưa đồng bộ lần nào"} · tự quét mỗi phút</span>
      </div>
      {!!st?.pendingDeletes.length && <p className="text-star">{st.pendingDeletes.length} mệnh đề có note bị xóa trong Obsidian, đang chờ bạn xác nhận ở trang Đồ thị tri thức.</p>}
      {st?.errors.map((e) => <p key={e} className="text-bad">{e}</p>)}
      <ErrorNote message={error} />
    </div>
  );
}

/** Trang Đồ thị: mệnh đề có note bị xóa trong Obsidian; xóa hẳn khỏi đồ thị hoặc ghi lại note. */
export function PendingDeletes({ onChanged }: { onChanged: () => void }) {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.obsidianSync().then(setSt).catch(() => {}); }, []);
  const items = st?.pendingDeletes ?? [];
  if (!items.length) return null;
  const act = async (action: "delete" | "restore") => {
    setBusy(true);
    setError(null);
    try {
      setSt(await api.obsidianDeletions(items.map((x) => x.id), action));
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="status" className="mx-6 mb-3 flex items-start gap-4 rounded-lg border border-star/30 bg-star-dim px-4 py-3 text-[13px]">
      <div className="min-w-0 flex-1">
        <p className="font-medium text-bright">{items.length} mệnh đề đã bị xóa note trong Obsidian</p>
        <p className="mt-0.5 truncate text-muted" title={items.map((x) => x.text).join("\n")}>{items.slice(0, 3).map((x) => x.text).join(" · ")}{items.length > 3 ? ` · và ${items.length - 3} mệnh đề khác` : ""}</p>
        <p className="mt-0.5 text-faint">Xóa khỏi đồ thị thì mất cả liên kết tiền đề; thẻ ôn vẫn giữ nhưng không còn gắn với mệnh đề.</p>
        <ErrorNote message={error} />
      </div>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => act("restore")}><Undo2 />Khôi phục note</Button>
      <Button size="sm" variant="danger" disabled={busy} onClick={() => act("delete")}><Trash2 />Xóa khỏi đồ thị</Button>
    </div>
  );
}
