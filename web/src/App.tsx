import { BookOpen, Settings2, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./lib/cn";
import { Home } from "./pages/Home";
import { Profile } from "./pages/Profile";
import { SessionPage } from "./pages/SessionPage";
import { Settings } from "./pages/Settings";
import { useRoute, type Route } from "./router";

function NavItem({ href, icon, label, active }: { href: string; icon: ReactNode; label: string; active: boolean }) {
  return (
    <a
      href={href}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors [&_svg]:size-[18px]",
        active ? "bg-raised text-text" : "text-muted hover:text-text",
      )}
    >
      {icon}
      {label}
    </a>
  );
}

function Logo() {
  return (
    <a href="#/" className="flex items-center gap-2.5 px-3">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <path d="M6 24 L13 9 L20 17 L26 6" fill="none" stroke="#f5c451" strokeOpacity=".55" strokeWidth="1.2" />
        <circle cx="6" cy="24" r="2" fill="#e9ecf3" />
        <circle cx="13" cy="9" r="2.2" fill="#e9ecf3" />
        <circle cx="20" cy="17" r="1.8" fill="#e9ecf3" />
        <circle cx="26" cy="6" r="3" fill="#f5c451" />
      </svg>
      <span className="text-[17px] font-bold tracking-tight">LearnHarness</span>
    </a>
  );
}

export function App() {
  const route: Route = useRoute();
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-[248px] shrink-0 flex-col gap-8 border-r border-line bg-void py-6 pr-4 pl-3">
        <Logo />
        <nav className="flex flex-col gap-1">
          <NavItem href="#/" icon={<BookOpen />} label="Học" active={route.name === "home" || route.name === "session"} />
          <NavItem href="#/profile" icon={<UserRound />} label="Hồ sơ của tôi" active={route.name === "profile"} />
          <NavItem href="#/settings" icon={<Settings2 />} label="Cài đặt" active={route.name === "settings"} />
        </nav>
        <p className="mt-auto px-3 text-xs leading-relaxed text-muted">Chạy trên máy bạn. Nội dung buổi học được gửi tới Claude để dạy.</p>
      </aside>
      <main className="min-w-0 flex-1">
        {route.name === "home" && <Home />}
        {route.name === "session" && <SessionPage key={route.id} id={route.id} />}
        {route.name === "settings" && <Settings />}
        {route.name === "profile" && <Profile />}
      </main>
    </div>
  );
}
