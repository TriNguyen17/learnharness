import { motion } from "motion/react";
import { Layers3, LayoutDashboard, Library, Menu, Plus, Power, Search, Settings2, UserRound, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Status } from "../../../server/status";
import type { SessionSummary } from "../../../shared/summary";
import { api, serverModeChanged } from "@/api";
import { openSearch } from "@/components/CommandPalette";
import { Logo } from "@/components/Logo";
import { requestShutdown } from "@/components/Shutdown";
import { serverStatusLine, sessionStatusLine } from "@/labels";
import { useLibrary } from "@/library";
import { cn } from "@/lib/cn";
import { useOverlay } from "@/lib/keys";
import { go, type Route } from "@/router";
import { focusGoal } from "@/focusGoal";

type Tab = "learn" | "practice" | "all";
const TABS: [Tab, string][] = [["learn", "Dạy"], ["practice", "Luyện"], ["all", "Tất cả"]];
const TAB_KEY = "lh.sidebar.tab";

function readTab(): Tab {
  const t = localStorage.getItem(TAB_KEY);
  return t === "practice" || t === "all" ? t : "learn";
}

function NavItem({ href, icon, label, active, count }: { href: string; icon: ReactNode; label: string; active: boolean; count?: number }) {
  return (
    <a href={href} aria-current={active ? "page" : undefined}
      className={cn("flex h-7 items-center gap-2 rounded-md px-2 text-[12.5px] transition-colors [&_svg]:size-3.5", active ? "bg-raised text-bright" : "text-muted hover:bg-raised/60 hover:text-text")}>
      {icon}
      <span className="flex-1">{label}</span>
      {!!count && <span className="tabular rounded bg-star-dim px-1.5 text-[10.5px] text-star">{count}</span>}
    </a>
  );
}

