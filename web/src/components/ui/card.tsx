import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Khung nội dung: nền tối hơi nhô, viền mảnh, ánh sáng nhẹ ở mép trên. */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("relative rounded-xl border border-line bg-surface/90 shadow-[inset_0_1px_0_#ffffff08,0_20px_40px_-24px_#000]", className)}
      {...props}
    />
  );
}

export function CardHeader({ className, icon, meta, children, ...props }: HTMLAttributes<HTMLDivElement> & { icon?: ReactNode; meta?: ReactNode }) {
  return (
    <div className={cn("flex items-center gap-2.5 border-b border-line px-5 py-3.5 [&>svg]:size-4 [&>svg]:text-muted", className)} {...props}>
      {icon}
      <div className="min-w-0 flex-1">{children}</div>
      {meta && <div className="shrink-0 text-xs text-muted">{meta}</div>}
    </div>
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("text-[13.5px] font-semibold tracking-tight", className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...props} />;
}
