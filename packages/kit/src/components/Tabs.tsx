import type { KeyboardEvent } from 'react';
import { Icon } from './icons.tsx';

/** The id of tab `id` in a row given `idPrefix`. */
export const tabId = (prefix: string, id: string): string => `${prefix}-tab-${id}`;
/** The id of the panel a row given `idPrefix` switches in place. */
export const tabPanelId = (prefix: string): string => `${prefix}-panel`;

/**
 * The panels of one card or one area as a row of tabs, switched in place with no address of their own (the persona
 * editor's sections, the Companion Studio's Movements, Model, Voice, Effects and OBS). The tablist pattern: one tab is
 * selected and focusable, the arrow keys move the pick and the focus between tabs (Home and End jump to the ends), and a
 * tab may carry a tooltip. The row scrolls sideways on a narrow window rather than wrapping; `fill` shares the width out
 * evenly instead. `vertical` stands the tabs in a column on the surface with an edge on its left (the Studio's tabs
 * collapsed to a strip beside a full preview), moved by the up and down arrows. A section with its own address is a
 * `TabBar`.
 *
 * `idPrefix`: each tab gets the id `tabId(prefix, id)` and controls the one panel switched in place, whose id is
 * `tabPanelId(prefix)`; the screen gives its `role="tabpanel"` that id and `aria-labelledby` the selected tab's.
 * Without it the tabs carry no ids (a second row of the same tabs, such as a collapsed strip, must not repeat them).
 *
 * `more` is a named group that folds at the end of the row (a persona's Helpers after its Brain): a small button with
 * the group's name, and the group's tabs after it while it is open. A group that holds the selected tab always shows
 * its tabs, so the selected tab is never hidden. The screen holds whether it is open.
 */
export function Tabs<T extends string>({ label, items, active, onPick, fill = false, vertical = false, idPrefix, more }: {
  label: string;
  items: ReadonlyArray<{ id: T; label: string; title?: string }>;
  active: T;
  onPick: (id: T) => void;
  fill?: boolean;
  vertical?: boolean;
  idPrefix?: string;
  more?: {
    label: string;
    items: ReadonlyArray<{ id: T; label: string; title?: string }>;
    open: boolean;
    onToggle: (open: boolean) => void;
  };
}) {
  const [forward, back] = vertical ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft'];
  const grouped = more && more.items.length > 0 ? more : undefined;
  const groupOpen = !!grouped && (grouped.open || grouped.items.some((t) => t.id === active));
  /** Every tab on show, in the row's order: the row's own, then the open group's. */
  const all = groupOpen ? [...items, ...grouped!.items] : items;
  /** The tab a key moves to from tab `from`, or null when the key is not one of the row's. */
  const target = (key: string, from: number): number | null => {
    const n = all.length;
    if (key === forward) return (from + 1) % n;
    if (key === back) return (from - 1 + n) % n;
    if (key === 'Home') return 0;
    if (key === 'End') return n - 1;
    return null;
  };
  /** Pick the tab and move focus to it, so the next key starts from the new tab (the selected tab is the only one in
   *  the tab order). */
  const move = (e: KeyboardEvent<HTMLButtonElement>, from: number): void => {
    const idx = target(e.key, from);
    const next = idx === null ? undefined : all[idx];
    if (idx === null || !next) return;
    e.preventDefault?.();
    onPick(next.id);
    // The group's button sits between the row's own tabs and the group's, so a group tab is one place further on.
    (e.currentTarget?.parentElement?.children[idx < items.length ? idx : idx + 1] as HTMLElement | undefined)?.focus();
  };
  const row = vertical
    ? 'flex flex-col gap-1 p-1.5 overflow-y-auto border-l border-line bg-surface'
    : 'flex gap-1 overflow-x-auto border-b border-line bg-surface';
  const edge = vertical ? 'text-left border-l-2' : '-mb-px border-b-2';
  const tabs = all.map((t, i) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            {...(idPrefix ? { id: tabId(idPrefix, t.id), 'aria-controls': tabPanelId(idPrefix) } : {})}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            title={t.title}
            onClick={() => onPick(t.id)}
            onKeyDown={(e) => move(e, i)}
            className={[
              'px-3 py-2 text-body whitespace-nowrap transition-colors cursor-pointer',
              edge,
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70',
              fill ? 'flex-1' : 'shrink-0',
              on ? 'border-accent text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink',
            ].join(' ')}
          >
            {t.label}
          </button>
        );
      });
  const toggle = grouped && (
    <button
      key="tabs-more"
      type="button"
      data-kit="tabs-more"
      aria-expanded={groupOpen}
      title={groupOpen ? `Hide ${grouped.label}` : `Show ${grouped.label}`}
      onClick={() => grouped.onToggle(!groupOpen)}
      className={[
        'inline-flex items-center gap-1 px-2 py-2 text-caption text-ink-muted hover:text-ink whitespace-nowrap cursor-pointer shrink-0',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70',
        vertical ? 'text-left' : '-mb-px border-b-2 border-transparent',
      ].join(' ')}
    >
      <span className={groupOpen ? 'rotate-90 transition-transform' : 'transition-transform'}><Icon name="chevronRight" size="sm" /></span>
      {grouped.label}
      <span className="text-ink-muted">{grouped.items.length}</span>
    </button>
  );
  return (
    <div role="tablist" aria-label={label} aria-orientation={vertical ? 'vertical' : undefined} data-kit="tabs" className={row}>
      {toggle ? [...tabs.slice(0, items.length), toggle, ...tabs.slice(items.length)] : tabs}
    </div>
  );
}
