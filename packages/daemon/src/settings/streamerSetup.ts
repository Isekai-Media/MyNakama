import { type FacecamRectPx, MIN_FACECAM_PX, OBS_ENVIRONMENT_WORLD, OVERLAY_SIZES, type OverlaySize, STREAMER_SETUP_STEPS, type StreamerSetupPatch, type StreamerSetupRecord, type StreamerSetupStep, STUDIO_WORLDS, TRIMMED_FLOOR_WORLDS } from '@nakama/contracts/settings';
import { normalizeSourceMarks, withSourceMark } from './sourceMarks.js';
export { MIN_FACECAM_PX, OVERLAY_SIZES, STREAMER_SETUP_STEPS, type StreamerSetupPatch, type StreamerSetupRecord } from '@nakama/contracts/settings';

/** A world id becomes a link parameter and an asset folder: a plain folder name only. */
const WORLD_ID = /^[a-z0-9][a-z0-9_-]*$/i;

const isStep = (v: unknown): v is StreamerSetupStep => (STREAMER_SETUP_STEPS as readonly unknown[]).includes(v);
const isSize = (v: unknown): v is OverlaySize => (OVERLAY_SIZES as readonly unknown[]).includes(v);
const isWorld = (v: unknown): v is string => typeof v === 'string' && WORLD_ID.test(v);

export const FRESH_STREAMER_SETUP: Readonly<StreamerSetupRecord> = Object.freeze({ due: true, done: [], overlayWorld: null, overlaySize: null, shadowOff: Object.freeze([]) as unknown as string[], facecamRect: null, sourceMarks: Object.freeze({}) as Record<string, never> });

/** The record a newly due setup is written with (the first run's finish, or streamer chosen later):
 *  a fresh copy each call, so nothing the store keeps shares the frozen template's lists. */
export function freshStreamerSetup(): StreamerSetupRecord {
  return { ...FRESH_STREAMER_SETUP, done: [], shadowOff: [], facecamRect: null, sourceMarks: {} };
}

const RECT_KEYS = ['x', 'y', 'w', 'h'] as const;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A stored frame: whole pixels, not negative, each side at least the minimum; anything else reads as the default. */
function storedRect(v: unknown): FacecamRectPx | null {
  if (!isObj(v) || !RECT_KEYS.every((k) => Number.isInteger(v[k]) && (v[k] as number) >= 0)) return null;
  const r = { x: v.x as number, y: v.y as number, w: v.w as number, h: v.h as number };
  return r.w >= MIN_FACECAM_PX && r.h >= MIN_FACECAM_PX ? r : null;
}

/** A sent frame, rounded to whole pixels, checked against the canvas it was drawn on. */
function sentRect(rect: unknown, canvas: unknown): FacecamRectPx {
  if (!isObj(canvas) || !(Number.isFinite(canvas.w) && (canvas.w as number) > 0 && Number.isFinite(canvas.h) && (canvas.h as number) > 0)) {
    throw invalid('facecamRect needs canvasPx, the canvas it was drawn on ({ w, h } in pixels)');
  }
  if (!isObj(rect) || !RECT_KEYS.every((k) => Number.isFinite(rect[k]))) throw invalid('facecamRect must be { x, y, w, h } in canvas pixels, or null');
  const r = { x: Math.round(rect.x as number), y: Math.round(rect.y as number), w: Math.round(rect.w as number), h: Math.round(rect.h as number) };
  if (r.w < MIN_FACECAM_PX || r.h < MIN_FACECAM_PX) throw invalid(`facecamRect must be at least ${MIN_FACECAM_PX} pixels wide and high`);
  const c = { w: canvas.w as number, h: canvas.h as number };
  if (r.x < 0 || r.y < 0 || r.x + r.w > c.w || r.y + r.h > c.h) throw invalid(`facecamRect must lie inside the canvas (${c.w} x ${c.h})`);
  return r;
}

/** World names, each once, sorted; anything that is not a world name is dropped. */
function worldList(raw: readonly unknown[]): string[] {
  return [...new Set(raw.filter(isWorld))].sort();
}

/** A saved floor world the studio no longer offers is the OBS environment (the floors trimmed to stone, 2026-11-16). */
const isTrimmedFloor = (world: string): boolean => (TRIMMED_FLOOR_WORLDS as readonly string[]).includes(world);
function studioWorld(world: string): string {
  return isTrimmedFloor(world) ? OBS_ENVIRONMENT_WORLD : world;
}

/** On-disk value → record; absent = never offered (null). */
export function normalizeStreamerSetup(raw: unknown): StreamerSetupRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const done = Array.isArray(r.done) ? STREAMER_SETUP_STEPS.filter((s) => (r.done as unknown[]).includes(s)) : [];
  return {
    due: r.due === true,
    done,
    overlayWorld: isWorld(r.overlayWorld) ? studioWorld(r.overlayWorld) : null,
    overlaySize: isSize(r.overlaySize) ? r.overlaySize : null,
    shadowOff: Array.isArray(r.shadowOff) ? worldList(r.shadowOff) : [],
    facecamRect: storedRect(r.facecamRect),
    sourceMarks: normalizeSourceMarks(r.sourceMarks),
  };
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { statusCode: 400 });
}

export function patchStreamerSetup(current: StreamerSetupRecord | null, patch: StreamerSetupPatch): StreamerSetupRecord {
  const next: StreamerSetupRecord = { ...(current ?? { ...FRESH_STREAMER_SETUP, due: false }), done: [...(current?.done ?? [])], shadowOff: [...(current?.shadowOff ?? [])] };
  if (patch.due !== undefined) {
    if (patch.due !== false) throw invalid('due can only be set to false (the first run makes it due)');
    next.due = false;
  }
  if (patch.finished !== undefined) {
    if (!isStep(patch.finished)) throw invalid(`finished must be one of ${STREAMER_SETUP_STEPS.join(', ')}`);
    if (!next.done.includes(patch.finished)) next.done = STREAMER_SETUP_STEPS.filter((s) => s === patch.finished || next.done.includes(s));
  }
  if (patch.overlayWorld !== undefined) {
    if (patch.overlayWorld !== null && !isWorld(patch.overlayWorld)) throw invalid('overlayWorld must be a world folder name or null');
    if (patch.overlayWorld !== null && isTrimmedFloor(patch.overlayWorld)) {
      throw invalid(`overlayWorld ${patch.overlayWorld} is a trimmed floor; the studio offers ${STUDIO_WORLDS.join(' and ')}`);
    }
    next.overlayWorld = patch.overlayWorld;
  }
  if (patch.overlaySize !== undefined) {
    if (patch.overlaySize !== null && !isSize(patch.overlaySize)) throw invalid(`overlaySize must be one of ${OVERLAY_SIZES.join(', ')} or null`);
    next.overlaySize = patch.overlaySize;
  }
  if (patch.shadowOff !== undefined) {
    if (!Array.isArray(patch.shadowOff) || !patch.shadowOff.every(isWorld)) throw invalid('shadowOff must be a list of world folder names');
    next.shadowOff = worldList(patch.shadowOff);
  }
  if (patch.facecamRect !== undefined) next.facecamRect = patch.facecamRect === null ? null : sentRect(patch.facecamRect, patch.canvasPx);
  if (patch.sourceMark !== undefined) next.sourceMarks = withSourceMark(current?.sourceMarks, patch.sourceMark);
  return next;
}

/** The steps still to do (all three for a streamer who never had the setup). */
export function remainingSetupSteps(record: StreamerSetupRecord | null): StreamerSetupStep[] {
  return STREAMER_SETUP_STEPS.filter((s) => !record?.done.includes(s));
}
