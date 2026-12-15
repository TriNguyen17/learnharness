import { FileText, Library, Loader2, Paperclip, X } from "lucide-react";
import { useRef, useState } from "react";
import { KIND_LABEL, MAX_FILE_MB, MAX_SUBJECT_MATERIALS, isMediaFile } from "../../../shared/filetypes";
import type { Subject } from "../../../server/store/subjects";
import { api } from "../api";
import { useDropTarget, useUploader } from "../drop";
import { transcribeMedia } from "../media";
import { libraryChanged } from "../library";
import { relTime } from "../labels";
import { UploadQueue } from "./UploadQueue";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";


/** Kho tài liệu dùng chung cho mọi buổi học trong môn; thả file vào trang môn là thêm vào đây. */
export function SubjectLibrary({ subject }: { subject: Subject }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const up = useUploader(async (f, report, signal) => {
    // Âm thanh/video: chép lời trên máy (vài phút) rồi mới thêm bản chép lời vào kho.
    if (isMediaFile(f.name, f.type)) await api.addSubjectMaterialFromJob(subject.id, await transcribeMedia(f, report, signal));
    else {
      if (f.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`Lớn hơn ${MAX_FILE_MB} MB.`);
      await api.addSubjectMaterial(subject.id, f);
    }
    libraryChanged();
  });
  const room = Math.max(0, MAX_SUBJECT_MATERIALS - subject.materials.length);
  // Chọn file: nhận tới số chỗ còn trống, phần thừa báo bỏ qua (thả file thì DropOverlay báo). Server cũng chặn, nhưng
  // không gửi thì đỡ một lượt tải cho mỗi file thừa.
  const pick = (files: File[]) => {
    setError(files.length > room ? `Kho tài liệu của môn tối đa ${MAX_SUBJECT_MATERIALS} file; bỏ qua ${files.length - room} file.` : null);
    up.add(files.slice(0, room));
  };
  useDropTarget({ label: `Thả để thêm vào kho tài liệu của môn ${subject.name}`, owner: `subject:${subject.id}`, onFiles: up.add, limit: room });
  const total = subject.materials.reduce((n, m) => n + m.chars, 0);
  return (
    <Card>
      <CardHeader icon={<Library />} meta={subject.materials.length ? <><span className="tabular text-text">{subject.materials.length}</span> file</> : undefined}>
        <CardTitle>Kho tài liệu</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-xs leading-relaxed text-muted">
          Giáo trình, slide, đề cương, ảnh chụp bài… dùng chung cho mọi buổi học trong môn. AI lấy đoạn liên quan khi đo, lập lộ trình và giảng.
          {total > 0 && <> Tổng <span className="tabular text-text">{total.toLocaleString("vi-VN")}</span> ký tự.</>}
        </p>
        {subject.materials.length > 0 && (
          <ul className="-mx-1 flex max-h-72 flex-col overflow-y-auto">
            {subject.materials.map((m) => (
              <li key={m.id} className="group flex items-start gap-2 rounded-md px-1 py-1.5 text-[13px] hover:bg-raised/50">
                <FileText className="mt-0.5 size-3.5 shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-text">{m.name}</span>
                  <span className="text-xs text-muted">{KIND_LABEL[m.kind]}, {m.chars.toLocaleString("vi-VN")} ký tự{m.truncated ? ", đã cắt bớt" : ""}, {relTime(m.addedAt)}</span>
                </span>
                <button type="button" aria-label={`Bỏ ${m.name}`} title="Bỏ khỏi kho"
                  onClick={async () => { try { await api.removeSubjectMaterial(subject.id, m.id); libraryChanged(); } catch (e) { setError((e as Error).message); } }}
                  className="cursor-pointer rounded p-0.5 text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-bad focus-visible:opacity-100">
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <UploadQueue items={up.items} onDismiss={up.dismiss} onCancel={up.cancel} />
        <button type="button" disabled={room === 0} onClick={() => input.current?.click()}
          className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong px-3 py-3 text-[13px] text-muted transition-colors hover:border-faint hover:text-text disabled:cursor-default disabled:opacity-40">
          {up.busy ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
          {room === 0 ? `Kho đã đủ ${MAX_SUBJECT_MATERIALS} file` : "Chọn file hoặc thả file, thư mục vào trang này"}
        </button>
        <input ref={input} type="file" multiple hidden onChange={(e) => { pick([...(e.target.files ?? [])]); e.target.value = ""; }} />
        {error && <p className="text-xs text-bad">{error}</p>}
      </CardContent>
    </Card>
  );
}
