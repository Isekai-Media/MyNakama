import type { ReactNode } from 'react';
import { IconBtn } from './IconBtn.tsx';

/**
 * A panel at the side of a working area (a log beside a terminal) that folds away to the edge: open, it is a column
 * with its title, a short line beside it and its content scrolling inside; folded, it is a slim strip holding only
 * the button that brings it back, so the working area takes the room. The screen holds whether it is open.
 */
export function SidePanel({ title, aside, open, onToggle, children }: {
  title: string;
  /** A short line beside the title (a count). */
  aside?: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  if (!open) {
    return (
      <aside data-kit="side-panel" data-open="false" aria-label={title} className="shrink-0 flex flex-col items-center py-1.5 px-1 border-l border-line bg-surface min-h-0 h-full">
        <IconBtn icon="chevronLeft" label={`Show ${title}`} aria-expanded={false} onClick={() => onToggle(true)} />
      </aside>
    );
  }
  return (
    <aside data-kit="side-panel" data-open="true" aria-label={title} className="w-90 shrink-0 flex flex-col border-l border-line bg-surface min-h-0 h-full">
      <header className="flex items-center gap-2 pl-4 pr-1.5 py-1 border-b border-line shrink-0">
        <h2 className="text-eyebrow uppercase tracking-wider text-ink-muted flex-1 min-w-0 truncate">{title}</h2>
        {aside && <span className="text-caption text-ink-muted whitespace-nowrap">{aside}</span>}
        <IconBtn icon="chevronRight" label={`Hide ${title}`} aria-expanded onClick={() => onToggle(false)} />
      </header>
      <div className="flex-1 min-h-0 flex flex-col">{children}</div>
    </aside>
  );
}
