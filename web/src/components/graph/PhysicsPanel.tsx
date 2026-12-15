import { DEFAULT_PHYSICS, PHYSICS_RANGE, type Physics } from "@/graphView";
import { Button } from "@/components/ui/button";

const LABEL: Record<keyof typeof PHYSICS_RANGE, string> = {
  repulsion: "Lực đẩy giữa các điểm", attraction: "Lực hút của cạnh", length: "Độ dài cạnh", center: "Kéo về điểm hút của cụm",
  cluster: "Kéo về trọng tâm cụm", friction: "Ma sát", depthStrength: "Độ mạnh theo độ sâu", depthSpacing: "Khoảng cách mỗi tầng",
};

/** Các thanh chỉnh lực của đồ thị (nằm trong popover "Lực" ở thanh công cụ). */
export function PhysicsPanel({ p, set }: { p: Physics; set: (p: Physics) => void }) {
  return (
    <div className="flex w-60 flex-col gap-2 text-[12px]">
      <p className="label-caption">Chỉnh lực</p>
      {(Object.keys(PHYSICS_RANGE) as (keyof typeof PHYSICS_RANGE)[]).map((k) => {
        const [lo, hi, step] = PHYSICS_RANGE[k];
        return (
          <label key={k} className="flex flex-col gap-0.5">
            <span className="flex justify-between text-muted"><span>{LABEL[k]}</span><span className="tabular text-text">{p[k]}</span></span>
            <input type="range" min={lo} max={hi} step={step} value={p[k]} onChange={(e) => set({ ...p, [k]: Number(e.target.value) })} className="h-1 cursor-pointer accent-[#d9dde4]" />
          </label>
        );
      })}
      <label className="mt-1 flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" checked={p.backdrop} onChange={() => set({ ...p, backdrop: !p.backdrop })} className="accent-[#d9dde4]" />Quầng sáng cho mỗi cụm</label>
      <label className="flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" checked={p.labels} onChange={() => set({ ...p, labels: !p.labels })} className="accent-[#d9dde4]" />Tên cụm</label>
      <Button size="sm" className="mt-1 self-end" onClick={() => set(DEFAULT_PHYSICS)}>Mặc định</Button>
    </div>
  );
}
