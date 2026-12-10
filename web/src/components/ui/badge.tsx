import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";

const tones = {
  neutral: "border-line text-muted",
  star: "border-star/40 text-star bg-star-dim",
  nebula: "border-nebula/40 text-nebula bg-nebula-dim",
  good: "border-good/40 text-good bg-good/10",
  bad: "border-bad/40 text-bad bg-bad/10",
} as const;

export function Badge({ className, tone = "neutral", ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof tones }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium", tones[tone], className)} {...props} />;
}
