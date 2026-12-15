import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";

const tones = {
  neutral: "border-line text-muted",
  star: "border-star/30 text-star bg-star-dim",
  nebula: "border-nebula/30 text-nebula bg-nebula-dim",
  good: "border-good/30 text-good bg-good/8",
  bad: "border-bad/30 text-bad bg-bad/8",
} as const;

export function Badge({ className, tone = "neutral", ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof tones }) {
  return <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 rounded-[4px] border px-1.5 font-mono text-[10.5px] tracking-wide whitespace-nowrap uppercase", tones[tone], className)} {...props} />;
}
