import { useEffect, useState } from 'react';
import { NOT_STAGED, lockView, mayUnlock, stageSwitch, type StagedLoad } from './companionSwitch.ts';

/** The staged load for the companion in use (companionSwitch.ts `stageSwitch`): a new one on every switch, and
 *  `reloads` counts the ones that load the preview again. */
export function useStagedCompanion(chosen: string | null, hidden: boolean): StagedLoad {
  const [staged, setStaged] = useState<StagedLoad>(NOT_STAGED);
  useEffect(() => {
    setStaged((prev) => stageSwitch(prev, chosen, hidden));
  }, [chosen, hidden]);
  return staged;
}

interface StudioLock {
  /** The staged load's stages are done: the studio's controls take input. */
  unlocked: boolean;
  /** That load's overlay has finished its fade and can be dropped. */
  overlayGone: boolean;
  onFaded: () => void;
}

/**
 * The studio's lock. It opens when the pipeline is done for the staged load, stays open through a later preview
 * reload of the same load (a Retry, a stage size change), and closes again when the companion changes: the overlay
 * is up from the render that carries the new companion.
 */
export function useStudioLock(done: boolean, staged: StagedLoad, chosen: string | null): StudioLock {
  const [unlockedLoad, setUnlockedLoad] = useState<number | null>(null);
  const [fadedLoad, setFadedLoad] = useState<number | null>(null);
  const open = mayUnlock(done, staged, chosen);
  useEffect(() => {
    if (open) setUnlockedLoad(staged.load);
  }, [open, staged.load]);
  return { ...lockView(staged, chosen, unlockedLoad, fadedLoad), onFaded: () => setFadedLoad(staged.load) };
}
