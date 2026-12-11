import { useEffect, useState } from 'react';
import type { KnownSnapshot } from '@nakama/contracts/modules';
import { useProfile } from '../../store/profile.ts';
import { stagePreviewRuns } from './stagePreview.ts';

/**
 * Whether the stage preview runs (stagePreview.ts), kept true to the daemon while the Studio is open. A live
 * `profile.changed` lays the new facts over the last answer but not the modules' states, so going live or off air
 * would leave the OBS module's state stale. When `streamingNow` flips after the Studio opened, the profile is read
 * again: the daemon has reconciled the modules before it announces the change (profileService `setFacts`).
 */
export function useStagePreview(snapshot: KnownSnapshot): boolean {
  const streaming = snapshot?.facts?.streamingNow;
  // The value last seen (a holder, as in useLoadRecord.ts: reading it is not a render).
  const [seen] = useState(() => ({ current: streaming }));
  useEffect(() => {
    if (seen.current === streaming) return;
    const before = seen.current;
    seen.current = streaming;
    // The first answer arriving is not a flip: it already carries the modules' states.
    if (before === undefined || streaming === undefined) return;
    const ask = new AbortController();
    void useProfile.getState().load(ask.signal);
    return () => ask.abort();
  }, [streaming]);
  return stagePreviewRuns(snapshot);
}
