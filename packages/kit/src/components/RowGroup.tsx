import type { ReactNode } from 'react';

/**
 * A named group of rows inside a card or a page: a small heading, an optional sentence under it, then its rows,
 * spaced by the row gap. Settings groups its settings with it, and Overview's brain box puts the Brain above the
 * Helpers with it. It draws no frame of its own: it lives inside a card, or stands as a block on a page.
 */
export function RowGroup({ title, description, aside, children }: {
  title: string;
  description?: string;
  /** Something small on the heading's right: a count, a pill. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section data-kit="row-group" aria-label={title} className="flex flex-col gap-2 min-w-0">
      <header className="flex items-center gap-2 min-w-0">
        <span className="flex flex-col flex-1 min-w-0">
          <h3 className="text-eyebrow uppercase tracking-wider text-ink-muted">{title}</h3>
          {description && <p className="text-caption text-ink-muted">{description}</p>}
        </span>
        {aside && <span className="shrink-0">{aside}</span>}
      </header>
      <div className="flex flex-col gap-3 min-w-0">{children}</div>
    </section>
  );
}

/**
 * A settings screen's groups, side by side when the space they sit in is wide and stacked when it is not. It follows
 * its OWN width (a size container), never the window's, so the same groups reflow the same way in the app's page, in
 * a narrow column, and in the gallery's phone frame.
 */
export function SettingsGrid({ children }: { children: ReactNode }) {
  return (
    <div data-kit="settings-grid" className="@container min-w-0">
      <div className="grid grid-cols-1 @4xl:grid-cols-2 gap-gutter items-start min-w-0">{children}</div>
    </div>
  );
}
