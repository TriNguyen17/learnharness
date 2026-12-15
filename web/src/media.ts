// Âm thanh/video: gửi file lên máy chủ (dạng luồng) rồi chờ chép lời xong, báo tiến độ để hiện cho người học.
import { MAX_MEDIA_MB } from "../../shared/filetypes";
import { api } from "./api";

/** Chờ `ms`, dừng sớm khi bị hủy; hết giờ thì gỡ listener (hỏi tiến độ hàng trăm lần không tích listener). */
export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => { clearTimeout(t); signal?.removeEventListener("abort", done); resolve(); };
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });

/**
 * Gửi file rồi hỏi tiến độ mỗi 1,5 giây tới khi chép lời xong; trả id job để thêm thành tài liệu. Hủy (`signal`) thì hủy
 * luôn job trên máy chủ.
 */
export async function transcribeMedia(file: File, report: (label: string) => void, signal?: AbortSignal): Promise<string> {
  if (file.size > MAX_MEDIA_MB * 1024 * 1024) throw new Error(`Lớn hơn ${MAX_MEDIA_MB / 1024} GB.`);
  report("Đang gửi file…");
  const job = await api.uploadMedia(file, signal);
  try {
    for (;;) {
      if (signal?.aborted) throw new Error("Đã hủy.");
      const st = await api.mediaStatus(job.id);
      // Hủy đúng lúc máy chủ báo xong: vẫn là hủy, không trả job như thể người học muốn thêm.
      if (signal?.aborted) throw new Error("Đã hủy.");
      if (st.stage === "done") return st.id;
      if (st.stage === "error" || st.stage === "canceled") throw new Error(st.error ?? st.label);
      report(st.label);
      await sleep(1500, signal);
    }
  } catch (e) {
    if (signal?.aborted) void api.cancelMedia(job.id).catch(() => {});
    throw e;
  }
}
