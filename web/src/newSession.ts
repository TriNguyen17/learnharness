// Trạng thái tài liệu đính kèm của buổi học mới (thanh nhập nổi ở màn chính): file tài liệu, file âm thanh/video đang
// chép lời, giới hạn số file, và tạo buổi. Chuyển nguyên từ form "Buổi học mới" cũ của trang chủ.
import { useEffect, useRef, useState } from "react";
import { MAX_FILE_MB, MAX_MATERIALS_PER_SESSION, isMediaFile } from "../../shared/filetypes";
import type { GoalType, Session, SessionModel } from "../../shared/schemas";
import { api } from "./api";
import { transcribeMedia } from "./media";

/** Một file âm thanh/video: đang chép lời, đã xong (có id job) hoặc lỗi. */
export type MediaEntry = { key: string; file: File; label: string; jobId: string | null; error: string | null; ac: AbortController };

export function useNewSession() {
  const [files, setFiles] = useState<File[]>([]);
  // Âm thanh/video: chép lời ngay khi được thêm (vài phút), buổi học chỉ tạo được khi đã xong.
  const [media, setMedia] = useState<MediaEntry[]>([]);
  const mediaRef = useRef(media);
  mediaRef.current = media;
  // Rời trang khi còn đang chép lời thì hủy, cho máy rảnh.
  useEffect(() => () => mediaRef.current.forEach((m) => m.ac.abort()), []);
  const [error, setError] = useState<string | null>(null);
  // Mã của bản nháp buổi mới này: đổi khi tạo xong buổi hay khi khung nhập được mở lại, để file thả vào bản nháp cũ không
  // rơi vào bản nháp mới.
  const newDraft = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const [draft, setDraft] = useState(newDraft);

  const patchMedia = (key: string, patch: Partial<MediaEntry>) => setMedia((xs) => xs.map((m) => (m.key === key ? { ...m, ...patch } : m)));
  const startMedia = (file: File) => {
    const entry: MediaEntry = { key: `${Date.now()}-${Math.random()}`, file, label: "Đang gửi file…", jobId: null, error: null, ac: new AbortController() };
    transcribeMedia(file, (label) => patchMedia(entry.key, { label }), entry.ac.signal).then(
      (jobId) => patchMedia(entry.key, { jobId, label: "Đã chép lời xong" }),
      (e: Error) => { if (!entry.ac.signal.aborted) patchMedia(entry.key, { error: e.message }); },
    );
    return entry;
  };
  const room = Math.max(0, MAX_MATERIALS_PER_SESSION - files.length - media.length);
  const addFiles = (list: FileList | File[] | null) => {
    if (!list) return;
    const picked = [...list];
    const big = picked.find((f) => !isMediaFile(f.name, f.type) && f.size > MAX_FILE_MB * 1024 * 1024);
    if (big) return setError(`File ${big.name} lớn hơn ${MAX_FILE_MB} MB.`);
    // Thông báo và việc bắt đầu chép lời tính từ danh sách đang có, ngoài hàm cập nhật state (hàm đó phải thuần).
    setError(picked.length > room ? `Mỗi buổi nhận tối đa ${MAX_MATERIALS_PER_SESSION} tài liệu.` : null);
    const taken = picked.slice(0, room);
    const docs = taken.filter((f) => !isMediaFile(f.name, f.type));
    const fresh = taken.filter((f) => isMediaFile(f.name, f.type)).map(startMedia);
    if (docs.length) setFiles((old) => [...old, ...docs]);
    if (fresh.length) setMedia((old) => [...old, ...fresh]);
  };
  const removeFile = (i: number) => setFiles((old) => old.filter((_, j) => j !== i));
  const removeMedia = (key: string) => {
    media.find((m) => m.key === key)?.ac.abort();
    setMedia((old) => old.filter((m) => m.key !== key));
  };
  const mediaPending = media.some((m) => !m.jobId && !m.error);

  /** Tạo buổi học; báo lỗi (không ném) khi còn file đang chép lời hoặc chép lời lỗi. */
  const create = async (i: { goal: string; context: string; goalType: GoalType; subjectId: string | null; model: SessionModel | null }): Promise<Session | null> => {
    if (!i.goal.trim()) { setError("Hãy nhập điều bạn muốn học."); return null; }
    if (mediaPending) { setError("Đang chép lời âm thanh/video, chờ xong rồi gửi lại."); return null; }
    const failed = media.find((m) => m.error);
    if (failed) { setError(`Chưa chép lời được ${failed.file.name}. Bỏ file đó rồi thử lại.`); return null; }
    setError(null);
    return api.createSession({ ...i, files, mediaJobs: media.map((m) => m.jobId!) });
  };

  /** Sau khi tạo buổi: xóa danh sách đính kèm (việc chép lời đã xong, không cần hủy). */
  const reset = () => { setFiles([]); setMedia([]); setError(null); setDraft(newDraft()); };

  return { files, media, room, addFiles, removeFile, removeMedia, mediaPending, error, setError, create, reset, draft };
}
