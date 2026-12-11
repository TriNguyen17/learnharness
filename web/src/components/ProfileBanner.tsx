import { Loader2, UserRound } from "lucide-react";
import { useState } from "react";
import { api } from "@/api";
import { ErrorNote } from "@/components/ErrorNote";
import { Button } from "@/components/ui/button";
import { go } from "@/router";

/** Lời mời làm phỏng vấn hồ sơ học (khoảng 10 phút) khi chưa có hồ sơ. */
export function ProfileBanner({ onSkip, className }: { onSkip: () => void; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className={className}>
      <div className="flex items-center gap-3 rounded-lg border border-line-strong bg-surface/90 px-3 py-2 backdrop-blur-md">
        <UserRound className="size-4 shrink-0 text-nebula" />
        <p className="min-w-0 flex-1 text-[12.5px] text-text">Chưa có hồ sơ học. <span className="text-muted">Khoảng 10 phút để AI hiểu cách bạn học và dạy hợp hơn.</span></p>
        <Button variant="ghost" size="sm" onClick={onSkip}>Bỏ qua</Button>
        <Button size="sm" disabled={busy} onClick={async () => {
          setBusy(true);
          try { go(`/s/${(await api.startInterview()).id}`); } catch (e) { setError((e as Error).message); setBusy(false); }
        }}>{busy && <Loader2 className="animate-spin" />}Bắt đầu</Button>
      </div>
      <ErrorNote message={error} />
    </div>
  );
}
