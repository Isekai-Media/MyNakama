import type { ReactNode } from 'react';
import { Icon } from './icons.tsx';

/**
 * The danger zone: the last block of a settings screen, set apart with the action role's edge, for the things that
 * undo the person's choices (a reset, a fresh first run). Each item is a row with its words and its one button;
 * `status` is the line that says what just happened.
 */
export function DangerZone({ title = 'Danger zone', children }: { title?: string; children: ReactNode }) {
  return (
    <section data-kit="danger-zone" aria-label={title} className="flex flex-col gap-3 p-card rounded-card border border-action/40 bg-action/5 min-w-0">
      <h3 className="flex items-center gap-2 text-card-title text-action"><Icon name="flag" size="sm" />{title}</h3>
      <div className="flex flex-col gap-3 min-w-0">{children}</div>
    </section>
  );
}

/** One item of the danger zone: what it does, what it keeps, its button, and the line after it ran. */
export function DangerAction({ label, help, action, status }: { label: string; help: string; action: ReactNode; status?: ReactNode }) {
  return (
    <div data-kit="danger-action" className="@container flex flex-col gap-2 min-w-0">
      <div className="flex flex-col gap-3 @sm:flex-row @sm:items-center min-w-0">
        <span className="flex flex-col flex-1 min-w-0">
          <span className="text-body font-medium text-ink">{label}</span>
          <span className="text-caption text-ink-muted">{help}</span>
        </span>
        <span className="shrink-0">{action}</span>
      </div>
      {status}
    </div>
  );
}
