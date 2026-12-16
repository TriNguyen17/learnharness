import { useEffect, useState } from "react";
import { askConfirm } from "./components/ConfirmDialog";

export type Route =
  | { name: "home"; subjectId: string | null }
  | { name: "overview" }
  | { name: "session"; id: string; eventId: string | null }
  | { name: "graph"; claimId: string | null }
  | { name: "subjects" }
  | { name: "subject"; id: string }
  | { name: "voice"; id: string }
  | { name: "cards"; sessionId: string | null }
  | { name: "review" }
  | { name: "settings" }
  | { name: "profile" };

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, "") || "/";
  const m = h.match(/^\/s\/([A-Za-z0-9_-]+)(?:\?e=([A-Za-z0-9_-]+))?$/);
  if (m) return { name: "session", id: m[1], eventId: m[2] ?? null };
  const g = h.match(/^\/graph(?:\?c=([A-Za-z0-9_-]+))?$/);
  if (g) return { name: "graph", claimId: g[1] ?? null };
  const sub = h.match(/^\/m\/([A-Za-z0-9_-]+)$/);
  if (sub) return { name: "subject", id: sub[1] };
  if (h === "/subjects") return { name: "subjects" };
  if (h === "/review") return { name: "review" };
  const cards = h.match(/^\/cards(?:\?s=([A-Za-z0-9_-]+))?$/);
  if (cards) return { name: "cards", sessionId: cards[1] ?? null };
  const v = h.match(/^\/voice\/([A-Za-z0-9]+)$/);
  if (v) return { name: "voice", id: v[1] };
  if (h === "/settings") return { name: "settings" };
  if (h === "/overview") return { name: "overview" };
  if (h === "/profile") return { name: "profile" };
  const pick = h.match(/^\/\?m=([A-Za-z0-9_-]+)$/);
  return { name: "home", subjectId: pick ? pick[1] : null };
}

export const go = (path: string) => {
  window.location.hash = path;
};

/** Trang đang có thay đổi chưa lưu (Cài đặt, Hồ sơ): rời trang thì hỏi lại trước. */
let leaveGuard: { message: string } | null = null;

/** Khi `dirty`, chuyển sang trang khác trong app phải qua một câu hỏi xác nhận. */
export function useLeaveGuard(dirty: boolean, message: string) {
  useEffect(() => {
    if (!dirty) return;
    const g = { message };
    leaveGuard = g;
    released = false;
    return () => { if (leaveGuard === g) leaveGuard = null; };
  }, [dirty, message]);
}

/** Đang mở một hộp hỏi rời trang (của bộ chặn hay của confirmLeave): không mở hộp thứ hai chồng lên. */
let asking = false;
/** Người học đã đồng ý bỏ thay đổi để làm một việc sẽ rời trang (confirmLeave): chuyển trang không hỏi lại. */
let released = false;

async function askLeave(message: string): Promise<boolean> {
  asking = true;
  try {
    return await askConfirm(message, { confirmLabel: "Rời trang" });
  } finally {
    asking = false;
  }
}

/** Lần chuyển trang kế tiếp đã được người học đồng ý: không hỏi lại. */
let approved = false;

/**
 * Trước một việc sẽ rời trang (tạo buổi học mới rồi chuyển sang đó): còn thay đổi chưa lưu thì hỏi trước. true: không có gì để
 * mất, hoặc người học đồng ý bỏ; khi đó chuyển trang bằng goApproved, và trong lúc chờ, chuyển trang khác cũng không hỏi lại.
 * Việc kia lỗi và người học ở lại trang thì gọi keepGuard để chặn lại như cũ.
 */
export async function confirmLeave(): Promise<boolean> {
  if (!leaveGuard) return true;
  if (asking) return false;
  const ok = await askLeave(leaveGuard.message);
  if (ok) released = true;
  return ok;
}
export const keepGuard = () => {
  released = false;
};
export const goApproved = (path: string) => {
  approved = true;
  window.location.hash = path;
};

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    let current = window.location.hash;
    const on = () => {
      const next = window.location.hash;
      if (next === current) return;
      const g = leaveGuard;
      if (!g || approved || released) {
        approved = false;
        released = false;
        current = next;
        setRoute(parseHash(next));
        return;
      }
      // Ở lại trang cũ (thay địa chỉ, không thêm mục lịch sử) rồi mới hỏi; đồng ý thì đi tiếp. Đang hỏi rồi (bấm Back hai lần,
      // hay Back khi hộp của confirmLeave đang mở) thì chỉ giữ trang cũ, không mở hộp thứ hai.
      history.replaceState(null, "", current || "#/");
      if (asking) return;
      void askLeave(g.message).then((ok) => { if (ok) goApproved(next); });
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
