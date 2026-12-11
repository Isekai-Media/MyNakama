import type { NoMoveZone, ZoneShape } from '@nakama/contracts/places';
import type { NoEntryShape } from '@nakama/kit';
import type { CanvasSizePx, FacecamRectPx } from '../../lib/streamerSetup.ts';

/** One no-movement zone as the Studio draws it: its shape and its box on the OBS canvas (pixels, top-left origin). */
export interface NoMoveMark { id: string; shape: NoEntryShape; rect: FacecamRectPx }

/** A drawn zone's box on the canvas. The contract's fractions count `up` from the bottom; the canvas counts down from
 *  the top. A circle's radius is a fraction of the picture's width, so it is drawn in its own square. */
function drawnRect(area: ZoneShape, canvas: CanvasSizePx): FacecamRectPx {
  if (area.shape === 'box') {
    return { x: area.x * canvas.w, y: (1 - area.y - area.h) * canvas.h, w: area.w * canvas.w, h: area.h * canvas.h };
  }
  const r = area.r * canvas.w;
  return { x: area.across * canvas.w - r, y: (1 - area.up) * canvas.h - r, w: 2 * r, h: 2 * r };
}

/**
 * Every zone of the contract's list (`NO_MOVE_ZONES`), as a mark for the Studio's preview. A zone that follows the
 * face cam takes its live frame, and is left out while no frame is shown; a drawn zone takes its own shape.
 */
export function noMoveMarks(zones: readonly NoMoveZone[], facecam: FacecamRectPx | null, canvas: CanvasSizePx): NoMoveMark[] {
  return zones.flatMap((z): NoMoveMark[] => {
    if (z.from === 'follows') return facecam ? [{ id: z.id, shape: 'box', rect: facecam }] : [];
    return [{ id: z.id, shape: z.area.shape, rect: drawnRect(z.area, canvas) }];
  });
}
