import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Effort, EngineId, RoleName, SessionModel, Settings } from "../../../shared/schemas";
import { api } from "@/api";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/cn";
import { nextModelChoice } from "@/sessionView";
import { modelLabel, modelName } from "@/modelNames";
import { overrideRef, shownModel } from "../../../shared/session-model";

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

// Đọc lại mỗi lần thanh chọn hiện ra, để vừa lưu Cài đặt xong là pill thấy model và engine mới.
const load = () => Promise.all([api.settings(), api.models()]).then(([settings, models]) => ({ settings, models }));

const PILL = "flex h-6 cursor-pointer items-center gap-1 rounded-md border border-line px-2 font-mono text-[11px] text-muted transition-colors hover:border-line-strong hover:text-text disabled:cursor-default disabled:opacity-40 [&_svg]:size-3";

/**
 * Hai pill chọn model và mức suy nghĩ cho vai chính (như chân thẻ trong video). Chỉ trường được chọn đổi; trường còn lại
 * giữ theo Cài đặt của từng vai (null). Model chỉ liệt kê model của engine mà vai đó đang dùng.
 */
export function ModelPills({ role, value, onChange, disabled }: { role: RoleName; value: SessionModel | null; onChange: (m: SessionModel | null) => void; disabled?: boolean }) {
  const [info, setInfo] = useState<{ settings: Settings; models: Record<EngineId, string[]> } | null>(null);
  // Đọc lại khi quay lại tab: Cài đặt có thể vừa đổi ở tab khác.
  // Chỉ nhận kết quả của lần đọc mới nhất: lần đọc cũ trả về muộn không ghi đè Cài đặt mới hơn.
  const seq = useRef(0);
  useEffect(() => {
    const reload = () => {
      const n = ++seq.current;
      load().then((x) => { if (n === seq.current) setInfo(x); }).catch(() => {});
    };
    reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, []);
  if (!info) return null;
  const base = info.settings.roles[role];
  const models = info.models[base.engine] ?? [];
  // Đúng model server sẽ dùng: model đã chọn cho buổi mà không thuộc engine vai đang dùng thì server bỏ qua, pill cũng vậy.
  const ref = overrideRef(base, value, info.models);
  const model = shownModel(base, value, info.models);
  const effort = ref.effort ?? "medium";
  const set = (change: { model?: string | null; effort?: Effort | null }) => onChange(nextModelChoice(value, change));
  return (
    <div className="flex items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button type="button" className={cn(PILL, value && "text-text")} title="Model cho buổi này">{modelName(model)}<ChevronDown /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-40 border-line-strong bg-surface font-mono text-[12px]">
          <DropdownMenuLabel className="label-caption">Model ({base.engine})</DropdownMenuLabel>
          {models.map((m) => <DropdownMenuItem key={m} onSelect={() => set({ model: m })} className={cn(m === model && "text-bright")}>{modelLabel(m)}</DropdownMenuItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onChange(null)}>Theo Cài đặt</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button type="button" className={cn(PILL, value && "text-text")} title="Mức suy nghĩ cho buổi này">{effort}<ChevronDown /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-32 border-line-strong bg-surface font-mono text-[12px]">
          <DropdownMenuLabel className="label-caption">Mức suy nghĩ</DropdownMenuLabel>
          {EFFORTS.map((e) => <DropdownMenuItem key={e} onSelect={() => set({ effort: e })} className={cn(e === effort && "text-bright")}>{e}{e === "max" ? " (chậm)" : ""}</DropdownMenuItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onChange(null)}>Theo Cài đặt</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
