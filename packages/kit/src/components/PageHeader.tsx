import type { ReactNode } from 'react';

/** A screen's title and its one-line purpose, with the screen-wide status and the bell on the right. The right side
 *  stays on the title's row while it fits, and drops under it, still on the right, when it does not. */
export function PageHeader({ title, subtitle, aside }: { title: string; subtitle?: string; aside?: ReactNode }) {
  return (
    <header data-kit="page-header" className="flex flex-wrap items-center gap-3">
      <span className="flex flex-col flex-1 min-w-48">
        <h1 className="text-page-title text-ink">{title}</h1>
        {subtitle && <p className="text-body text-ink-muted">{subtitle}</p>}
      </span>
      {aside && <span className="flex flex-wrap items-center justify-end gap-2 ml-auto">{aside}</span>}
    </header>
  );
}
