import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ActionBanner, NotificationBell, Page } from '@nakama/kit';
import { placeIssues, streamPlace, type SystemIssue } from '../adapters/issues.ts';
import { useSystemIssues } from './useSystemIssues.ts';

/**
 * Every app screen's frame (docs/ui/ARCHITECTURE.md): the kit's Page with the header's standing control (the bell;
 * the theme is one Settings row, pages/settings/rows/ThemeRow.tsx) and the screen's one banner. A screen never places a banner or a bell itself: it names its
 * own issues, and this decides, by the one rule in adapters/issues.ts, which issue is the banner and which wait
 * behind the bell, so no issue shows twice and no screen has two banners.
 */
export function AppPage({ title, subtitle, status, lead, issues = NO_ISSUES, children }: {
  title: string;
  subtitle?: string;
  /** The screen-wide status in the header, before the bell (a pill or two). */
  status?: ReactNode;
  /** A block that stays above the banner (Overview's connection strip). Most screens have none. */
  lead?: ReactNode;
  /** The screen's own issues, most pressing first. They come before the app's link issues. */
  issues?: readonly SystemIssue[];
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const all = [...issues, ...useSystemIssues()];
  // A stream issue takes the banner only on the stream's own screens; elsewhere it waits behind the bell.
  const { banner, notices } = placeIssues(all, { streamPlace: streamPlace(pathname) });
  const press = (fix: SystemIssue['fix']) => { if (fix?.run) fix.run(); else if (fix?.to) navigate(fix.to); };
  return (
    <Page
      title={title}
      subtitle={subtitle}
      aside={(
        <>
          {status}
          <NotificationBell notices={notices} onOpen={(id) => press(all.find((i) => i.id === id)?.fix)} />
        </>
      )}
    >
      {lead}
      {banner && (
        <ActionBanner
          title={banner.title}
          body={banner.detail}
          action={banner.fix && { label: banner.fix.label, icon: banner.fix.icon, onClick: () => press(banner.fix) }}
        />
      )}
      {children}
    </Page>
  );
}

const NO_ISSUES: readonly SystemIssue[] = [];
