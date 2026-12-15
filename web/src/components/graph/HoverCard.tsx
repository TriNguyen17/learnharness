import { useLayoutEffect, useRef, useState } from "react";
import type { Claim } from "../../../../shared/graph";
import { InlineMarkdown } from "@/components/Markdown";

const GAP = 14;
const EDGE = 8;

/** Chỗ đặt thẻ: dưới phải con trỏ; tràn mép thì lật sang trái/lên trên; vẫn không vừa thì dính mép trái/trên của khung. */
export function placeCard(x: number, y: number, w: number, h: number, boxW: number, boxH: number): { left: number; top: number } {
  const axis = (p: number, size: number, box: number) => {
    if (p + GAP + size <= box - EDGE) return p + GAP;
    if (p - GAP - size >= EDGE) return p - GAP - size;
    return Math.max(EDGE, Math.min(p + GAP, box - EDGE - size));
  };
  return { left: axis(x, w, boxW), top: axis(y, h, boxH) };
}

/** Thẻ nổi cạnh con trỏ khi rê vào một mệnh đề: câu mệnh đề và các buổi học (hoặc ghi chú) có nó. */
export function HoverCard({ claim, x, y, places, boxW, boxH }: { claim: Claim; x: number; y: number; places: string[]; boxW: number; boxH: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState({ w: 288, h: 120 });
  // Đo lại sau mỗi lần render (nội dung đổi theo mệnh đề); chỉ đặt lại khi kích thước khác, nên không lặp.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && (el.offsetWidth !== card.w || el.offsetHeight !== card.h)) setCard({ w: el.offsetWidth, h: el.offsetHeight });
  });
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-20 w-72 rounded-md border border-line-strong bg-surface/95 px-3 py-2.5 shadow-[0_16px_40px_-16px_#000] backdrop-blur"
      style={placeCard(x, y, card.w, card.h, boxW, boxH)}
    >
      <p className="line-clamp-4 text-[13px] leading-snug text-bright"><InlineMarkdown>{claim.text}</InlineMarkdown></p>
      {places.length > 0 && (
        <>
          <p className="label-caption mt-2 mb-1">Buổi học</p>
          <ul className="flex flex-col gap-0.5">
            {places.slice(0, 4).map((p) => <li key={p} className="truncate rounded bg-raised/70 px-2 py-0.5 text-[12px] text-text">{p}</li>)}
            {places.length > 4 && <li className="px-2 text-[11px] text-faint">và {places.length - 4} nơi khác</li>}
          </ul>
        </>
      )}
    </div>
  );
}
