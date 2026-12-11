import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { AppPage } from '../../shell/AppPage.tsx';
import { RouteTabs } from '../../shell/RouteTabs.tsx';
import { useProfile } from '../../store/profile.ts';
import { useSettings } from '../../store/settings.ts';
import { visibleTabs } from './tabs.ts';
import { streamerPlace } from './streamerSetupPlace.ts';
import { StreamerSetupPlace } from './StreamerSetupPlace.tsx';

const SUBTITLE = 'How your companion looks, behaves and connects, and where it keeps its things.';

/**
 * Settings in layers (reference sheet 04), as one AppPage. The header carries no profile link:
 * the "Streamer" link and its "How you use Nakama" panel are removed. The tabs come from one list (tabs.ts: General,
 * Desktop, Streamer), and each layer renders below. The Streamer tab of a user not set up is the setup place:
 * it renders here, in place of the route, so the route's streamer-only guard (App.tsx) is never reached for them.
 */
export function SettingsLayout() {
  const snapshot = useProfile((s) => s.snapshot);
  const { pathname } = useLocation();
  useEffect(() => {
    const controller = new AbortController();
    void useSettings.getState().load(controller.signal);
    return () => controller.abort();
  }, []);

  return (
    // The tabs lead the page, so a banner sits under them: the stream's banner shows on the Streamer tab only, under its
    // tab, never above the tabs (the rule is adapters/issues.ts `streamPlace`).
    <AppPage title="Settings" subtitle={SUBTITLE} lead={<RouteTabs label="Settings sections" tabs={visibleTabs(snapshot)} />}>
      <div className="flex flex-col gap-gutter w-full min-w-0">
        {streamerPlace(pathname, snapshot) === 'setup' ? <StreamerSetupPlace /> : <Outlet />}
      </div>
    </AppPage>
  );
}
