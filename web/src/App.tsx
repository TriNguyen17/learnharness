import { LayoutDashboard, Library, Plus, Search, Settings2, UserRound } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { SessionSummary } from "../../server/store/sessions";
import type { Status } from "../../server/status";
import { subjectStats } from "../../shared/subjects";
import { api } from "./api";
import { CommandPalette, openSearch } from "./components/CommandPalette";
import { SubjectDot } from "./components/SubjectDialog";
import { useLibrary } from "./library";
import { cn } from "./lib/cn";
import { Home } from "./pages/Home";
import { Profile } from "./pages/Profile";
import { SessionPage } from "./pages/SessionPage";
import { Settings } from "./pages/Settings";
import { SubjectPage } from "./pages/Subject";
import { Subjects } from "./pages/Subjects";
import { go, useRoute, type Route } from "./router";

function NavItem({ href, icon, label, active, count }: { href: string; icon: ReactNode; label: string; active: boolean; count?: number }) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] transition-colors [&_svg]:size-4",
        active ? "bg-raised text-bright before:absolute before:top-1.5 before:bottom-1.5 before:-left-3 before:w-[2px] before:rounded-full before:bg-star" : "text-muted hover:bg-raised/60 hover:text-text",
      )}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {!!count && <span className="tabular rounded bg-star-dim px-1.5 text-[11px] text-star">{count}</span>}
    </a>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path d="M6 24 L13 9 L20 17 L26 6" fill="none" className="stroke-star/50" strokeWidth="1.2" />
      <circle cx="6" cy="24" r="2" className="fill-text" />
      <circle cx="13" cy="9" r="2.2" className="fill-text" />
      <circle cx="20" cy="17" r="1.8" className="fill-text" />
      <circle cx="26" cy="6" r="3" className="fill-star" />
    </svg>
  );
}

function dot(s: SessionSummary) {
  if (s.phase === "done") return "bg-good";
  if (s.kind === "profile") return "bg-nebula";
  return "bg-star";
}

