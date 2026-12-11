import { useEffect, useState } from 'react';
import type { LibraryWorld } from '../../api/avatar.ts';
import type { CanvasSizePx, FacecamRectPx, Pixels } from '../../lib/streamerSetup.ts';
import { canvasOf, facecamDefault, fitFrame } from './facecamFrame.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';

interface FacecamFrameState {
  /** This world has an adjustable face-cam box: the frame and the strip's Face cam group show. */
  available: boolean;
  /** The frame is drawn over the preview (the strip's switch; this session only). */
  shown: boolean;
  setShown: (on: boolean) => void;
  /** The frame as drawn: the drag in progress, else the saved one, else the world's default. */
  rect: FacecamRectPx | null;
  canvas: CanvasSizePx;
  /** A frame of the streamer's own is saved (Reset has something to undo). */
  custom: boolean;
  change: (rect: FacecamRectPx) => void;
  commit: (rect: FacecamRectPx) => void;
  reset: () => void;
}

/**
 * The studio's face-cam frame: the saved rectangle (canvas pixels on the stage size), the drag in
 * progress, and the world's default box. A drag tells the preview live; the drop saves through the daemon, and a refused
 * save puts the preview back on the saved frame. A (re)loaded preview is told the saved frame once it can take one.
 */
export function useFacecamFrame({ world, saved, stage, save, bridge }: {
  world: LibraryWorld | undefined;
  saved: FacecamRectPx | null;
  stage: Pixels;
  save: (rect: FacecamRectPx | null, canvasPx: CanvasSizePx) => Promise<void>;
  bridge: Pick<PreviewBridge, 'can' | 'facecam'>;
}): FacecamFrameState {
  const [draft, setDraft] = useState<FacecamRectPx | null>(null);
  const [shown, setShown] = useState(true);
  const canvas = canvasOf(stage);
  const fallback = facecamDefault(world, canvas);
  const available = fallback !== null;
  const { can, facecam } = bridge;
  const savedKey = saved ? `${saved.x},${saved.y},${saved.w},${saved.h}` : '';

  useEffect(() => {
    if (available && can.facecam) facecam(saved, canvas);
  }, [available, can.facecam, facecam, savedKey, canvas.w, canvas.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const putBack = (): void => facecam(saved, canvas);
  return {
    available,
    shown,
    setShown,
    rect: draft ?? (saved ? fitFrame(saved, canvas) : fallback),
    canvas,
    custom: saved !== null,
    change: (rect) => {
      setDraft(rect);
      facecam(rect, canvas);
    },
    commit: (rect) => {
      const fitted = fitFrame(rect, canvas);
      setDraft(fitted);
      save(fitted, canvas).then(() => setDraft(null), () => { setDraft(null); putBack(); });
    },
    reset: () => {
      setDraft(null);
      facecam(null, canvas);
      save(null, canvas).catch(putBack);
    },
  };
}
