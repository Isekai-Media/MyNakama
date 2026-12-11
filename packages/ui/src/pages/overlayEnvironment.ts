/**
 * The environment the streamer set in the Companion Studio's top strip, applied by the overlay page when it loads (the
 * stage shadow, and the face-cam frame): the OBS source and the studio's preview are the same page and
 * read the same setting (`GET /api/streamer-setup`), so both show what the streamer chose for the link's world. The
 * studio also switches its preview live through the bridge (overlayPreview.ts); this is the load path only.
 */
import { useEffect, useState } from 'react';
import { getStreamerSetup, type StreamerSetupView } from '../api/streamerSetup.ts';
import { shadowOn, type CanvasSizePx, type FacecamRectPx } from '../lib/streamerSetup.ts';
import { watchObsScenes, type ObsSceneSnapshot } from '../api/obsScenes.ts';
import type { SourceMarks } from '@nakama/contracts/settings';
import { deliverMarked, type MarkedSourcesStage } from './overlayMarks.ts';
import { coalescedRead } from './coalescedRead.ts';

/** The stage hooks the environment uses (the engine's, through `useAvatarStage`); a build without one is skipped. */
interface EnvironmentStage extends MarkedSourcesStage {
  setStageShadow?: (on: boolean) => void;
  setFacecamRect?: (rect: FacecamRectPx | null, canvasPx: CanvasSizePx) => void;
}

/**
 * Tell the stage this world's environment; nothing without a world or before the setting is read. The face-cam frame
 * (saved on the stage-size canvas, null for the world's default) goes with the page's own canvas, which is the OBS
 * Browser Source (the preview's frame is the same size); a world without an adjustable box only remembers it.
 */
export function applyEnvironment(
  stage: EnvironmentStage,
  setup: Pick<StreamerSetupView, 'shadowOff' | 'facecamRect'> | null,
  world: string | null,
  canvas: CanvasSizePx | null,
): void {
  if (!setup || !world) return;
  stage.setStageShadow?.(shadowOn(setup.shadowOff, world));
  if (canvas) stage.setFacecamRect?.(setup.facecamRect ?? null, canvas);
}

/** The page's canvas: its viewport, which is the OBS Browser Source (or the preview's frame at the stage size). */
export function pageCanvas(): CanvasSizePx | null {
  if (typeof window === 'undefined' || !(window.innerWidth > 0 && window.innerHeight > 0)) return null;
  return { w: window.innerWidth, h: window.innerHeight };
}

/**
 * Read the setting once for the link's world, then apply it whenever the stage is (again) ready. A failed read leaves
 * the stage as the engine draws it by default.
 */
export function useOverlayEnvironment(stage: EnvironmentStage, world: string | null, ready: boolean, canvas: CanvasSizePx | null): void {
  // First, so the hooks after it keep their places (the OBS environment hand-off: one effect, no state).
  useMarkedSources(stage, ready);
  const [setup, setSetup] = useState<StreamerSetupView | null>(null);
  useEffect(() => {
    if (!world) return;
    const controller = new AbortController();
    getStreamerSetup(controller.signal).then(
      (view) => { if (!controller.signal.aborted) setSetup(view); },
      () => undefined,
    );
    return () => controller.abort();
  }, [world]);
  const { setStageShadow, setFacecamRect } = stage;
  const canvasW = canvas?.w ?? 0;
  const canvasH = canvas?.h ?? 0;
  useEffect(() => {
    if (ready) applyEnvironment({ setStageShadow, setFacecamRect }, setup, world, canvasW > 0 && canvasH > 0 ? { w: canvasW, h: canvasH } : null);
  }, [ready, setup, world, setStageShadow, setFacecamRect, canvasW, canvasH]);
}

/** How often the page reads the saved marks again while OBS is connected (a mark saved in the Studio reaches it). */
export const MARKS_REFRESH_MS = 5000;
/** The longest one marks read may stay open before it is given up (shorter than the refresh, so reads never pile up). */
export const MARKS_READ_TIMEOUT_MS = 4000;

/**
 * The OBS environment's hand-off (slice B; the engine reads it, slice C): the LIVE scene's marked sources reach the stage
 * through `setMarkedSources`, by the same page and hook path as the face-cam rect. The live scene and its sources come
 * from the obs.scene feed; the marks from the streamer setup, read at the start, on every OBS change, and every
 * MARKS_REFRESH_MS while OBS is connected. The stage is told again only when the hand-off changed. A stage without the
 * hook (an engine build before slice C), or not ready, subscribes to nothing. One effect, no React state: the feed and
 * the marks live in its closure and end with it.
 */
export function useMarkedSources(stage: MarkedSourcesStage, ready: boolean): void {
  const { setMarkedSources } = stage;
  useEffect(() => {
    if (!ready || !setMarkedSources) return;
    let snapshot: ObsSceneSnapshot | null = null;
    let marks: SourceMarks | undefined;
    let last: string | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const tell = () => { last = deliverMarked({ setMarkedSources }, last, snapshot, marks, true); };
    // Coalesced (finding 9): one read in flight, one refresh pending, an older answer never undoes a newer one.
    const reader = coalescedRead((signal) => getStreamerSetup(signal), (view) => { marks = view.sourceMarks ?? {}; tell(); }, MARKS_READ_TIMEOUT_MS);
    const readMarks = reader.request;
    const stop = watchObsScenes((next) => {
      const was = snapshot;
      snapshot = next;
      tell();
      if (next.revision !== was?.revision) readMarks();
      const connected = next.state === 'connected';
      if (connected && !timer) timer = setInterval(readMarks, MARKS_REFRESH_MS);
      if (!connected && timer) { clearInterval(timer); timer = undefined; }
    });
    readMarks();
    return () => { reader.dispose(); clearInterval(timer); stop(); };
  }, [ready, setMarkedSources]);
}
