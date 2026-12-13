import { Suspense, lazy, type ComponentType } from "react";
import { CommandPalette } from "./components/CommandPalette";
import { DropOverlay } from "./components/DropOverlay";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Shutdown } from "./components/Shutdown";
import { Sidebar } from "./components/Sidebar";
import { useRoute, type Route } from "./router";

// Mỗi trang (Markdown, KaTeX, tô màu code, đồ thị canvas…) chỉ nạp khi mở tới.
const page = <K extends string>(load: () => Promise<Record<K, ComponentType<any>>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })));
const GraphHome = page(() => import("./pages/GraphHome"), "GraphHome");
const Overview = page(() => import("./pages/Overview"), "Overview");
const Profile = page(() => import("./pages/Profile"), "Profile");
const SessionPage = page(() => import("./pages/SessionPage"), "SessionPage");
const CardsPage = page(() => import("./pages/Cards"), "CardsPage");
const ReviewPage = page(() => import("./pages/Review"), "ReviewPage");
const Settings = page(() => import("./pages/Settings"), "Settings");
const VoicePage = page(() => import("./pages/Voice"), "VoicePage");
const SubjectPage = page(() => import("./pages/Subject"), "SubjectPage");
const Subjects = page(() => import("./pages/Subjects"), "Subjects");

export function App() {
  const route: Route = useRoute();
  if (route.name === "voice") return <Suspense fallback={null}><VoicePage id={route.id} /></Suspense>;
  return (
    <div className="flex min-h-screen">
      <Sidebar route={route} />
      {/* Dưới 1100px thanh bên thành lớp phủ: chừa chỗ cho nút mở nó ở góc trên trái. */}
      <main className="relative min-w-0 flex-1 max-[1099px]:pt-10">
        <ErrorBoundary resetKey={JSON.stringify(route)}>
          <Suspense fallback={<div className="flex h-screen items-center justify-center font-mono text-[12px] text-faint">Đang mở…</div>}>
            {/* Một phần tử cho cả "/" và "/graph?c=…": bấm một mệnh đề không dựng lại đồ thị (giữ vị trí, mệnh đề đang chọn). */}
            {(route.name === "home" || route.name === "graph") && (
              <GraphHome subjectId={route.name === "home" ? route.subjectId : null} claimId={route.name === "graph" ? route.claimId : null} />
            )}
            {route.name === "overview" && <Overview />}
            {route.name === "subjects" && <Subjects />}
            {route.name === "subject" && <SubjectPage key={route.id} id={route.id} />}
            {route.name === "session" && <SessionPage key={route.id} id={route.id} eventId={route.eventId} />}
            {route.name === "cards" && <CardsPage sessionId={route.sessionId} />}
            {route.name === "review" && <ReviewPage />}
            {route.name === "settings" && <Settings />}
            {route.name === "profile" && <Profile />}
          </Suspense>
        </ErrorBoundary>
      </main>
      <CommandPalette />
      <DropOverlay />
      <Shutdown />
    </div>
  );
}
