import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Khung nội dung: nền tối hơi nhô, viền mảnh, ánh sáng nhẹ ở mép trên. */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("relative rounded-lg border border-line bg-surface", className)}
      {...props}
    />
  );
}

export function CardHeader({ className, icon, meta, children, ...props }: HTMLAttributes<HTMLDivElement> & { icon?: ReactNode; meta?: ReactNode }) {
  return (
    <div className={cn("flex items-center gap-2.5 border-b border-line px-4 py-3 [&>svg]:size-3.5 [&>svg]:text-faint", className)} {...props}>
      {icon}
      <div className="min-w-0 flex-1">{children}</div>
      {meta && <div className="shrink-0 text-xs text-muted">{meta}</div>}
    </div>
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn("label-caption text-muted", className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4", className)} {...props} />;
}
