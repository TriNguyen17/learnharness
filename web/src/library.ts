import { useCallback, useEffect, useRef, useState } from "react";
import type { ReviewItem } from "../../shared/review";
import type { SessionSummary } from "../../shared/summary";
import type { Subject } from "../../server/store/subjects";
import { api } from "./api";

export type Library = { sessions: SessionSummary[]; subjects: Subject[]; reviews: ReviewItem[] };
const EMPTY: Library = { sessions: [], subjects: [], reviews: [] };

/** Báo cho các phần khác (thanh bên, trang chủ) tải lại khi môn học hay buổi học thay đổi. */
export const libraryChanged = () => window.dispatchEvent(new Event("lh:library"));

/** Buổi học, môn học và lịch ôn: dùng chung cho trang chủ, trang môn, thanh bên và ô tìm kiếm. */
export function useLibrary(key?: unknown) {
  const [lib, setLib] = useState<Library>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Mỗi lần tải một mã: lần tải cũ về sau lần mới thì bỏ, không ghi đè dữ liệu mới hơn.
  const gen = useRef(0);
  const reload = useCallback(() => {
    const g = ++gen.current;
    Promise.all([api.sessions(), api.subjects(), api.reviews()])
      .then(([sessions, subjects, reviews]) => { if (g !== gen.current) return; setLib({ sessions, subjects, reviews }); setLoaded(true); setError(null); })
      .catch((e) => { if (g === gen.current) setError((e as Error).message); });
  }, []);
  useEffect(reload, [reload, key]);
  useEffect(() => {
    window.addEventListener("lh:library", reload);
    return () => window.removeEventListener("lh:library", reload);
  }, [reload]);
  return { ...lib, loaded, error, reload };
}

/** Nhóm theo lĩnh vực; lĩnh vực trống xếp cuối với tên "Chưa phân lĩnh vực". */
export function byField<T extends { field: string }>(xs: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = x.field.trim() || "Chưa phân lĩnh vực";
    m.set(k, [...(m.get(k) ?? []), x]);
  }
  return [...m.entries()].sort(([a], [b]) => (a === "Chưa phân lĩnh vực" ? 1 : b === "Chưa phân lĩnh vực" ? -1 : a.localeCompare(b, "vi")));
}
