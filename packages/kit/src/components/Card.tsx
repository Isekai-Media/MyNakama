import type { MouseEvent, ReactNode } from 'react';
import { loadSectionOpen, saveSectionOpen, sectionStore, type SectionStore } from './Collapsible.tsx';
import { Icon, type IconName } from './icons.tsx';

/** A press on a control in the header (the aside's button, switch or link) is that control's, never the card's. */
const CONTROL = 'button, a, input, select, textarea, label, [role="switch"], [role="tab"]';
function keepControlPress(e: MouseEvent<HTMLElement>): void {
  const control = (e.target as Element | null)?.closest?.(CONTROL);
  // A button has no default of its own, so cancelling the press's default only stops the header from folding.
  if (control && e.currentTarget.contains(control) && control.tagName === 'BUTTON') e.preventDefault();
}

export type CardTone = 'line' | 'attention';
/** Literal class strings, so the stylesheet keeps both. */
const BORDER: Record<CardTone, string> = { line: 'border-line', attention: 'border-attention' };

/**
 * The card shell (SPEC.md, Card anatomy), the ONE base every section card is built on: a header (icon, title,
 * subtitle, and an aside on the right for the card's own status or one control), a body, and an optional actions row.
 * Padding is `card`, the gap between the three slots is `card-gap`. `loading` keeps the header and shows a skeleton
 * body.
 *
 * It folds by default: the header is the control (a native details element, so the card holds no state of its own
 * and the page reflows by itself when one closes). With an `id` the open state is remembered per viewer, as a
 * `Collapsible`'s is. `collapsed` is what the header says only while the card is closed (a line of checks, a count).
 * `open` and `onToggle` hand the state to the screen, for a body that must stop its reads while closed.
 * `collapsible={false}` is the plain shell (a card that is the whole page, or one in a mock).
 * `tone="attention"` draws the border in the attention role, for a card that waits on the person (a Brain's start-up
 * question); every other card keeps the plain line.
 */
export function Card({ id, tone = 'line', icon, title, subtitle, aside, actions, loading = false, className = '', children, collapsible = true, open, onToggle, collapsed, store, titleId, subtitleId }: {
  /** Remembers the open state per viewer under this id (`nakama.section.<id>`). */
  id?: string;
  /** The border's role: the plain line, or attention for a card that waits on the person. */
  tone?: CardTone;
  icon?: IconName;
  title: string;
  subtitle?: string;
  aside?: ReactNode;
  actions?: ReactNode;
  loading?: boolean;
  className?: string;
  children?: ReactNode;
  collapsible?: boolean;
  /** The screen holds the state: the card shows this, and says each change through `onToggle`. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  /** Shown in the header only while the card is closed. */
  collapsed?: ReactNode;
  /** For tests; the page uses the browser's. */
  store?: SectionStore | null;
  /** Ids on the title and subtitle, so a surrounding element can name them (a Dialog's aria-labelledby and aria-describedby). */
  titleId?: string;
  subtitleId?: string;
}) {
  const shell = `flex flex-col p-card rounded-card border ${BORDER[tone]} bg-surface shadow-raised min-w-0 ${className}`;
  const toneAttr = tone === 'line' ? {} : { 'data-tone': tone };
  const titles = (
    <span className="flex flex-col flex-1 min-w-0">
      <h2 id={titleId} className="text-section text-ink">{title}</h2>
      {subtitle && <p id={subtitleId} className="text-caption text-ink-muted">{subtitle}</p>}
      {collapsible && collapsed != null && collapsed !== false && (
        <span data-kit="card-collapsed" className="mt-1.5 [details[open]>summary_&]:hidden">{collapsed}</span>
      )}
    </span>
  );
  const body = <div className="flex flex-col gap-3 min-w-0 flex-1">{loading ? <LoadingBars /> : children}</div>;
  const foot = actions && <footer className="flex flex-wrap items-center gap-2">{actions}</footer>;

  if (!collapsible) {
    return (
      <section data-kit="card" {...toneAttr} aria-busy={loading || undefined} className={`${shell} gap-card-gap`}>
        <header className="flex items-start gap-3">
          {icon && <span className="text-accent mt-0.5"><Icon name={icon} size="xl" /></span>}
          {titles}
          {aside && <span className="shrink-0">{aside}</span>}
        </header>
        {body}
        {foot}
      </section>
    );
  }

  const s = store === undefined ? sectionStore() : store;
  const isOpen = open ?? (id ? loadSectionOpen(id, s) : true);
  return (
    <section data-kit="card" {...toneAttr} data-section={id} aria-busy={loading || undefined} className={shell}>
      <details
        open={isOpen}
        onToggle={(e) => {
          const next = e.currentTarget.open;
          if (id) saveSectionOpen(id, next, s);
          if (next !== isOpen || open === undefined) onToggle?.(next);
        }}
        className="flex flex-col flex-1 min-w-0 [&::details-content]:flex [&::details-content]:flex-col [&::details-content]:flex-1 [&::details-content]:min-w-0"
      >
        <summary
          onClick={keepControlPress}
          className="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none flex items-start gap-3 rounded-control focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent"
        >
          {icon && <span className="text-accent mt-0.5"><Icon name={icon} size="xl" /></span>}
          {titles}
          {aside && <span className="shrink-0">{aside}</span>}
          <span aria-hidden="true" data-kit="card-fold" className="shrink-0 mt-1 text-ink-muted transition-transform [details[open]>summary>&]:rotate-90">
            <Icon name="chevronRight" size="lg" />
          </span>
        </summary>
        <div className="mt-card-gap flex flex-col gap-card-gap flex-1 min-w-0">
          {body}
          {foot}
        </div>
      </details>
    </section>
  );
}

/** The card's loading body: three soft bars where the content will be. */
function LoadingBars() {
  return (
    <span role="status" aria-label="Loading" className="flex flex-col gap-2">
      <span className="h-3 w-full rounded-pill bg-surface-raised animate-pulse" />
      <span className="h-3 w-full rounded-pill bg-surface-raised animate-pulse" />
      <span className="h-3 w-2/3 rounded-pill bg-surface-raised animate-pulse" />
    </span>
  );
}
