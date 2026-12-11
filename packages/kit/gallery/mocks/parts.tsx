import type { ReactNode } from 'react';
import { CompanionPresence, NavRail, NotificationBell, Page, StatusDot } from '../../src/index.ts';
import { NAV, NOTICES } from '../sample.ts';

/** A mock screen's frame, as the app builds it: the nav (side or top) with the companion's presence in its footer
 *  (asleep until it runs, awake once it does; the mocks' `onAir` sample stands in for running), and the screen as one Page whose header
 *  carries the screen's own status (`aside`) and then the bell. Composition only, no new component. */
export function Screen({ active, title, subtitle, aside, layout = 'side', onAir = false, children }: {
  active: string;
  title: string;
  subtitle: string;
  aside?: ReactNode;
  layout?: 'side' | 'top';
  onAir?: boolean;
  children: ReactNode;
}) {
  const footer = (
    <>
      <CompanionPresence companion="dragon" awake={onAir} />
      <span className="flex items-center gap-2 px-2 text-caption text-ink-muted"><StatusDot state="connected" /> daemon v0.1.0 (sample)</span>
    </>
  );
  return (
    <div data-mock={active} className={`min-h-full bg-canvas text-ink flex ${layout === 'side' ? 'flex-col lg:flex-row' : 'flex-col'}`}>
      <NavRail items={NAV} active={active} layout={layout} footer={footer} />
      <main className="flex-1 min-w-0">
        <Page title={title} subtitle={subtitle} aside={<>{aside}<NotificationBell notices={NOTICES} /></>}>{children}</Page>
      </main>
    </div>
  );
}
