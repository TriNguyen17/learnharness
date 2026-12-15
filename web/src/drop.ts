import { useEffect, useRef, useState } from "react";
import { MAX_MATERIALS_PER_SESSION, fileKind, isAccepted, isMediaFile } from "../../shared/filetypes";

/**
 * Nơi nhận file khi thả vào cửa sổ app; trang đang mở đăng ký bằng useDropTarget. limit: số file nhận tối đa (mặc định
 * như một buổi học); accept: loại file nơi này nhận (mặc định mọi loại app đọc được). Chỉ file được nhận mới tính vào limit.
 */
/** owner: nơi file sẽ vào (buổi, môn…); file chỉ được giao nếu lúc đọc xong vẫn là đúng nơi người học đã thả vào. */
export type DropTarget = { label: string; owner: string; onFiles: (files: File[]) => void; limit?: number; accept?: (name: string) => boolean };

/** Đích nhận lúc đọc xong file còn là đích lúc thả không (người học có thể đã chuyển trang trong lúc đọc thư mục lớn). */
export const sameTarget = (a: DropTarget | null, b: DropTarget | null) => (a && b ? a.owner === b.owner : a === b);
const stack: { current: DropTarget }[] = [];

export function currentTarget(): DropTarget | null {
  return stack.at(-1)?.current ?? null;
}

/** Đăng ký nơi nhận file khi component còn hiện; null thì không nhận. */
export function useDropTarget(target: DropTarget | null) {
  const ref = useRef<DropTarget | null>(target);
  ref.current = target;
  const on = target !== null;
  useEffect(() => {
    if (!on) return;
    const entry = { get current() { return ref.current!; } };
    stack.push(entry);
    return () => { stack.splice(stack.indexOf(entry), 1); };
  }, [on]);
}

/** File chờ cho khung "Buổi học mới" khi thả ở trang không nhận file. */
let pending: File[] = [];
export function setPending(files: File[]) {
  pending = files;
  window.dispatchEvent(new Event("lh:pending"));
}
export function usePending(onFiles: (files: File[]) => void) {
  const cb = useRef(onFiles);
  cb.current = onFiles;
  useEffect(() => {
    const take = () => { if (pending.length) { const f = pending; pending = []; cb.current(f); } };
    take();
    window.addEventListener("lh:pending", take);
    return () => window.removeEventListener("lh:pending", take);
  }, []);
}

type Entry = { isFile: boolean; isDirectory: boolean; name: string; file?(ok: (f: File) => void, err: (e: unknown) => void): void; createReader?(): { readEntries(ok: (es: Entry[]) => void, err: (e: unknown) => void): void } };

/** Thư mục không bao giờ chứa tài liệu học: bỏ qua để không duyệt hàng chục nghìn file. */
const SKIP_DIRS = new Set(["node_modules", "__pycache__", "venv", ".venv", "dist", "build", "target"]);
/** Trần số mục được duyệt trong một lần thả, kể cả file bị lọc bỏ. */
const MAX_SCAN = 3000;

type Walk = { files: File[]; skipped: number; scanned: number; limit: number; accept: (name: string) => boolean };

/**
 * Duyệt một mục: chỉ đọc file app nhận được, dừng khi đã duyệt MAX_SCAN mục; file lỗi thì bỏ qua. Đủ limit thì không
 * đọc thêm nhưng vẫn đếm các file còn lại vào skipped, để người học biết có file không được lấy.
 */
async function walk(e: Entry, w: Walk): Promise<void> {
  if (w.scanned >= MAX_SCAN || e.name.startsWith(".")) return;
  w.scanned++;
  if (e.isFile && e.file) {
    if (!w.accept(e.name) || w.files.length >= w.limit) return void w.skipped++;
    try {
      w.files.push(await new Promise<File>((ok, err) => e.file!(ok, err)));
    } catch {
      w.skipped++;
    }
  } else if (e.isDirectory && e.createReader && !SKIP_DIRS.has(e.name)) {
    const reader = e.createReader();
    for (;;) {
      let batch: Entry[];
      try {
        batch = await new Promise<Entry[]>((ok, err) => reader.readEntries(ok, err));
      } catch {
        return;
      }
      if (!batch.length) break;
      for (const c of batch) await walk(c, w);
      if (w.scanned >= MAX_SCAN) return;
    }
  }
}

