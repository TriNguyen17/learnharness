import type { ReactNode } from "react";

export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return (
    <header className="flex items-end gap-6 border-b border-line px-12 pt-12 pb-6">
      <div className="flex-1">
        <h1 className="text-[32px] leading-tight font-bold tracking-[-0.02em]">{title}</h1>
        {sub && <p className="mt-1.5 max-w-[70ch] text-muted">{sub}</p>}
      </div>
      {actions}
    </header>
  );
}
