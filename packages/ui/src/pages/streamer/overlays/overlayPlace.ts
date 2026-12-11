import type { ObsSceneSnapshot, ObsSceneSource } from '@nakama/contracts/obs';
import type { OverlayId } from '@nakama/contracts/overlays';

/**
 * Where one overlay sits on the live scene, in plain words, from the OBS read
 * (`ObsSceneSource.overlay`). Nothing is saved: OBS owns the place and this only reads it, live, every time the scene
 * is read again. `found` is false whenever the overlay is not on the live scene as far as the read can tell; the row
 * then points at its Copy button and never names an old place.
 */
interface OverlayPlace {
  text: string;
  found: boolean;
}

const THIRD = 1 / 3;

/** The canvas region a box's centre falls in: top left … bottom right, or the middle. */
export function regionWords(rect: ObsSceneSource['rect'], canvas: { w: number; h: number }): string {
  const cx = canvas.w > 0 ? (rect.x + rect.w / 2) / canvas.w : 0.5;
  const cy = canvas.h > 0 ? (rect.y + rect.h / 2) / canvas.h : 0.5;
  const row = cy < THIRD ? 'top' : cy > 2 * THIRD ? 'bottom' : '';
  const column = cx < THIRD ? 'left' : cx > 2 * THIRD ? 'right' : '';
  return [row, column].filter(Boolean).join(' ') || 'the middle';
}

const sizeWords = (rect: ObsSceneSource['rect']) => `${Math.round(rect.w)} × ${Math.round(rect.h)}`;

export const NOT_CONNECTED = 'OBS is not connected, so Nakama can’t see where it sits.';
export const NOT_READ = 'Nakama has not read your live scene yet.';

export function overlayPlace(snapshot: ObsSceneSnapshot | null, id: OverlayId): OverlayPlace {
  if (!snapshot || snapshot.state !== 'connected') return { text: NOT_CONNECTED, found: false };
  const read = snapshot.sources;
  if (!read) return { text: NOT_READ, found: false };
  const copies = read.sources.filter((s) => s.overlay === id);
  // A source inside a group or a nested scene is not in the read (groups are their own card), so it reads as absent.
  if (copies.length === 0) {
    return { text: `Not on your live scene (${read.scene}). Copy its link and add it in OBS as a Browser source.`, found: false };
  }
  if (copies.every((s) => !s.visible)) return { text: `On ${read.scene}, hidden in OBS.`, found: true };
  const places = copies.map((s) => `${regionWords(s.rect, read.canvas)}, ${sizeWords(s.rect)}${s.visible ? '' : ' (hidden)'}`);
  return { text: `On ${read.scene}: ${places.join('; ')}.`, found: true };
}