/** Thanh bên kiểu video: danh sách buổi học (tab Dạy / Luyện / Tất cả), các trang khác dồn xuống nhóm nhỏ ở cuối. */
/** open: thanh bên đang phủ lên trang (cửa sổ dưới 1100px); App giữ trạng thái này để khóa trang phía sau. */
export function Sidebar({ route, open, setOpen }: { route: Route; open: boolean; setOpen: (open: boolean) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const key = route.name === "session" || route.name === "subject" ? route.id : route.name;
  const { sessions, reviews, reload } = useLibrary(key);
  // Cửa sổ dưới 1100px: thanh bên là lớp phủ, mở bằng nút ở góc trên trái; đổi trang thì đóng.
  const where = JSON.stringify(route);
  // Chỉ đóng khi đổi trang; setOpen là setter của useState ở App, không đổi.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setOpen(false), [where]);
  useOverlay(open, setOpen, 1100);
  const [tab, setTab] = useState<Tab>(readTab);
  const [cardsDue, setCardsDue] = useState(0);
  const [now, setNow] = useState(Date.now());
  const due = reviews.filter((i) => Date.parse(i.dueAt) <= now).length;

  // Server đổi chế độ (demo hay thật) so với dữ liệu trang đang hiện: trang không ghi nữa, nhắc tải lại.
  const [modeChanged, setModeChanged] = useState(serverModeChanged);
  useEffect(() => {
    const on = () => setModeChanged(true);
    window.addEventListener("lh:mode-changed", on);
    return () => window.removeEventListener("lh:mode-changed", on);
  }, []);
  // Đọc lại trạng thái server định kỳ và khi quay lại cửa sổ: server có thể đã được bật lại ở chế độ khác (demo hay thật).
  useEffect(() => {
    const load = () => void api.status().then(setStatus).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    window.addEventListener("focus", load);
    return () => { clearInterval(t); window.removeEventListener("focus", load); };
  }, []);
  useEffect(() => {
    const load = () => void api.cards().then((cs) => setCardsDue(cs.filter((c) => Date.parse(c.srs.due) <= Date.now()).length)).catch(() => {});
    load();
    window.addEventListener("lh:library", load);
    return () => window.removeEventListener("lh:library", load);
  }, [key]);
  // Có buổi AI đang làm thì tải lại danh sách vài giây một lần để dòng trạng thái tự đổi; mỗi phút làm mới "x phút trước".
  const running = sessions.some((s) => s.status === "running");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [running, reload]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const list = useMemo(() => {
    const keep = (s: SessionSummary) => (tab === "all" ? true : s.kind === tab);
    return sessions.filter(keep).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [sessions, tab]);
  // Buổi ôn là lần ôn thứ mấy của buổi gốc (theo thứ tự tạo).
  const reviewNo = useMemo(() => {
    const m = new Map<string, number>();
    const chains = new Map<string, SessionSummary[]>();
    for (const s of sessions) if (s.reviewOf) chains.set(s.reviewOf, [...(chains.get(s.reviewOf) ?? []), s]);
    for (const c of chains.values()) c.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).forEach((s, i) => m.set(s.id, i + 1));
    return m;
  }, [sessions]);
  const pickTab = (t: Tab) => {
    setTab(t);
    try { localStorage.setItem(TAB_KEY, t); } catch { /* không lưu được thì thôi */ }
  };
  const ok = status?.claude.ok;

  return (
    <>
    <button
      type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? "Đóng thanh bên" : "Mở thanh bên"}
      className="fixed top-3 left-3 z-[60] flex size-8 cursor-pointer items-center justify-center rounded-md border border-line-strong bg-surface text-muted hover:text-bright min-[1100px]:hidden"
    >
      {open ? <X className="size-4" /> : <Menu className="size-4" />}
    </button>
    {open && <div className="fixed inset-0 z-40 bg-black/50 min-[1100px]:hidden" onClick={() => setOpen(false)} />}
    <aside className={cn(
      "sticky top-0 flex h-screen w-[220px] shrink-0 flex-col border-r border-line bg-[#0b0b0c]",
      "max-[1100px]:fixed max-[1100px]:left-0 max-[1100px]:z-50 max-[1100px]:pt-10",
      !open && "max-[1100px]:hidden",
    )}>
      <a href="#/" className="flex h-12 items-center gap-2 px-4">
        <Logo className="size-5" />
        <span className="text-[13.5px] font-semibold tracking-tight text-bright">LearnHarness</span>
      </a>
      <div className="flex flex-col gap-1 px-2.5">
        <button type="button" onClick={() => {
          // Ô mục tiêu chỉ nhận focus khi main đã hết inert.
          flushSync(() => setOpen(false));
          go("/");
          focusGoal();
        }}
          className="flex h-7 cursor-pointer items-center gap-2 rounded-md border border-line px-2 text-[12.5px] text-text transition-colors hover:border-line-strong hover:text-bright">
          <Plus className="size-3.5" />Buổi học mới
        </button>
        <button type="button" onClick={() => { setOpen(false); openSearch(); }}
          className="flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 text-[12.5px] text-muted transition-colors hover:bg-raised/60 hover:text-text">
          <Search className="size-3.5" /><span className="flex-1 text-left">Tìm</span>
          <kbd className="tabular rounded border border-line px-1 text-[10px] text-faint">Ctrl F</kbd>
        </button>
      </div>

      <div role="tablist" aria-label="Loại buổi" className="mx-2.5 mt-3 flex rounded-md border border-line p-0.5">
        {TABS.map(([t, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => pickTab(t)}
            className={cn("relative h-6 flex-1 cursor-pointer rounded text-[12px] transition-colors", tab === t ? "text-bright" : "text-faint hover:text-muted")}>
            {tab === t && <motion.span layoutId="sidebar-tab" className="absolute inset-0 rounded bg-raised" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
            <span className="relative">{label}</span>
          </button>
        ))}
      </div>

      <nav aria-label="Buổi học" className="mt-2 min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {list.length === 0 ? (
          <p className="px-2.5 py-3 text-[12px] text-faint">{tab === "practice" ? "Chưa có buổi luyện nào." : "Chưa có buổi học nào."}</p>
        ) : (
          <ul className="flex flex-col">
            {list.map((s) => {
              const active = route.name === "session" && route.id === s.id;
              const line = sessionStatusLine(s, now, reviewNo.get(s.id));
              return (
                <li key={s.id}>
                  {/* Dòng trạng thái có thể bị cắt ở thanh bên hẹp: chú thích khi rê chuột hiện đủ. */}
                  <a href={`#/s/${s.id}`} title={`${s.title}\n${line}`} aria-current={active ? "page" : undefined}
                    className={cn("block rounded-md px-2.5 py-1.5 transition-colors", active ? "bg-raised" : "hover:bg-raised/50")}>
                    <span className={cn("block truncate text-[13.5px]", active ? "text-bright" : "text-text")}>{s.title}</span>
                    <span className={cn("block truncate text-[12px]", s.status === "running" ? "text-star" : s.status === "error" ? "text-bad" : s.status === "waiting" ? "text-muted" : "text-faint")}>
                      {line}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <div className="flex flex-col gap-0.5 border-t border-line px-2.5 py-2">
        <NavItem href="#/overview" icon={<LayoutDashboard />} label="Tổng quan" active={route.name === "overview"} count={due} />
        <NavItem href="#/subjects" icon={<Library />} label="Môn học" active={route.name === "subjects" || route.name === "subject"} />
        <NavItem href="#/cards" icon={<Layers3 />} label="Thẻ ôn" active={route.name === "cards" || route.name === "review"} count={cardsDue} />
        <NavItem href="#/profile" icon={<UserRound />} label="Hồ sơ" active={route.name === "profile"} />
        <NavItem href="#/settings" icon={<Settings2 />} label="Cài đặt" active={route.name === "settings"} />
      </div>
      <div className="flex items-center gap-2 border-t border-line py-2.5 pr-2.5 pl-4">
        {modeChanged ? (
          <button type="button" role="alert" onClick={() => location.reload()} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left font-mono text-[10.5px] text-bad">
            <span className="size-1.5 shrink-0 rounded-full bg-bad" />
            <span className="truncate">Server đã đổi chế độ · tải lại trang</span>
          </button>
        ) : (
          <p className="flex min-w-0 flex-1 items-center gap-2 font-mono text-[10.5px] text-faint" title={ok && status?.claude.version ? `Claude Code v${status.claude.version} · ${location.host}` : location.host}>
            <span className={cn("size-1.5 shrink-0 rounded-full", status === null ? "bg-faint" : status.demo ? "bg-star" : ok ? "bg-good shadow-[0_0_6px_var(--color-good)]" : "bg-bad")} />
            <span className="truncate">{serverStatusLine(status)}</span>
          </p>
        )}
        <button type="button" onClick={requestShutdown} title="Tắt hẳn LearnHarness (không chạy nền)" aria-label="Tắt hẳn LearnHarness"
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-line text-muted transition-colors hover:border-bad/50 hover:bg-bad/10 hover:text-bad">
          <Power className="size-3.5" />
        </button>
      </div>
    </aside>
    </>
  );
}
