// Bản nháp đang viết: gom JSON dở của model thành chữ, gửi qua hub với nhịp vừa phải.
import { draftText, type Draft } from "../shared/draft";
import type { RoleName } from "../shared/schemas";

/** Vai có chữ dài đáng hiện dần: bài giảng, nhận xét của gia sư, bài tập và phản hồi của huấn luyện viên. */
export const DRAFT_ROLES = new Set<RoleName>(["teacher", "coach"]);
const DRAFT_MS = 120;

/** Gom JSON dở thành chữ nháp, gửi tối đa mỗi DRAFT_MS một lần và chỉ khi chữ đổi; stop() hủy lần gửi đang chờ. */
export function draftSink(send: (d: Draft) => void, startedAt: string | null, ms = DRAFT_MS) {
  let last: string | null = null, pendingJson = "", at = 0, timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const pending = draftText(pendingJson);
    if (pending === null || pending === last) return;
    last = pending;
    at = Date.now();
    send({ startedAt, text: pending });
  };
  return {
    push(json: string) {
      // Chỉ giữ JSON mới nhất; đọc chữ ra lúc gửi (tối đa mỗi ms một lần), không phải ở mỗi mẩu JSON tới.
      pendingJson = json;
      if (timer) return;
      const wait = ms - (Date.now() - at);
      if (wait <= 0) flush();
      else timer = setTimeout(flush, wait);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