function Sidebar({ route }: { route: Route }) {
  const [status, setStatus] = useState<Status | null>(null);
  const key = route.name === "session" || route.name === "subject" ? route.id : route.name;
  const { sessions, subjects, reviews } = useLibrary(key);
  const due = reviews.filter((i) => Date.parse(i.dueAt) <= Date.now()).length;
  const recent = sessions.slice(0, 4);
  const top = useMemo(
    () => subjects
      .map((s) => ({ s, st: subjectStats(s.id, sessions, reviews) }))
      .sort((a, b) => (b.st.lastAt ?? b.s.createdAt).localeCompare(a.st.lastAt ?? a.s.createdAt))
      .slice(0, 8),
    [subjects, sessions, reviews],
  );
  useEffect(() => { api.status().then(setStatus).catch(() => {}); }, []);

  const ok = status?.claude.ok;
  return (
    <aside className="sticky top-0 flex h-screen w-[240px] shrink-0 flex-col border-r border-line bg-[#090a0d]">
      <a href="#/" className="flex h-14 items-center gap-2.5 border-b border-line px-5">
        <Logo className="size-6" />
        <span className="text-[15px] font-semibold tracking-tight text-bright">LearnHarness</span>
      </a>
      <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
        <button
          type="button"
          onClick={() => { go("/"); setTimeout(() => document.getElementById("goal")?.focus(), 50); }}
          className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-raised px-3 text-[13.5px] text-text transition-colors hover:border-faint hover:text-bright"
        >
          <Plus className="size-4 text-star" />
          Buổi học mới
        </button>
        <button
          type="button"
          onClick={openSearch}
          className="-mt-4 flex h-8 cursor-pointer items-center gap-2 rounded-md px-3 text-[13px] text-muted transition-colors hover:bg-raised/60 hover:text-text"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Tìm nhanh</span>
          <kbd className="tabular rounded border border-line-strong px-1 text-[10.5px] text-faint">Ctrl F</kbd>
        </button>
        <nav className="flex flex-col gap-0.5 pl-3" aria-label="Chính">
          <NavItem href="#/" icon={<LayoutDashboard />} label="Tổng quan" active={route.name === "home"} count={due} />
          <NavItem href="#/subjects" icon={<Library />} label="Môn học" active={route.name === "subjects"} />
          <NavItem href="#/profile" icon={<UserRound />} label="Hồ sơ học" active={route.name === "profile"} />
          <NavItem href="#/settings" icon={<Settings2 />} label="Cài đặt" active={route.name === "settings"} />
        </nav>
        {top.length > 0 && (
          <div>
            <p className="mb-1.5 flex items-center px-3 text-xs text-faint"><span className="flex-1">Môn học</span><a href="#/subjects" className="hover:text-muted">Tất cả</a></p>
            <ul className="flex flex-col gap-0.5 pl-3">
              {top.map(({ s, st }) => {
                const active = route.name === "subject" && route.id === s.id;
                return (
                  <li key={s.id}>
                    <a href={`#/m/${s.id}`} title={s.field ? `${s.name} (${s.field})` : s.name}
                      className={cn(
                        "relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors",
                        active ? "bg-raised text-bright before:absolute before:top-1.5 before:bottom-1.5 before:-left-3 before:w-[2px] before:rounded-full before:bg-star" : "text-muted hover:bg-raised/60 hover:text-text",
                      )}>
                      <SubjectDot color={s.color} />
                      <span className="flex-1 truncate">{s.name}</span>
                      {st.due > 0 ? <span className="tabular text-[11px] text-star">{st.due}</span> : st.nodes > 0 && <span className="tabular text-[11px] text-faint">{Math.round((st.done / st.nodes) * 100)}%</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {recent.length > 0 && (
          <div>
            <p className="mb-1.5 px-3 text-xs text-faint">Gần đây</p>
            <ul className="flex flex-col gap-0.5 pl-3">
              {recent.map((s) => {
                const active = route.name === "session" && route.id === s.id;
                return (
                  <li key={s.id}>
                    <a
                      href={`#/s/${s.id}`}
                      title={s.title}
                      className={cn(
                        "relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors",
                        active ? "bg-raised text-bright before:absolute before:top-1.5 before:bottom-1.5 before:-left-3 before:w-[2px] before:rounded-full before:bg-star" : "text-muted hover:bg-raised/60 hover:text-text",
                      )}
                    >
                      <span className={cn("size-1.5 shrink-0 rounded-full", dot(s))} />
                      <span className="truncate">{s.title}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      <div className="border-t border-line px-5 py-3.5 text-xs">
        <p className="flex items-center gap-2 text-muted">
          <span className={cn("size-1.5 rounded-full", status === null ? "bg-faint" : ok ? "bg-good shadow-[0_0_6px_var(--color-good)]" : "bg-bad")} />
          {status === null ? "Đang kiểm tra…" : ok ? "Claude Code sẵn sàng" : "Claude Code chưa sẵn sàng"}
        </p>
        <p className="tabular mt-1 text-[11px] text-faint">{ok && status?.claude.version ? `v${status.claude.version} · ` : ""}{location.host}</p>
      </div>
    </aside>
  );
}

export function App() {
  const route: Route = useRoute();
  return (
    <div className="flex min-h-screen">
      <Sidebar route={route} />
      <main className="bg-grid relative min-w-0 flex-1">
        {route.name === "home" && <Home subjectId={route.subjectId} />}
        {route.name === "subjects" && <Subjects />}
        {route.name === "subject" && <SubjectPage key={route.id} id={route.id} />}
        {route.name === "session" && <SessionPage key={route.id} id={route.id} />}
        {route.name === "settings" && <Settings />}
        {route.name === "profile" && <Profile />}
      </main>
      <CommandPalette />
    </div>
  );
}
