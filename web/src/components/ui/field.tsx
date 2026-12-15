import type { InputHTMLAttributes, LabelHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

const box =
  "w-full rounded-md border border-line bg-void/70 px-3 text-[13.5px] text-text placeholder:text-faint transition-colors hover:border-line-strong focus:border-white/25 focus:bg-void focus:outline-none";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(box, "h-9", className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(box, "py-2.5 leading-relaxed resize-y", className)} {...props} />;
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(box, "h-8 cursor-pointer pr-2", className)} {...props} />;
}

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("mb-1.5 block text-[13px] font-medium text-text", className)} {...props} />;
}

/** Công tắc bật/tắt, dùng như checkbox. */
export function Switch({ checked, onChange, label, className }: { checked: boolean; onChange: () => void; label: string; className?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
        checked ? "border-bright/60 bg-bright/85" : "border-line-strong bg-raised",
        className,
      )}
    >
      <span className={cn("size-3.5 rounded-full transition-transform duration-150", checked ? "translate-x-[18px] bg-void" : "translate-x-[2px] bg-muted")} />
    </button>
  );
}
