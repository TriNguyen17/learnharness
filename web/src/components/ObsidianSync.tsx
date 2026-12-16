import { RefreshCw, Trash2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SyncStatus } from "../../../server/obsidian-sync";
import { api } from "../api";
import { relTime } from "../labels";
import { ErrorNote } from "./ErrorNote";
import { Button } from "./ui/button";

/** Trạng thái đồng bộ (tải lại khi dep đổi) và run() cho một thao tác trả trạng thái mới, kèm busy/lỗi. */
function useSyncStatus(dep?: unknown) {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Mỗi lần dep đổi (đổi vault) là một lượt mới: kết quả về trễ của lượt trước, kể cả của nút "Đồng bộ ngay", bị bỏ qua.
  // Rời trang cũng kết thúc lượt, để thao tác còn chờ không gọi after() (tải lại đồ thị) cho trang đã đóng.
  const gen = useRef(0);
  useEffect(() => {
    const g = ++gen.current;
    setSt(null);
    setError(null);
    setBusy(false);
    api.obsidianSync().then((x) => { if (gen.current === g) setSt(x); }, (e) => { if (gen.current === g) setError((e as Error).message); });
    // gen là bộ đếm lượt, không phải ref của phần tử DOM: tăng lúc dọn là đúng ý.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { gen.current++; };
  }, [dep]);
  const run = async (fn: () => Promise<SyncStatus>, after?: () => void) => {
    // Trạng thái tải lúc mở trang có thể về sau kết quả thao tác.
    const g = ++gen.current;
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      if (gen.current !== g) return;
      setSt(next);
      after?.();
    } catch (e) {
      if (gen.current === g) setError((e as Error).message);
    } finally {
      if (gen.current === g) setBusy(false);
    }
  };
  return { st, setSt, busy, error, run };
}

/** Mục Cài đặt: lần đồng bộ cuối, lỗi gần nhất, nút đồng bộ ngay. Tải lại khi đổi vault, kể cả từ vault này sang vault khác. */
export function ObsidianSyncRow({ vault }: { vault: string | null }) {
  const { st, busy, error, run } = useSyncStatus(vault);
  const now = () => run(api.obsidianSyncNow);
  if (!vault) return <p className="text-[13px] text-muted">Nhập đường dẫn vault ở trên để bật.</p>;
  return (
    <div className="flex flex-col gap-2.5 text-[13px]">
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={now} disabled={busy}><RefreshCw className={busy ? "animate-spin" : ""} />Đồng bộ ngay</Button>
        <span className="text-muted">{st?.lastSync ? `Lần cuối: ${relTime(st.lastSync)}` : "Chưa đồng bộ lần nào"} · tự quét mỗi phút</span>
      </div>
      {st && st.waitingSessions > 0 && <p className="text-star">{st.waitingSessions} buổi học chưa ghi được note, lượt quét sau sẽ ghi lại.</p>}
      {!!st?.pendingDeletes.length && <p className="text-star">{st.pendingDeletes.length} mệnh đề có note bị xóa trong Obsidian, đang chờ bạn xác nhận ở trang Đồ thị tri thức.</p>}
      {st?.errors.map((e) => <p key={e} className="text-bad">{e}</p>)}
      <ErrorNote message={error} />
    </div>
  );
}

/** Số mệnh đề mỗi lần gửi (server nhận tối đa 500 một lần). */
export const DELETION_BATCH = 500;

/**
 * Xóa hay khôi phục theo từng lô; progress(đã gửi, tổng); onBatch(trạng thái) sau mỗi lô thành công, để danh sách chờ và đồ thị
 * cập nhật ngay cả khi lô sau lỗi. Một lô lỗi thì dừng, báo số mệnh đề đã thực sự xử lý (theo server) và giữ các thông báo của
 * lô trước; các mệnh đề còn lại vẫn trong danh sách chờ, bấm lại là làm tiếp.
 */
