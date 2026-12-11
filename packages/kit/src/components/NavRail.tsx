import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';
import { NAKAMA_MARK } from '../art/brand.ts';

export interface NavItem {
  id: string;
  label: string;
  icon: IconName;
}

/**
 * The app's navigation: a side rail on a wide screen (concepts 01 and 03) or a top bar (concept 02). On a phone the
 * side rail folds into a top row of icons with the mark alone (no wordmark), sized so all six items fit at 390 px;
 * each icon keeps its label as its name. `footer` is the rail's bottom slot (the daemon's state, the resting art).
 */
/** The line under the wordmark when the app hands none: it reads for everyone; a streamer's own line is
 *  the app's to pass. Draft wording (the maintainers set the final public text). */
export const NAV_TAGLINE = 'Your AI companion';

export function NavRail({ items, active, onPick, layout = 'side', footer, tagline = NAV_TAGLINE }: {
  items: readonly NavItem[];
  active: string;
  onPick?: (id: string) => void;
  layout?: 'side' | 'top';
  footer?: ReactNode;
  tagline?: string;
}) {
  const side = layout === 'side';
  return (
    <nav
      aria-label="Nakama"
      data-kit="nav-rail"
      data-layout={layout}
      className={side
        ? 'flex lg:flex-col gap-3 sm:gap-4 p-4 lg:w-64 lg:shrink-0 lg:min-h-full border-b lg:border-b-0 lg:border-r border-line bg-surface'
        : 'flex items-center gap-4 px-4 py-3 border-b border-line bg-surface'}
    >
      <span className="flex items-center gap-2 shrink-0 lg:px-2">
        <img src={NAKAMA_MARK} alt="" className="size-9 shrink-0" />
        <span className={side ? 'hidden sm:flex sm:flex-col' : 'flex flex-col'}>
          <span className="text-section text-ink">Nakama</span>
          <span className={`text-caption text-ink-muted ${side ? 'hidden lg:block' : 'hidden md:block'}`}>{tagline}</span>
        </span>
      </span>
      <ul className={side ? 'flex lg:flex-col gap-0.5 sm:gap-1 overflow-x-auto flex-1 justify-between sm:justify-start' : 'flex gap-1 overflow-x-auto flex-1 justify-center'}>
        {items.map((it) => {
          const on = it.id === active;
          return (
            <li key={it.id}>
              <button
                type="button"
                aria-current={on ? 'page' : undefined}
                aria-label={it.label}
                onClick={() => onPick?.(it.id)}
                className={[
                  'flex items-center gap-3 w-full rounded-control px-2 sm:px-3 py-2 text-body font-medium whitespace-nowrap cursor-pointer',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70',
                  on ? 'bg-accent/15 text-accent' : 'text-ink-muted hover:text-ink hover:bg-surface-raised',
                ].join(' ')}
              >
                <Icon name={it.icon} size="lg" />
                <span className={side ? 'hidden sm:inline' : ''}>{it.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {footer && <div className={side ? 'hidden lg:flex lg:flex-col gap-3 mt-auto' : 'hidden'}>{footer}</div>}
    </nav>
  );
}
