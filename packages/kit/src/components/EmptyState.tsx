import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';

/** What a card says when it has nothing yet, and what would fill it. */
export function EmptyState({ icon = 'sparkle', title, body, action }: {
  icon?: IconName;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div data-kit="empty-state" className="flex flex-col items-center justify-center text-center gap-2 rounded-control border border-dashed border-line px-6 py-8 flex-1">
      <span className="text-accent"><Icon name={icon} size="xl" /></span>
      <span className="text-card-title text-ink">{title}</span>
      {body && <span className="text-body text-ink-muted max-w-sm">{body}</span>}
      {action}
    </div>
  );
}
