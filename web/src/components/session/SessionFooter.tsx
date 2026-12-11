import { Square } from "lucide-react";
import { useState } from "react";
import type { Session, SessionModel } from "../../../../shared/schemas";
import { api } from "@/api";
import { ModelPills } from "@/components/ModelPills";
import { formatTokens, mainRole, totalTokens } from "@/sessionView";

/** Chân khung câu hỏi như video: token lượt cuối / cả buổi, nút Dừng khi AI đang chạy, model và mức suy nghĩ của buổi. */
export function SessionFooter({ s }: { s: Session }) {
  const [error, setError] = useState<string | null>(null);
  // Đã bấm Dừng cho lượt này: khóa nút, tránh bấm nhiều lần trong lúc chờ lượt dừng hẳn.
  const [stopping, setStopping] = useState<string | null>(null);
  const running = s.turn.status === "running";
  const last = s.usage.at(-1);
  const role = mainRole(s);
  const setModel = async (m: SessionModel | null) => {
    setError(null);
    try { await api.setModel(s.id, m); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 font-mono text-[11px] text-faint">
      {last && (
        <span className="tabular" title={`Lượt cuối: ${last.model ?? ""} ${last.effort ?? ""}, ${Math.round(last.durationMs / 1000)} giây`}>
          {formatTokens(last.input + last.output)} / {formatTokens(totalTokens(s.usage))} token
        </span>
      )}
      {running && (
        <button type="button" disabled={stopping === s.turn.startedAt} onClick={() => { setStopping(s.turn.startedAt); void api.abort(s.id); }}
          className="flex h-6 cursor-pointer items-center gap-1 rounded-md border border-bad/40 px-2 text-bad transition-colors hover:bg-bad/10 disabled:cursor-default disabled:opacity-50 [&_svg]:size-3">
          <Square />{stopping === s.turn.startedAt ? "Đang dừng…" : "Dừng"}
        </button>
      )}
      {error && <span className="text-bad">{error}</span>}
      <span className="flex-1" />
      {role && s.phase !== "done" && <ModelPills role={role} value={s.modelOverride} onChange={(m) => void setModel(m)} disabled={running} />}
    </div>
  );
}
