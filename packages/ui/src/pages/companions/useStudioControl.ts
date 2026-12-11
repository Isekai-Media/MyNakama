import { useEffect, useMemo, useState } from 'react';
import { getStudioState, postStudioOp, type StudioStateView } from '../../api/avatar.ts';
import type { StudioOp } from '../../lib/previewBridge.ts';
import { liveInObs, obsView, previewSpeaks, relayControls, studioControl } from './studioControl.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';

/** How often the studio reads the OBS dragon's state while live in OBS (the engine reports up to 4 times a second). */
export const STUDIO_STATE_POLL_MS = 500;

/** Why the studio's preview may rest: an OBS source holds the dragon, or the studio is hidden behind another section. */
interface RestReasons {
  live: boolean;
  /** The studio's first load is done (its controls unlocked). */
  unlocked: boolean;
  hidden: boolean;
}

/** THE rule for the preview's rest (one sender, `useStudioControl`): live in OBS or hidden, once the studio has loaded. A
 *  load still under way runs to its end first, since a resting preview would starve the stages the unlock waits on. */
export function restPreview({ live, unlocked, hidden }: RestReasons): boolean {
  return unlocked && (live || hidden);
}

/** What the studio is doing: its first load done, and whether it is hidden behind another section (the persistent host). */
interface StudioPresence {
  unlocked: boolean;
  hidden?: boolean;
}

/** The daemon's side of one dragon source (injectable for the tests). */
export interface StudioApi {
  post: (op: StudioOp) => Promise<number>;
  state: (signal?: AbortSignal) => Promise<StudioStateView>;
}
const DAEMON: StudioApi = { post: postStudioOp, state: getStudioState };

interface StudioControl {
  /** The controls every studio consumer uses: the preview's bridge, or (live in OBS) the relay with the OBS readout. */
  control: PreviewBridge;
  /** An OBS source is connected: the studio drives the OBS dragon and its preview rests. */
  live: boolean;
  /** Send one studio op to the OBS dragon (the world select's op; a refused op is dropped). */
  relay: (op: StudioOp) => void;
}

/**
 * One dragon source in the studio (2026-11-03). While an OBS source is connected, or while
 * the studio is hidden behind another section (Nakama talks A), the preview rests (`dormant`, by `restPreview`), the OBS dragon's
 * state is read from the daemon, and every control goes to the daemon's relay. A refused op (OBS just left) is
 * dropped: the next renderer read takes the studio off live. With no OBS source, the preview's bridge unchanged.
 */
export function useStudioControl(bridge: PreviewBridge, renderers: readonly { source: string }[], presence: StudioPresence, api: StudioApi = DAEMON): StudioControl {
  const { unlocked, hidden = false } = presence;
  const live = liveInObs(renderers);
  const [view, setView] = useState<StudioStateView | null>(null);

  useEffect(() => {
    if (!live) {
      setView(null);
      return;
    }
    let alive = true;
    const controller = new AbortController();
    const tick = () => api.state(controller.signal).then((v) => { if (alive) setView(v); }, () => undefined);
    void tick();
    const timer = setInterval(tick, STUDIO_STATE_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
      controller.abort();
    };
  }, [live, api]);

  const { dormant, ready, broadcastAudio } = bridge;
  useEffect(() => {
    if (ready) dormant(restPreview({ live, unlocked, hidden }));
  }, [ready, dormant, live, unlocked, hidden]);

  // The spoken reply plays once: the preview speaks broadcast replies while no OBS page is connected, hidden or not (a
  // resting preview still plays its voice). Told once the studio has loaded, when its renderer list has been read; until
  // then the preview's own default (muted) holds, so an OBS source that connected first is never doubled.
  const speaks = previewSpeaks(renderers);
  useEffect(() => {
    if (ready && unlocked) broadcastAudio(speaks);
  }, [ready, unlocked, broadcastAudio, speaks]);

  const relay = useMemo(() => (op: StudioOp) => { void api.post(op).catch(() => undefined); }, [api]);
  const relayed = useMemo(() => relayControls(relay), [relay]);
  const obs = useMemo(() => obsView(view), [view]);
  const control = useMemo(() => studioControl(bridge, live, obs, relayed), [bridge, live, obs, relayed]);
  return { control, live, relay };
}
