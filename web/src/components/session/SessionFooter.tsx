import { useState } from "react";
import type { Session, SessionModel } from "../../../../shared/schemas";
import { api } from "@/api";
import { ModelPills } from "@/components/ModelPills";
import { formatTokens, mainRole, totalTokens } from "@/sessionView";
import { modelName } from "@/modelNames";

/** Chân khung câu hỏi như video: token lượt cuối / cả buổi, model và mức suy nghĩ của buổi (nút Dừng nằm ở dòng trạng thái ngay trên). */
export function SessionFooter({ s }: { s: Session }) {
  const [error, setError] = useState<string | null>(null);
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
        <span className="tabular" title={`Lượt cuối: ${last.model ? modelName(last.model) : ""} ${last.effort ?? ""}, ${Math.round(last.durationMs / 1000)} giây`}>
          {formatTokens(last.input + last.output)} / {formatTokens(totalTokens(s.usage))} token
        </span>
      )}
      {error && <span className="text-bad">{error}</span>}
      <span className="flex-1" />
      {role && s.phase !== "done" && <ModelPills role={role} value={s.modelOverride} onChange={(m) => void setModel(m)} disabled={running} />}
    </div>
  );
}
