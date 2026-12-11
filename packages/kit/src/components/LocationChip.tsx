import { Icon, type IconName } from './icons.tsx';
import { TONE_DOT, type Tone } from './tone.ts';

/**
 * Where something is kept, said small in a header: what it is ("Saved in"), the place as the screen says a path, and
 * whether that place is the default or the person's own choice. With `onOpen` it is a button that opens the place.
 * `tone` is the dot before it (the store's state); `title` is the full line a pointer shows.
 */
export function LocationChip({ label, place, tag, tone, title, icon = 'folder', onOpen }: {
  label: string;
  place: string;
  /** "Default", or "Your folder". */
  tag?: string;
  tone?: Tone;
  title?: string;
  icon?: IconName;
  onOpen?: () => void;
}) {
  const inner = (
    <>
      {tone && <span aria-hidden className={`w-1.5 h-1.5 rounded-pill shrink-0 ${TONE_DOT[tone]}`} />}
      <span className="text-ink-muted shrink-0"><Icon name={icon} size="sm" /></span>
      <span className="text-ink-muted shrink-0">{label}</span>
      <span className="text-ink font-mono truncate min-w-0">{place}</span>
      {tag && <span className="shrink-0 rounded-pill bg-surface-raised px-1.5 text-ink-muted">{tag}</span>}
    </>
  );
  const shape = 'inline-flex items-center gap-1.5 max-w-80 min-w-0 rounded-pill border border-line bg-surface px-2.5 py-0.5 text-caption';
  return onOpen ? (
    <button type="button" data-kit="location-chip" title={title} onClick={onOpen}
      className={`${shape} cursor-pointer hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70`}>
      {inner}
    </button>
  ) : (
    <span data-kit="location-chip" title={title} className={shape}>{inner}</span>
  );
}