/** Lấy file từ một lần thả, kể cả trong thư mục; lọc theo loại app đọc được. */
export async function collectFiles(dt: DataTransfer, limit = MAX_MATERIALS_PER_SESSION, accept: (name: string) => boolean = isAccepted): Promise<{ files: File[]; skipped: number }> {
  // Phải lấy entry ngay, trước lần await đầu tiên: sau đó DataTransfer không còn dùng được.
  const entries = [...dt.items].map((i) => (i.kind === "file" ? (i as DataTransferItem & { webkitGetAsEntry?(): Entry | null }).webkitGetAsEntry?.() ?? null : null));
  const plain = [...dt.files];
  if (!entries.some(Boolean)) {
    const ok = plain.filter((f) => accept(f.name));
    return { files: ok.slice(0, limit), skipped: plain.length - Math.min(ok.length, limit) };
  }
  const w: Walk = { files: [], skipped: 0, scanned: 0, limit, accept };
  for (const e of entries) if (e) await walk(e, w);
  return { files: w.files, skipped: w.skipped };
}

export type UploadItem = {
  key: string; name: string; image: boolean; status: "waiting" | "uploading" | "done" | "error"; error?: string;
  /** Âm thanh/video: chép lời mất vài phút, có nhãn tiến độ và hủy được. */
  media: boolean; label?: string;
};
/** Hàm tải một file: `report` đổi nhãn tiến độ, `signal` báo người học bấm hủy. */
export type Upload = (f: File, report: (label: string) => void, signal: AbortSignal) => Promise<unknown>;

/**
 * Hàng đợi tải lần lượt từng file, giữ trạng thái từng file để hiện tiến độ và lỗi. File âm thanh/video chạy riêng, song
 * song với hàng đợi (máy chủ vẫn chép lời từng file một), để tài liệu khác không phải chờ chúng.
 */
export function useUploader(upload: Upload) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const queue = useRef<{ key: string; file: File }[]>([]);
  const running = useRef(false);
  const controllers = useRef(new Map<string, AbortController>());
  const fn = useRef(upload);
  fn.current = upload;
  const set = (key: string, patch: Partial<UploadItem>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const tidy = () => setTimeout(() => setItems((xs) => xs.filter((x) => x.status !== "done")), 2500);

  const runOne = async (key: string, file: File) => {
    const ac = new AbortController();
    controllers.current.set(key, ac);
    set(key, { status: "uploading" });
    try {
      await fn.current(file, (label) => set(key, { label }), ac.signal);
      set(key, { status: "done", label: undefined });
    } catch (e) {
      set(key, { status: "error", error: ac.signal.aborted ? "Đã hủy." : (e as Error).message });
    } finally {
      controllers.current.delete(key);
    }
  };

  const pump = async () => {
    if (running.current) return;
    running.current = true;
    while (queue.current.length) {
      const { key, file } = queue.current.shift()!;
      await runOne(key, file);
    }
    running.current = false;
    tidy();
  };

  const add = (files: File[]) => {
    const fresh = files.map((file, i) => ({ key: `${Date.now()}-${i}-${file.name}`, file, media: isMediaFile(file.name, file.type) }));
    setItems((xs) => [...xs, ...fresh.map(({ key, file, media }) => ({ key, name: file.name, image: fileKind(file.name) === "image", media, status: "waiting" as const }))]);
    for (const f of fresh) if (f.media) void runOne(f.key, f.file).then(tidy);
    queue.current.push(...fresh.filter((f) => !f.media));
    void pump();
  };
  const cancel = (key: string) => controllers.current.get(key)?.abort();
  const dismiss = (key: string) => setItems((xs) => xs.filter((x) => x.key !== key));
  return { items, add, dismiss, cancel, busy: items.some((x) => x.status === "uploading" || x.status === "waiting") };
}
