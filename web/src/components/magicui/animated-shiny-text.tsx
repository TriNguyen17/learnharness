// Dựa theo magicui (MIT): https://github.com/magicuidesign/magicui
// Chữ có một vệt sáng chạy qua, dùng cho trạng thái "AI đang làm…". Keyframes `shiny-text` nằm trong styles.css.
import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/cn";

export function AnimatedShinyText({ children, className, shimmerWidth = 100 }: { children: ReactNode; className?: string; shimmerWidth?: number }) {
  return (
    <span
      style={{ "--shiny-width": `${shimmerWidth}px` } as CSSProperties}
      className={cn(
        "animate-shiny-text bg-clip-text bg-no-repeat text-muted/80 [background-position:0_0] [background-size:var(--shiny-width)_100%]",
        "bg-gradient-to-r from-transparent via-bright/90 via-50% to-transparent",
        className,
      )}
    >
      {children}
    </span>
  );
}
