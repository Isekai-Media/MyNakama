import { useEffect } from 'react';
import { Card } from '@nakama/kit';
import { previewLink, STUDIO_COPY } from '../../lib/companionStudio.ts';
import { desktopStage } from '../../lib/streamerSetup.ts';
import { ObsPreview } from './ObsPreview.tsx';
import { usePreviewBridge } from './usePreviewBridge.ts';
import { useStageLink } from './useStageLink.ts';
import { drawnOnDesktop } from './drawnOnDesktop.ts';
import { ShowcaseControl } from './ShowcaseControl.tsx';
import { watchObsScenes } from '../../api/obsScenes.ts';
import { useObsScene } from '../../store/obsScene.ts';
import { useProfile } from '../../store/profile.ts';

const WINDOW_TITLE = 'Nakama — OBS preview';

/** The popped-out OBS preview: the overlay at the stage's pixels, scaled to the window, letterboxed, never stretched.
 *  It is the studio's preview in its own window (muted, stage-local), handy on a second monitor, and the Showcase's
 *  demo surface (its button and readout float in the corner). */
export function StagePreviewWindow() {
  const s = useStageLink();
  const snapshot = useProfile((st) => st.snapshot);
  const stage = drawnOnDesktop(snapshot) ? desktopStage(s.screen) : s.stage;
  const src = s.link ? previewLink(s.link) : null;
  const bridge = usePreviewBridge(src);
  useEffect(() => {
    document.title = WINDOW_TITLE;
  }, []);
  // This window is outside the app frame, so the shell's profile read is not here. Desktop mode uses the same
  // primary screen the studio shows.
  useEffect(() => {
    const controller = new AbortController();
    void useProfile.getState().load(controller.signal);
    return () => controller.abort();
  }, []);
  // This window is outside the app's frame, so the shell's OBS watch is not here: its own feeds the same store, so the
  // OBS world is offered here exactly when the studio offers it.
  useEffect(() => watchObsScenes(useObsScene.getState().set), []);
  return (
    <div className="relative h-screen w-screen overflow-hidden">
      <ObsPreview src={src} stage={stage} bridge={bridge} waiting={STUDIO_COPY.previewWaiting} />
      <div className="absolute top-2 right-2">
        <Card title="Showcase"><ShowcaseControl bridge={bridge} /></Card>
      </div>
    </div>
  );
}
