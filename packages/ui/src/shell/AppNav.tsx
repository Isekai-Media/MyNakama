import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CompanionPresence, NavRail, StatusDot } from '@nakama/kit';
import { watchObsScenes } from '../api/obsScenes.ts';
import { activeNav, NAV } from '../lib/nav.ts';
import { useCompanionPicture } from '../hooks/useCompanionPicture.ts';
import { useConnection } from '../store/connection.ts';
import { useObsScene } from '../store/obsScene.ts';
import { useProfile } from '../store/profile.ts';
import { useSpecies } from '../store/species.ts';
import { shownSurfaces } from '@nakama/contracts/modules';
import { useStreamerFacts } from './useStreamerFacts.ts';

/** The rail's line for a user with streamer set up; everyone else reads the kit's own. Draft wording. */
const STREAMER_TAGLINE = 'AI co-hosts for your stream';

/**
 * The app's navigation, from the kit's NavRail: the sections this profile shows, the one the address belongs to lit,
 * and in the foot the companion's presence for everyone (asleep until a persona runs, awake once one does; the rule is
 * hooks/useCompanionPicture.ts) above the daemon's state. It also holds the app's one watch on OBS, which the screens read from store/obsScene.ts.
 */
export function AppNav() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const snapshot = useProfile((s) => s.snapshot);
  const daemon = useConnection((s) => s.daemon);
  const health = useConnection((s) => s.health);
  const picture = useCompanionPicture();
  const { setUp } = useStreamerFacts();

  useEffect(() => watchObsScenes(useObsScene.getState().set), []);
  // The chosen companion is read once the daemon answers; the studio and Settings keep it current after that.
  useEffect(() => {
    if (daemon !== 'connected' || useSpecies.getState().snapshot) return undefined;
    const controller = new AbortController();
    void useSpecies.getState().load(controller.signal);
    return () => controller.abort();
  }, [daemon]);

  const items = shownSurfaces(NAV, snapshot);
  const footer = (
    <>
      {picture.companion && <CompanionPresence companion={picture.companion} name={picture.name} awake={picture.awake} />}
      <span className="flex items-center gap-2 px-2 text-caption text-ink-muted">
        <StatusDot state={daemon} />
        daemon {daemon === 'connected' ? `v${health?.version ?? '?'}` : daemon}
      </span>
    </>
  );
  return (
    <NavRail
      items={items.map((n) => ({ id: n.to, label: n.label, icon: n.icon }))}
      active={activeNav(pathname, items) ?? ''}
      onPick={(to) => navigate(to)}
      footer={footer}
      {...(setUp ? { tagline: STREAMER_TAGLINE } : {})}
    />
  );
}
