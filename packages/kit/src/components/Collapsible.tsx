// From ui/src/components/Collapsible.tsx@8f73630, re-tokened. The app's original is deleted; this is the only one (SPEC.md, Primitives that came from the app).
import type { ReactNode } from 'react';

/** Where a section's open state is remembered, per viewer, under its id (a per-viewer convenience, browser storage). */
export const SECTION_KEY_PREFIX = 'nakama.section.';
const CLOSED = 'closed';
const OPEN = 'open';

export interface SectionStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The browser's store, or null where there is none or it refuses (a private window, a test). */
export function sectionStore(): SectionStore | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Open unless this viewer closed it; a missing or refusing store reads open. */
export function loadSectionOpen(id: string, store: SectionStore | null = sectionStore()): boolean {
  try {
    return store?.getItem(SECTION_KEY_PREFIX + id) !== CLOSED;
  } catch {
    return true;
  }
}

/** For a section that starts closed (a group of extras): open only when this viewer opened it. */
export function loadSectionOpened(id: string, store: SectionStore | null = sectionStore()): boolean {
  try {
    return store?.getItem(SECTION_KEY_PREFIX + id) === OPEN;
  } catch {
    return false;
  }
}

export function saveSectionOpen(id: string, open: boolean, store: SectionStore | null = sectionStore()): void {
  try {
    store?.setItem(SECTION_KEY_PREFIX + id, open ? OPEN : CLOSED);
  } catch {
    /* a blocked store only forgets the section's state */
  }
}

const TITLE = 'text-eyebrow font-semibold text-ink-muted uppercase tracking-wider';

/**
 * One collapsible category (sections fold, so a tab is easier to read and to search),
 * shared by every tab of the Companion Studio: a native details element, open by default, its state remembered
 * per viewer under its id. No hooks: the element owns its open state, the store only seeds it on the next render.
 * `store` is for tests; the page uses the browser's. It nests: a section inside a `Card`, or inside another section,
 * turns only its own arrow (the arrow reads its own details element, never an ancestor's).
 */
export function Collapsible({ id, title, aside, children, store }: {
  id: string;
  title: ReactNode;
  /** A short line beside the title, in the summary. */
  aside?: string;
  children: ReactNode;
  store?: SectionStore | null;
}) {
  const s = store === undefined ? sectionStore() : store;
  return (
    <details
      data-kit="collapsible"
      data-section={id}
      open={loadSectionOpen(id, s)}
      onToggle={(e) => saveSectionOpen(id, e.currentTarget.open, s)}
    >
      <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none flex items-baseline gap-1.5 py-1 rounded-control hover:text-ink focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent">
        <svg viewBox="0 0 24 24" aria-hidden="true" className="w-2.5 h-2.5 shrink-0 self-center fill-none stroke-current stroke-2 text-ink-muted transition-transform [details[open]>summary>&]:rotate-90">
          <path d="M9 6l6 6-6 6" />
        </svg>
        <h3 className={TITLE}>{title}</h3>
        {aside && <span className="ml-auto text-eyebrow text-ink-muted text-right">{aside}</span>}
      </summary>
      <div className="pt-1.5 pb-1 flex flex-col gap-2">{children}</div>
    </details>
  );
}
