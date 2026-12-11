import { MODULE_IDS, moduleRunning, type KnownSnapshot } from '@nakama/contracts/modules';

/**
 * The stage preview runs: the OBS overlay module is RUNNING, not only set up. The daemon
 * serves the preview page only while it runs; off air it serves a page with no script, and a preview loaded then never
 * reports. So the preview, its load stages and the load verdict ask this; the OBS tab and the other Streamer surfaces
 * ask `useModule` (does the module BELONG), so a set-up streamer off air still finds them.
 */
export function stagePreviewRuns(snapshot: KnownSnapshot): boolean {
  return moduleRunning(snapshot, MODULE_IDS.obsOverlay);
}

/** Where the preview would be for a set-up streamer off air (the desktop line's twin, `STUDIO_COPY.noPreviewDesktop`). */
export const PREVIEW_OFF_AIR = 'You are off air, so your companion lives on your desktop. The stage preview shows while you are live.';
