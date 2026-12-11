/**
 * A renderer page hands its renderer the frame cap (contract C1): the link's `fps=30|60|120|uncapped`, then the prefs
 * the daemon sent on the avatar channel, then 60 (uncapped: Infinity). The page owns the choice; the renderer takes a number (`setFrameCap`).
 *
 * Both hooks are the renderer's, surfaced by `useAvatarStage`: `setFrameCap` (the renderer's setter) and
 * `prefsFrameCap` (the `frameCap` of the last `companionPrefs` command). A build without them does nothing here.
 */
import { useEffect } from 'react';
import { frameCapParam, idleRateParam, pickFrameCap, pickIdleRate } from '../lib/companionPrefs.ts';

export interface FrameCapStage {
  setFrameCap?: (fps: number) => void;
  prefsFrameCap?: number;
  /** The idle rate beside it: the renderer's setter (null: none) and the `idleRate` of the last `companionPrefs`. */
  setIdleFps?: (fps: number | null) => void;
  prefsIdleRate?: number;
}

export function useOverlayFrameCap(stage: FrameCapStage, params: URLSearchParams): void {
  const { setFrameCap, prefsFrameCap } = stage;
  const fromLink = frameCapParam(params);
  useEffect(() => {
    setFrameCap?.(pickFrameCap(fromLink, prefsFrameCap));
  }, [setFrameCap, fromLink, prefsFrameCap]);
  // The idle rate: the link's `idlefps=`, then the prefs the daemon resolved for the profile, then none.
  const { setIdleFps, prefsIdleRate } = stage;
  const idleFromLink = idleRateParam(params);
  useEffect(() => {
    setIdleFps?.(pickIdleRate(idleFromLink, prefsIdleRate));
  }, [setIdleFps, idleFromLink, prefsIdleRate]);
}
