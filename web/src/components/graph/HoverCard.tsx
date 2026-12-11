import type { Claim } from "../../../../shared/graph";
import { InlineMarkdown } from "@/components/Markdown";

/** Thẻ nổi cạnh con trỏ khi rê vào một mệnh đề: câu mệnh đề và các buổi học (hoặc ghi chú) có nó. */
export function HoverCard({ claim, x, y, places }: { claim: Claim; x: number; y: number; places: string[] }) {
  return (
    <div
      className="pointer-events-none absolute z-20 w-72 rounded-md border border-line-strong bg-surface/95 px-3 py-2.5 shadow-[0_16px_40px_-16px_#000] backdrop-blur"
      style={{ left: x + 14, top: y + 14 }}
    >
      <p className="line-clamp-4 text-[13px] leading-snug text-bright"><InlineMarkdown>{claim.text}</InlineMarkdown></p>
      {places.length > 0 && (
        <>
          <p className="label-mono mt-2 mb-1">Buổi học</p>
          <ul className="flex flex-col gap-0.5">
            {places.slice(0, 4).map((p) => <li key={p} className="truncate rounded bg-raised/70 px-2 py-0.5 text-[12px] text-text">{p}</li>)}
            {places.length > 4 && <li className="px-2 text-[11px] text-faint">và {places.length - 4} nơi khác</li>}
          </ul>
        </>
      )}
    </div>
  );
}
