import type { MouseEvent } from 'react';

/**
 * The sections of one screen as a row of tabs (Settings: General, Streamer, Desktop). Each tab is a real link to its
 * section's address; the one in use is marked. `onPick` lets an app that routes in place take the press (it gets
 * the event and calls `preventDefault`); without it the link simply navigates.
 */
export function TabBar({ label, items, active, onPick }: {
  label: string;
  items: ReadonlyArray<{ id: string; label: string; href: string }>;
  active: string | null;
  onPick?: (id: string, event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <nav aria-label={label} data-kit="tab-bar" className="flex gap-1 p-1 rounded-control border border-line bg-surface">
      {items.map((it) => {
        const on = it.id === active;
        return (
          <a
            key={it.id}
            href={it.href}
            aria-current={on ? 'page' : undefined}
            onClick={onPick ? (e) => onPick(it.id, e) : undefined}
            className={[
              'flex-1 text-center px-3 py-2 rounded-control text-body whitespace-nowrap',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70',
              on ? 'bg-surface-raised text-ink font-medium' : 'text-ink-muted hover:text-ink',
            ].join(' ')}
          >
            {it.label}
          </a>
        );
      })}
    </nav>
  );
}
