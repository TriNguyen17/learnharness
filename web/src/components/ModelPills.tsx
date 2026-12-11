import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import type { Effort, EngineId, RoleName, SessionModel, Settings } from "../../../shared/schemas";
import { api } from "@/api";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/cn";

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

// Cài đặt và danh sách model đọc một lần cho mọi thanh chọn trên trang.
let shared: Promise<{ settings: Settings; models: Record<EngineId, string[]> }> | null = null;
const load = () => (shared ??= Promise.all([api.settings(), api.models()]).then(([settings, models]) => ({ settings, models })).catch((e) => { shared = null; throw e; }));

const PILL = "flex h-6 cursor-pointer items-center gap-1 rounded-md border border-line px-2 font-mono text-[11px] text-muted transition-colors hover:border-line-strong hover:text-text disabled:cursor-default disabled:opacity-40 [&_svg]:size-3";

/**
 * Hai pill chọn model và mức suy nghĩ cho vai chính (như chân thẻ trong video). null là theo Cài đặt; chọn một trong hai
 * thì lưu cả cặp. Model chỉ liệt kê model của engine mà vai đó đang dùng.
 */
export function ModelPills({ role, value, onChange, disabled }: { role: RoleName; value: SessionModel | null; onChange: (m: SessionModel | null) => void; disabled?: boolean }) {
  const [info, setInfo] = useState<{ settings: Settings; models: Record<EngineId, string[]> } | null>(null);
  useEffect(() => { load().then(setInfo).catch(() => {}); }, []);
  if (!info) return null;
  const base = info.settings.roles[role];
  const models = info.models[base.engine] ?? [];
  const model = value?.model ?? base.model ?? models[0] ?? "mặc định";
  const effort = value?.effort ?? base.effort ?? "medium";
  const set = (patch: Partial<SessionModel>) => onChange({ model: value?.model ?? base.model ?? null, effort, ...patch });
  return (
    <div className="flex items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button type="button" className={cn(PILL, value && "text-text")} title="Model cho buổi này">{model}<ChevronDown /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40 border-line-strong bg-surface font-mono text-[12px]">
          <DropdownMenuLabel className="label-mono">Model ({base.engine})</DropdownMenuLabel>
          {models.map((m) => <DropdownMenuItem key={m} onSelect={() => set({ model: m })} className={cn(m === model && "text-bright")}>{m}</DropdownMenuItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onChange(null)}>Theo Cài đặt</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button type="button" className={cn(PILL, value && "text-text")} title="Mức suy nghĩ cho buổi này">{effort}<ChevronDown /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-32 border-line-strong bg-surface font-mono text-[12px]">
          <DropdownMenuLabel className="label-mono">Mức suy nghĩ</DropdownMenuLabel>
          {EFFORTS.map((e) => <DropdownMenuItem key={e} onSelect={() => set({ effort: e })} className={cn(e === effort && "text-bright")}>{e}{e === "max" ? " (chậm)" : ""}</DropdownMenuItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onChange(null)}>Theo Cài đặt</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
