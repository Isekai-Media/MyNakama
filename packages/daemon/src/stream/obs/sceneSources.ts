/**
 * A scene's sources and where each one sits: what OBS draws,
 * read from `GetVideoSettings` (the canvas) and `GetSceneItemList` (the items and their transforms), both on the
 * reader's read-only list. Nothing here changes OBS.
 *
 * A source's rectangle is in OBS canvas pixels after the item's own transform, built the way OBS builds the item's
 * box: the cropped source size, scaled (or fitted into its bounds box by the bounds type and bounds alignment),
 * anchored at its alignment, rotated about that anchor, and placed at its position. A rotated item is its outer
 * axis-aligned rectangle. A group or a nested scene is one source, its own outer rectangle (no recursion).
 */
import { MAX_SCENE_SOURCES, type ObsSceneSource, type ObsSceneSources } from '@nakama/contracts/obs';
import { isSceneName } from '../../settings/obsScenes.js';
import type { OverlayId } from '@nakama/contracts/overlays';
import { ObsError, overlayOfSource, type ObsReader } from './obsReader.js';

type Rect = ObsSceneSource['rect'];
const num = (o: Record<string, unknown>, k: string, fallback?: number): number | undefined => {
  const v = o[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : v === undefined ? fallback : undefined;
};
/** OBS alignment bits (also the bounds alignment): neither of a pair is the centre. */
const LEFT = 1, RIGHT = 2, TOP = 4, BOTTOM = 8;
const place = (align: number, size: number, low: number, high: number) => (align & low ? 0 : align & high ? size : size / 2);
const round = (n: number) => Math.round(n * 100) / 100 + 0;

/**
 * The content's drawn size inside a bounds box of `bw` × `bh`, as libobs `calculate_bounds_data` (obs-scene.c) fits
 * it: from `w` × `h`, the cropped source times the magnitude of the item's existing scale. Every fit but stretch
 * multiplies that scale by one factor, so a non-uniform scale keeps its aspect; max only keeps it whole while it fits
 * and scales inner once it does not; stretch is the box. Null for no bounds, or nothing to fit.
 */
function boundsFit(type: unknown, bw: number, bh: number, w: number, h: number): [number, number] | null {
  if (type === 'OBS_BOUNDS_NONE' || type === undefined) return null;
  if (type !== 'OBS_BOUNDS_SCALE_INNER' && type !== 'OBS_BOUNDS_SCALE_OUTER' && type !== 'OBS_BOUNDS_SCALE_TO_WIDTH'
    && type !== 'OBS_BOUNDS_SCALE_TO_HEIGHT' && type !== 'OBS_BOUNDS_MAX_ONLY') return [bw, bh]; // OBS_BOUNDS_STRETCH, and any newer type
  if (!(w > 0 && h > 0)) return null;
  const inner = Math.min(bw / w, bh / h);
  const mul = type === 'OBS_BOUNDS_SCALE_INNER' ? inner
    : type === 'OBS_BOUNDS_SCALE_OUTER' ? Math.max(bw / w, bh / h)
      : type === 'OBS_BOUNDS_SCALE_TO_WIDTH' ? bw / w
        : type === 'OBS_BOUNDS_SCALE_TO_HEIGHT' ? bh / h
          : w > bw || h > bh ? inner : 1; // OBS_BOUNDS_MAX_ONLY
  return [w * mul, h * mul];
}

/** One item's rectangle from its obs-websocket 5 `sceneItemTransform`; null when it has no area or is not a transform. */
export function itemRect(transform: unknown): Rect | null {
  if (!transform || typeof transform !== 'object') return null;
  const o = transform as Record<string, unknown>;
  const [px, py, rot, scaleX, scaleY, align, sw, sh, cl, cr, ct, cb] = (
    [['positionX'], ['positionY'], ['rotation', 0], ['scaleX', 1], ['scaleY', 1], ['alignment', LEFT | TOP],
      ['sourceWidth'], ['sourceHeight'], ['cropLeft', 0], ['cropRight', 0], ['cropTop', 0], ['cropBottom', 0]] as const
  ).map(([k, d]) => num(o, k, d));
  if ([px, py, rot, scaleX, scaleY, align, sw, sh, cl, cr, ct, cb].some(v => v === undefined)) return null;
  const cw = sw! - Math.max(0, cl!) - Math.max(0, cr!), ch = sh! - Math.max(0, ct!) - Math.max(0, cb!);
  if (!(cw > 0 && ch > 0)) return null;
  // The box OBS anchors and rotates: the scaled source (signed, so a flip mirrors about the anchor), or the bounds box.
  let box: [number, number], content: [number, number, number, number];
  const bw = num(o, 'boundsWidth') ?? 0, bh = num(o, 'boundsHeight') ?? 0;
  const fit = bw > 0 && bh > 0 ? boundsFit(o.boundsType, bw, bh, cw * Math.abs(scaleX!), ch * Math.abs(scaleY!)) : null;
  if (fit) {
    box = [bw, bh];
    // A flip mirrors the content inside its box (OBS keeps a flipped item in place), so the box rect is unsigned.
    const [w, h] = fit, ba = num(o, 'boundsAlignment', 0) ?? 0;
    let x0 = place(ba, bw - w, LEFT, RIGHT), y0 = place(ba, bh - h, TOP, BOTTOM);
    let x1 = x0 + w, y1 = y0 + h;
    if (o.cropToBounds === true) { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(bw, x1); y1 = Math.min(bh, y1); }
    content = [x0, y0, x1, y1];
  } else {
    if (o.boundsType !== undefined && o.boundsType !== 'OBS_BOUNDS_NONE') return null; // a bounds type with no box
    box = [cw * scaleX!, ch * scaleY!];
    content = [0, 0, box[0], box[1]];
  }
  if (box[0] === 0 || box[1] === 0) return null;
  const ax = place(align!, box[0], LEFT, RIGHT), ay = place(align!, box[1], TOP, BOTTOM);
  const rad = (rot! * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const xs: number[] = [], ys: number[] = [];
  for (const x of [content[0], content[2]]) for (const y of [content[1], content[3]]) {
    const lx = x - ax, ly = y - ay;
    xs.push(px! + lx * cos - ly * sin); ys.push(py! + lx * sin + ly * cos);
  }
  const x = Math.min(...xs), y = Math.min(...ys);
  const w = round(Math.max(...xs) - x), h = round(Math.max(...ys) - y);
  return w > 0 && h > 0 ? { x: round(x), y: round(y), w, h } : null;
}

const BROWSER_SOURCE = 'browser_source';
/** The most addresses kept at once; past it the book starts over (each scene's own list is at most MAX_SCENE_SOURCES). */
const MAX_KEPT_ADDRESSES = 2 * MAX_SCENE_SOURCES;

/**
 * Which of Nakama's overlays each browser source shows, from its address, read once per
 * input through `GetInputSettings` (already on the reader's list) and kept by input name until OBS says it changed
 * (`forget`: the input's settings edited, the input renamed or removed) or the connection starts over (`clear`).
 * Only the overlay id leaves this book; the address is outside text and is never shown, published or logged.
 */
export class OverlayAddressBook {
  /** Input name → its address (null: OBS answered with no address). */
  private readonly urls = new Map<string, string | null>();
  /** Bumped at every forget or clear: a read that started before one does not keep what it read. */
  private epoch = 0;
  constructor(private readonly daemonBase: string) {}

  forget(inputName: string): void { this.urls.delete(inputName); ++this.epoch; }
  clear(): void { this.urls.clear(); ++this.epoch; }
  /**
   * Reads the address of every named input not yet kept. A refused read (the input gone) is kept as nothing and read
   * again next time; a lost connection rejects with its `ObsError`. Returns this read's own answers, fresh even when a
   * forget landed mid-read (they are then used for this list and not kept).
   */
  async read(reader: Pick<ObsReader, 'request'>, inputNames: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
    const atRead = this.epoch;
    const wanted = [...new Set(inputNames)].filter(name => !this.urls.has(name));
    const read = new Map<string, string | null>();
    await Promise.all(wanted.map(async (inputName) => {
      try {
        const answer = await reader.request<{ inputSettings?: { url?: unknown } }>('GetInputSettings', { inputName });
        const url = answer?.inputSettings?.url;
        read.set(inputName, typeof url === 'string' ? url : null);
      } catch (error) {
        if (error instanceof ObsError) throw error;
      }
    }));
    if (atRead === this.epoch) {
      if (this.urls.size + read.size > MAX_KEPT_ADDRESSES) this.urls.clear();
      for (const [name, url] of read) this.urls.set(name, url);
    }
    const seen = new Map<string, string | null>();
    for (const name of inputNames) {
      if (read.has(name)) seen.set(name, read.get(name)!);
      else if (this.urls.has(name)) seen.set(name, this.urls.get(name)!);
    }
    return seen;
  }
  /** The overlay an address shows on this daemon. */
  overlayOfUrl(url: string | null | undefined): OverlayId | undefined { return overlayOfSource(url, this.daemonBase); }
}

/** A browser source's input name in a raw scene item, else null (a group, a nested scene, any other kind). */
function browserInputName(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  return item.inputKind === BROWSER_SOURCE && isSceneName(item.sourceName) ? item.sourceName : null;
}

/**
 * The scene's list from the two raw answers, bottom first as OBS orders it; null when either is not an answer.
 * `overlayOf` names the Nakama overlay a browser source shows, by its input name; absent, no source is named.
 */
export function sceneSourcesFrom(
  scene: string, video: unknown, items: unknown, overlayOf?: (inputName: string) => OverlayId | undefined,
): ObsSceneSources | null {
  const v = (video && typeof video === 'object' ? video : {}) as Record<string, unknown>;
  const w = num(v, 'baseWidth'), h = num(v, 'baseHeight');
  if (!(w && w > 0 && h && h > 0) || !Array.isArray(items)) return null;
  const sources: ObsSceneSource[] = [];
  for (const raw of items) {
    if (sources.length >= MAX_SCENE_SOURCES) break;
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (!Number.isSafeInteger(item.sceneItemId) || !isSceneName(item.sourceName)) continue;
    const rect = itemRect(item.sceneItemTransform);
    if (!rect) continue;
    const input = overlayOf ? browserInputName(item) : null;
    const overlay = input ? overlayOf!(input) : undefined;
    sources.push({ id: item.sceneItemId as number, name: item.sourceName, rect, visible: item.sceneItemEnabled === true, ...(overlay ? { overlay } : {}) });
  }
  return { scene, canvas: { w, h }, sources };
}

/**
 * One read of a scene's list on an open reader. Rejects with the reader's error (an `ObsError` when OBS is gone, a
 * plain one when OBS refused, e.g. no such scene). With a `book`, each browser source's address is read (once per
 * input) and the sources showing a Nakama overlay are named.
 */
export async function readSceneSources(reader: Pick<ObsReader, 'request'>, scene: string, book?: OverlayAddressBook): Promise<ObsSceneSources> {
  const [video, list] = await Promise.all([
    reader.request<unknown>('GetVideoSettings'),
    reader.request<{ sceneItems?: unknown }>('GetSceneItemList', { sceneName: scene }),
  ]);
  const items = list?.sceneItems;
  let overlayOf: ((inputName: string) => OverlayId | undefined) | undefined;
  if (book && Array.isArray(items)) {
    const names = items.slice(0, MAX_SCENE_SOURCES).map(browserInputName).filter((n): n is string => n !== null);
    const seen = await book.read(reader, names);
    overlayOf = name => book.overlayOfUrl(seen.get(name));
  }
  const sources = sceneSourcesFrom(scene, video, items, overlayOf);
  if (!sources) throw new Error('OBS answered without a canvas or a list');
  return sources;
}
