import { useEffect, useState } from 'react';
import { getAvatarState, type AvatarState } from '../../../api/avatar.ts';
import { liveInObs } from '../../companions/studioControl.ts';

/** How often the renderer list is read: the Companion Studio's own pace (`useCompanionStudio`, 2 s). */
export const LIVE_POLL_MS = 2000;

/** The companion is live in an OBS source: the daemon's renderer list, read the way the Studio reads it, judged by the
 *  Studio's one rule (`liveInObs`). While it is, a preview here would run a second engine beside OBS's. */
export function useLiveInObs(): boolean {
  const [renderers, setRenderers] = useState<AvatarState['renderers']>([]);
  useEffect(() => {
    let alive = true;
    const tick = () => getAvatarState().then((s) => { if (alive) setRenderers(s.renderers); }, () => undefined);
    void tick();
    const timer = setInterval(tick, LIVE_POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  return liveInObs(renderers);
}
