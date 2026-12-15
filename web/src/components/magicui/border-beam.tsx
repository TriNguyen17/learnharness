// Dựa theo magicui (MIT): https://github.com/magicuidesign/magicui
// Vệt sáng chạy vòng quanh viền của khung cha (khung cha cần `relative` và bo góc).
import { motion, type MotionStyle, type Transition } from "motion/react";
import { cn } from "@/lib/cn";

export function BorderBeam({
  className,
  size = 60,
  delay = 0,
  duration = 6,
  colorFrom = "#d2a85b",
  colorTo = "#8b9be8",
  transition,
  style,
  reverse = false,
  initialOffset = 0,
  borderWidth = 1,
}: {
  className?: string;
  /** Độ dài vệt sáng (px). */
  size?: number;
  delay?: number;
  /** Số giây chạy hết một vòng. */
  duration?: number;
  colorFrom?: string;
  colorTo?: string;
  transition?: Transition;
  style?: MotionStyle;
  reverse?: boolean;
  initialOffset?: number;
  borderWidth?: number;
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-[inherit] border-(length:--border-beam-width) border-transparent [mask-clip:padding-box,border-box] [mask-composite:intersect] [mask-image:linear-gradient(transparent,transparent),linear-gradient(#000,#000)]"
      style={{ "--border-beam-width": `${borderWidth}px` } as React.CSSProperties}
    >
      <motion.div
        className={cn("absolute aspect-square bg-gradient-to-l from-(--beam-from) via-(--beam-to) to-transparent", className)}
        style={{
          width: size,
          offsetPath: `rect(0 auto auto 0 round ${size}px)`,
          "--beam-from": colorFrom,
          "--beam-to": colorTo,
          ...style,
        } as MotionStyle}
        initial={{ offsetDistance: `${initialOffset}%` }}
        animate={{ offsetDistance: reverse ? [`${100 - initialOffset}%`, `${-initialOffset}%`] : [`${initialOffset}%`, `${100 + initialOffset}%`] }}
        transition={{ repeat: Infinity, ease: "linear", duration, delay: -delay, ...transition }}
      />
    </div>
  );
}
