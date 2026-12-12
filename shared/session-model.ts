import type { EngineId, ModelRef, RoleName, Session, SessionModel } from "./schemas";

export const MAIN_ROLES: Record<Session["kind"], RoleName[]> = {
  learn: ["prober", "planner", "teacher"],
  practice: ["coach"],
  profile: [],
};

/** Chỉ đổi vai chính; model không thuộc engine của vai thì giữ model trong Cài đặt. */
export function effectiveRef(base: ModelRef, role: RoleName, s: Pick<Session, "kind" | "modelOverride">, models: Record<EngineId, string[]>): ModelRef {
  return MAIN_ROLES[s.kind].includes(role) ? overrideRef(base, s.modelOverride, models) : base;
}

/** Model của một vai chính khi buổi chọn m. Pill chọn model trên giao diện dùng chung hàm này để hiện đúng model server dùng. */
export function overrideRef(base: ModelRef, m: SessionModel | null, models: Record<EngineId, string[]>): ModelRef {
  if (!m) return base;
  return { ...base, model: m.model !== null && (models[base.engine] ?? []).includes(m.model) ? m.model : base.model, effort: m.effort ?? base.effort };
}

export function checkSessionModel(m: SessionModel | null, engine: EngineId, models: Record<EngineId, string[]>): string | null {
  return m?.model != null && !models[engine].includes(m.model)
    ? `Model "${m.model}" không thuộc engine ${engine}.`
    : null;
}
