/**
 * THE OBS WALLS: where the overlay's Browser Source sits in the scene OBS
 * shows, read as the part of the companion's picture that reaches the stream. A full-canvas source shows all of it
 * and nothing changes; a source that hangs off the canvas, or is cropped, shows a part, and the stage moves its walls
 * in to that part so "go to the left edge" ends at the edge viewers see.
 *
 * Read-only, on demand (at a scene change), on its own short connection like the scene look: it reads the program
 * scene, the canvas size, the scene's items and each browser source's URL, and closes. Nothing here changes OBS.
 * Whatever it cannot tell for certain (a rotated or flipped source, a letterboxing bounds type, a source inside a
 * group, any failure) reads as "all of it": the walls then stay the picture's own border, as before this slice.
 */
import { readShownPart, type ShownPart } from '@nakama/contracts/body';
import { ObsReader, isOurOverlay } from './obsReader.js';

const num = (o: Record<string, unknown>, k: string): number | undefined => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : undefined);
/** OBS alignment bits across: 1 is the item's left edge at its position, 2 its right edge, neither its centre. */
const ALIGN_LEFT = 1, ALIGN_RIGHT = 2;

/**
 * The part of the source's width that is on the canvas, as fractions of the source (0 its left border, 1 its right),
 * from one scene item's transform. Null: all of it, or it cannot be told.
 */
export function shownPart(canvasWidth: number, transform: unknown): ShownPart {
  if (!transform || typeof transform !== 'object' || !(canvasWidth > 0)) return null;
  const t = transform as Record<string, unknown>;
  const rotation = num(t, 'rotation') ?? 0, scaleX = num(t, 'scaleX') ?? 1;
  if (Math.abs(rotation % 360) > 0.01 || scaleX <= 0) return null;
  const sourceWidth = num(t, 'sourceWidth'), cropLeft = num(t, 'cropLeft') ?? 0, cropRight = num(t, 'cropRight') ?? 0, posX = num(t, 'positionX');
  if (!sourceWidth || sourceWidth <= 0 || posX === undefined || cropLeft < 0 || cropRight < 0) return null;
  const inner = sourceWidth - cropLeft - cropRight;
  if (inner <= 0) return null;
  // No bounds: the item is its own scaled size. Stretch: it fills its bounds box exactly. Every other bounds type
  // fits the item inside the box with bars, which this does not model.
  const bounds = t.boundsType ?? 'OBS_BOUNDS_NONE';
  const width = bounds === 'OBS_BOUNDS_NONE' ? num(t, 'width') : bounds === 'OBS_BOUNDS_STRETCH' ? num(t, 'boundsWidth') : undefined;
  if (!width || width <= 0) return null;
  const align = num(t, 'alignment') ?? (ALIGN_LEFT | 4);
  const left = align & ALIGN_LEFT ? posX : align & ALIGN_RIGHT ? posX - width : posX - width / 2;
  const a = Math.max(0, left), b = Math.min(canvasWidth, left + width);
  if (b <= a) return null;
  const frac = (x: number) => Math.round(((cropLeft + ((x - left) / width) * inner) / sourceWidth) * 1000) / 1000;
  return readShownPart([frac(a), frac(b)]) ?? null;
}

/** One read of OBS. Never throws: anything that fails is "all of it". */
async function readOverlayPart(opts: { url: string; password: string | null; overlayUrl: string; timeoutMs?: number }): Promise<ShownPart> {
  let reader: ObsReader;
  try { reader = await ObsReader.connect(opts); } catch { return null; }
  try {
    const scene = (await reader.request<{ currentProgramSceneName?: unknown }>('GetSceneList')).currentProgramSceneName;
    if (typeof scene !== 'string' || !scene) return null;
    const canvas = (await reader.request<{ baseWidth?: unknown }>('GetVideoSettings')).baseWidth;
    if (typeof canvas !== 'number') return null;
    const items = (await reader.request<{ sceneItems?: unknown }>('GetSceneItemList', { sceneName: scene })).sceneItems;
    for (const raw of Array.isArray(items) ? items : []) {
      const item = raw as { sourceName?: unknown; inputKind?: unknown; sceneItemEnabled?: unknown; sceneItemTransform?: unknown } | null;
      if (!item || item.sceneItemEnabled === false || item.inputKind !== 'browser_source' || typeof item.sourceName !== 'string') continue;
      const settings = await reader.request<{ inputSettings?: { url?: unknown } }>('GetInputSettings', { inputName: item.sourceName });
      if (isOurOverlay(settings?.inputSettings?.url, opts.overlayUrl)) return shownPart(canvas, item.sceneItemTransform);
    }
    return null;
  } catch {
    return null;
  } finally {
    reader.close();
  }
}

/**
 * The walls kept current: `refresh()` at every scene change reads OBS once and hands the part on (the companion's
 * body sends it to the stage only when it changed). Reads never overlap: a change during a read is read once more
 * after it. `clear()` when OBS is gone.
 */
export class OverlayWalls {
  private reading: Promise<void> | null = null;
  private again = false;
  constructor(private readonly deps: { connection: () => { url: string; password: string | null }; overlayUrl: string; shown: (part: ShownPart) => void; read?: typeof readOverlayPart }) {}

  refresh(): Promise<void> {
    if (this.reading) { this.again = true; return this.reading; }
    this.reading = (async () => {
      do {
        this.again = false;
        this.deps.shown(await (this.deps.read ?? readOverlayPart)({ ...this.deps.connection(), overlayUrl: this.deps.overlayUrl }));
      } while (this.again);
    })().finally(() => { this.reading = null; });
    return this.reading;
  }
  clear(): void { this.deps.shown(null); }

  private last: string | null = null;
  /** One scene snapshot (the `obs.scene` publish): a new program scene is read once; OBS gone clears the walls. */
  scene(s: { state: 'connected' | 'unknown'; scene: string | null }): void {
    if (s.state !== 'connected' || !s.scene) { if (this.last !== null) { this.last = null; this.clear(); } return; }
    if (s.scene !== this.last) { this.last = s.scene; void this.refresh(); }
  }
}
