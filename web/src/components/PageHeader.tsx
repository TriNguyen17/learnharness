import type { ReactNode } from "react";

export function PageHeader({ title, sub, actions, crumb }: { title: string; sub?: string; actions?: ReactNode; crumb?: string }) {
  return (
    <header className="border-b border-line bg-void/80 backdrop-blur">
      <div className="mx-auto flex max-w-[1240px] items-end gap-6 px-10 pt-9 pb-6">
        <div className="flex-1">
          {crumb && <p className="mb-2 text-xs text-faint">{crumb}</p>}
          <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.02em]">{title}</h1>
          {sub && <p className="mt-1.5 max-w-[72ch] text-muted">{sub}</p>}
        </div>
        {actions}
      </div>
    </header>
  );
}