export async function resolveInBatches(ids: string[], action: "delete" | "restore", send: (ids: string[], action: "delete" | "restore") => Promise<SyncStatus>, progress?: (sent: number, total: number) => void, onBatch?: (st: SyncStatus) => void): Promise<SyncStatus> {
  let last: SyncStatus | null = null;
  let done = 0;
  const notices: string[] = [];
  for (let i = 0; i < ids.length; i += DELETION_BATCH) {
    progress?.(i, ids.length);
    const batch = ids.slice(i, i + DELETION_BATCH);
    try {
      last = await send(batch, action);
    } catch (e) {
      const before = [...new Set(notices)].join(" ");
      throw new Error(`${i ? `Đã xử lý ${done}/${ids.length} mệnh đề. ` : ""}${before ? `${before} ` : ""}${(e as Error).message} Bấm lại để làm tiếp phần còn lại.`);
    }
    done += last.done ?? batch.length;
    notices.push(...(last.actionErrors ?? []));
    onBatch?.(last);
  }
  return { ...last!, actionErrors: [...new Set(notices)], done };
}

/** Trang Đồ thị: mệnh đề có note bị xóa trong Obsidian; xóa hẳn khỏi đồ thị hoặc ghi lại note. */
export function PendingDeletes({ onChanged }: { onChanged: () => void }) {
  const { st, setSt, busy, error, run } = useSyncStatus();
  const [open, setOpen] = useState(false);
  // Lỗi của thao tác vừa bấm (ví dụ mệnh đề đã bị xóa hẳn nên không khôi phục được) vẫn hiện khi danh sách chờ đã trống.
  const [acted, setActed] = useState(false);
  const items = st?.pendingDeletes ?? [];
  const notices = acted ? st?.actionErrors ?? [] : [];
  const [progress, setProgress] = useState<string | null>(null);
  const act = (ids: string[], action: "delete" | "restore") => {
    setActed(true);
    return run(
      () => resolveInBatches(ids, action, api.obsidianDeletions, (n, total) => setProgress(total > DELETION_BATCH ? `Đang xử lý ${n}/${total}…` : null), (part) => {
        // Lô đã xong: cập nhật danh sách chờ và đồ thị ngay, kể cả khi lô sau lỗi.
        if (ids.length > DELETION_BATCH) { setSt(part); onChanged(); }
      }).finally(() => setProgress(null)),
      onChanged,
    );
  };
  if (!items.length) {
    if (!notices.length && !error) return null;
    return (
      <div role="status" className="rounded-lg border border-star/30 bg-star-dim px-4 py-3 text-[13px] backdrop-blur">
        {notices.map((e) => <p key={e} className="text-bad">{e}</p>)}
        <ErrorNote message={error} />
      </div>
    );
  }
  const all = items.map((x) => x.id);
  return (
    <div role="status" className="rounded-lg border border-star/30 bg-star-dim px-4 py-3 text-[13px] backdrop-blur">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-bright">{items.length} mệnh đề đã bị xóa note trong Obsidian</p>
          {!open && <p className="mt-0.5 truncate text-muted">{items.slice(0, 3).map((x) => x.text).join(" · ")}{items.length > 3 ? ` · và ${items.length - 3} mệnh đề khác` : ""}</p>}
          <p className="mt-0.5 text-faint">Xóa khỏi đồ thị thì mất cả liên kết tiền đề; thẻ ôn vẫn giữ nhưng không còn gắn với mệnh đề.</p>
          <button type="button" className="mt-1 cursor-pointer text-xs text-star underline-offset-2 hover:underline" onClick={() => setOpen((o) => !o)}>{open ? "Thu gọn" : "Chọn từng mệnh đề"}</button>
          {notices.map((e) => <p key={e} className="mt-1 text-bad">{e}</p>)}
          {progress && <p className="mt-1 text-muted">{progress}</p>}
          <ErrorNote message={error} />
        </div>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(all, "restore")}><Undo2 />Khôi phục tất cả</Button>
        <Button size="sm" variant="danger" disabled={busy} onClick={() => act(all, "delete")}><Trash2 />Xóa tất cả</Button>
      </div>
      {open && (
        <ul className="mt-2 flex max-h-60 flex-col divide-y divide-line overflow-y-auto rounded-md border border-line bg-surface/60">
          {items.map((x) => (
            <li key={x.id} className="flex items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate text-text" title={x.text}>{x.text}</span>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => act([x.id], "restore")} aria-label={`Khôi phục note: ${x.text}`}><Undo2 /></Button>
              <Button size="sm" variant="ghost" className="hover:text-bad" disabled={busy} onClick={() => act([x.id], "delete")} aria-label={`Xóa khỏi đồ thị: ${x.text}`}><Trash2 /></Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
