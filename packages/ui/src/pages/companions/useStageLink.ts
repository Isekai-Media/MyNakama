import { useEffect, useState } from 'react';
import { getAvatarWorlds, type LibraryWorld } from '../../api/avatar.ts';
import { usePersonas } from '../../store/personas.ts';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { useSettings } from '../../store/settings.ts';
import { useObsScene } from '../../store/obsScene.ts';
import { listDisplays, type Display } from '../../lib/displays.ts';
import { companionPersona, overlayUrl } from '../../lib/overlayLink.ts';
import { offeredStages, stageChoices, suggestedSize, mainScreen, shadowOn, sizeOf, withShadow, type CanvasSizePx, type FacecamRectPx, type OverlaySize, type Pixels } from '../../lib/streamerSetup.ts';
import { canvasOf, scaleFrame } from './facecamFrame.ts';
import type { SourceMark } from '@nakama/contracts/settings';

/**
 * The overlay link and the stage it is shown at: the companion's persona, the streamer setup's world and size,
 * the main screen. One source for the studio's preview and its popped-out window, so both show the same frame.
 */
export function useStageLink() {
  const setup = useStreamerSetup((s) => s.view);
  const patchSetup = useStreamerSetup((s) => s.patch);
  const settings = useSettings((s) => s.snapshot);
  const byId = usePersonas((s) => s.byId);
  const order = usePersonas((s) => s.order);
  const [installed, setStages] = useState<LibraryWorld[]>([]);
  // The OBS world is offered only while OBS is connected: the one connection state the app already holds (the shell's watch).
  const obsConnected = useObsScene((s) => s.snapshot?.state === 'connected');
  const stages = offeredStages(installed, obsConnected);
  const [displays, setDisplays] = useState<Display[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    void useStreamerSetup.getState().load(controller.signal);
    if (!useSettings.getState().snapshot) void useSettings.getState().load(controller.signal);
    void usePersonas.getState().refresh();
    void getAvatarWorlds(controller.signal)
      .then(({ worlds }) => setStages(stageChoices(worlds)))
      .catch(() => undefined);
    void listDisplays().then((d) => { if (!controller.signal.aborted) setDisplays(d); });
    return () => controller.abort();
  }, []);

  const personas = order.map((id) => byId[id]).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const personaId = companionPersona(personas);
  // A saved world the studio does not offer now (a trimmed floor, or the OBS world while OBS is not connected) shows as
  // the first choice; the saved world itself is kept, so the OBS world is back once OBS connects.
  const saved = setup?.overlayWorld ?? null;
  const world = (saved && (stages.length === 0 || stages.some((w) => w.id === saved)) ? saved : stages[0]?.id) ?? saved;
  // The stream size. Desktop mode does not read it: the studio shows the primary screen and does not save that over this.
  const size: OverlaySize = setup?.overlaySize ?? suggestedSize(displays);
  const screen: Pixels | null = mainScreen(displays) ?? windowScreen();
  return {
    persona: personaId ? byId[personaId] : undefined,
    stages,
    world,
    setWorld: (id: string) => void patchSetup({ overlayWorld: id }).catch(() => undefined),
    size,
    screen,
    stage: sizeOf(size, screen),
    // A saved face-cam frame is in the old canvas's pixels: it moves to the new size in the same save.
    setSize: (s: OverlaySize) => {
      const rect = setup?.facecamRect ?? null;
      const to = canvasOf(sizeOf(s, screen));
      const patch = rect ? { overlaySize: s, facecamRect: scaleFrame(rect, canvasOf(sizeOf(size, screen)), to), canvasPx: to } : { overlaySize: s };
      void patchSetup(patch).catch(() => undefined);
    },
    /** The world on stage, with its scene data (the face-cam frame reads its adjustable box). */
    worldInfo: stages.find((w) => w.id === world),
    /** The streamer's face-cam frame on the stage-size canvas (null: the world's default box). */
    facecamRect: setup?.facecamRect ?? null,
    /** Save the face-cam frame (null: back to the world's box); rejects when the daemon refuses. */
    setFacecamRect: async (rect: FacecamRectPx | null, canvasPx: CanvasSizePx): Promise<void> => {
      await patchSetup(rect ? { facecamRect: rect, canvasPx } : { facecamRect: null });
    },
    /** This world's stage shadow, saved per world in `shadowOff`. */
    shadow: shadowOn(setup?.shadowOff, world),
    /** Save this world's shadow; rejects when the daemon refuses, so the caller can put the preview back. */
    setShadow: async (on: boolean): Promise<void> => {
      if (world) await patchSetup({ shadowOff: withShadow(setup?.shadowOff, world, on) });
    },
    /** The marks on OBS sources (the OBS environment), per scene then per source name. */
    sourceMarks: setup?.sourceMarks,
    /** Save one source's mark (null clears it) through the streamer setup's one writer. */
    setSourceMark: (sourceMark: { scene: string; source: string; mark: SourceMark | null }) => void patchSetup({ sourceMark }).catch(() => undefined),
    link: settings ? overlayUrl(settings.settings, { persona: personaId, world }) : null,
  };
}

/** A plain browser cannot list the displays: its own screen, in device pixels. */
function windowScreen(): Pixels | null {
  if (typeof window === 'undefined' || !window.screen?.width) return null;
  const dpr = window.devicePixelRatio || 1;
  return { width: Math.round(window.screen.width * dpr), height: Math.round(window.screen.height * dpr) };
}
