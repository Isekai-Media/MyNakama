/**
 * What the daemon reads from OBS: the overlay's browser source, the current scene, whether OBS is streaming or
 * recording, and the streamer's mapping from scenes to a behaviour and to an energy. Nothing here changes OBS.
 */
import { MOVE_NAME } from './body.js';
import { OBS_ENVIRONMENT_WORLD } from './settings.js';
import type { OverlayId } from './overlays.js';

/** The OBS status surface: `GET /api/obs/scene`, and the `obs.scene` event on every change. */
export interface ObsSceneSnapshot {
  revision: number;
  state: 'connected' | 'unknown';
  problem?: ObsProblem;
  scene: string | null;
  scenes: string[];
  behaviour: SceneBehaviourId;
  mapping: ObsSceneMapping;
  /** OBS is streaming. False while not connected. */
  live: boolean;
  /** OBS is recording. False while not connected. */
  recording: boolean;
  /** The energy each scene sets; a scene that is absent sets none. */
  energies: ObsSceneEnergies;
  /** The live scene's sources; absent while not connected or not yet read. */
  sources?: ObsSceneSources;
}
export interface ObsSceneEvent { type: 'obs.scene'; snapshot: ObsSceneSnapshot; }

export type ObsProblem = 'unreachable' | 'password-needed' | 'password-wrong' | 'not-obs';

/**
 * One source of a scene as OBS lists it, bottom first (OBS's own order). `rect` is in OBS canvas pixels after the
 * item's own transform; a group or a nested scene is one source, its outer rectangle. The name is outside text:
 * shown and stored, never a path, a command or a prompt line without the existing respelling.
 *
 * `overlay` names the Nakama overlay a browser source shows, recognised by its address (`OVERLAYS`); absent for every
 * other source, the desk included. The address itself is never carried.
 */
export interface ObsSceneSource { id: number; name: string; rect: { x: number; y: number; w: number; h: number }; visible: boolean; overlay?: OverlayId }
export interface ObsSceneSources { scene: string; canvas: { w: number; h: number }; sources: ObsSceneSource[] }
/** `GET /api/obs/scene-sources?scene=<name>` when it cannot answer: OBS's own problem, or a scene OBS does not list. */
export interface ObsSceneSourcesRefusal { problem: ObsProblem | 'unknown-scene' }
/** The most sources one scene's list carries. */
export const MAX_SCENE_SOURCES = 500;
export interface ObsOverlaySource { name: string; url: string; answers: boolean | null }
export type ObsCheck = ({ state: 'found'; sources: string[] } | { state: 'missing' } | { state: ObsProblem }) & {
  /** Absent when OBS cannot answer; empty when it answered with no local overlay sources. */
  overlaySources?: ObsOverlaySource[];
};

/** Scene names remain text; presets only adjust existing cadence and gaze. No clips or speech. */
export const OBS_SCENE_BEHAVIOURS = [
  { id: 'default', label: 'Use my current preferences' },
  { id: 'idle-away', label: 'Away — resting cycle' },
  { id: 'watching-game', label: 'Watching — calm, on the ground' },
  { id: 'conversational', label: 'Conversational — calm, camera gaze' },
] as const;
export type SceneBehaviourId = typeof OBS_SCENE_BEHAVIOURS[number]['id'];
export type ObsSceneMapping = Record<string, SceneBehaviourId>;
const MAX_SCENE_NAME = 512;
export const MAX_SCENES = 1000;
export function isSceneBehaviour(value: unknown): value is SceneBehaviourId {
  return OBS_SCENE_BEHAVIOURS.some(b => b.id === value);
}
export function isSceneName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_SCENE_NAME;
}
export function parseObsScenes(raw: unknown): ObsSceneMapping {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badMapping();
  const entries = Object.entries(raw);
  if (entries.length > MAX_SCENES || entries.some(([name, value]) => !isSceneName(name) || !isSceneBehaviour(value))) throw badMapping();
  return Object.fromEntries(entries) as ObsSceneMapping;
}
function badMapping(): Error { return Object.assign(new Error('Choose a listed behaviour for each OBS scene.'), { statusCode: 400 }); }

/**
 * The energy column: a scene name to the name of an energy. The name has the body contract's shape and nothing
 * more is known of it here: the body's live registry decides, when it is sent, whether that energy exists.
 */
export type ObsSceneEnergies = Record<string, string>;
export function parseObsSceneEnergies(raw: unknown): ObsSceneEnergies {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badEnergies();
  const entries = Object.entries(raw);
  if (entries.length > MAX_SCENES || entries.some(([name, value]) => !isSceneName(name) || typeof value !== 'string' || !MOVE_NAME.test(value))) throw badEnergies();
  return Object.fromEntries(entries) as ObsSceneEnergies;
}
function badEnergies(): Error { return Object.assign(new Error('Choose a listed energy for each OBS scene.'), { statusCode: 400 }); }

/**
 * What a brain's turn is told about its stage: the world picked in the Companion Studio, by its short name, and what
 * OBS shows while it is connected (the scene's name as plain bounded words, whether OBS is streaming, and the scene's
 * behaviour when the streamer mapped one). All of it is already on a viewer's screen; whether OBS is recording is
 * not, so the fact has no field for it. Facts, never instructions.
 *
 * `overlays` names where each of Nakama's own overlays shows on the live scene: by the
 * registry's fixed `place` name and the stage's region words, never by the source's name or address. A hidden copy,
 * or an overlay not on the current scene, is not named; absent when none shows.
 */
export type ObsSceneFact = { world?: string } & (
  | { scene: string; live: boolean; behaviour?: Exclude<SceneBehaviourId, 'default'>; overlays?: readonly ObsOverlayPlace[] }
  | { scene?: undefined; live?: undefined; behaviour?: undefined; overlays?: undefined }
);

/** One of Nakama's overlays as the scene fact names it: its registry `place` and the region words of where it shows. */
export interface ObsOverlayPlace { place: string; where: string }

/**
 * Where a box shows on the canvas, in the stage's own region words (the companion's screen region, `screenRegion`):
 * up by halves (top, bottom), across by thirds (left, centre, right: the one spelling of `places`), judged on the
 * box's middle. `bottom left`, `top centre`. So the brain reads an overlay's place and its own in the same words.
 * A box covering the canvas (90 % or more both ways, as the companion's source normally is) is `full screen`: its
 * middle says nothing about where anything inside it shows.
 */
export function overlayRegionWords(rect: ObsSceneSource['rect'], canvas: { w: number; h: number }): string {
  if (canvas.w > 0 && canvas.h > 0 && rect.w >= canvas.w * FULL_SCREEN_SHARE && rect.h >= canvas.h * FULL_SCREEN_SHARE) return 'full screen';
  const midX = canvas.w > 0 ? (rect.x + rect.w / 2) / canvas.w : 0.5;
  const midY = canvas.h > 0 ? (rect.y + rect.h / 2) / canvas.h : 0.5;
  const across = REGION_ACROSS[Math.min(2, Math.max(0, Math.floor(midX * 3)))]!;
  return `${midY < 0.5 ? 'top' : 'bottom'} ${across}`;
}
const REGION_ACROSS = ['left', 'centre', 'right'] as const;
const FULL_SCREEN_SHARE = 0.9;

/** The OBS world's name wherever a world is named (it was the Face Cam world): it adds nothing to what OBS shows. */
export const OBS_WORLD_LABEL = 'OBS';
const OBS_STAGE_PREFIX = /^obs_stage(?:[_-]|$)/i;

/**
 * The OBS world is offered only while OBS is connected; every other world always is. The Companion Studio's choices and the Brain's world follow this one rule.
 */
export function worldOffered(id: string, obsConnected: boolean): boolean {
  return id !== OBS_ENVIRONMENT_WORLD || obsConnected;
}

/** The world in force: the saved one while it is offered, else the first offered (none offered: the saved one). */
export function worldInForce(saved: string | null, offered: readonly string[]): string | null {
  if (offered.length === 0) return saved;
  return saved && offered.includes(saved) ? saved : offered[0]!;
}

/** A world's short name from its id, as the studio names it: OBS, or the words after `obs_stage_` (Stone). */
export function worldLabel(id: string): string {
  if (id === OBS_ENVIRONMENT_WORLD) return OBS_WORLD_LABEL;
  const style = id.replace(OBS_STAGE_PREFIX, '');
  return style.split(/[_-]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ') || id;
}
/** The tag of the fence a turn carries the scene fact in. */
export const OBS_SCENE_TAG = 'obs_scene';

/**
 * The OBS screenshots' one home: every look the companion
 * takes is kept at `<dataDir>/screenshots/obs/YYYY-MM-DD/<HHmmss>-<scene>.jpg`, and nowhere else. `keepDays` null keeps
 * everything (the default); a number keeps that many days, today counted, and removes older day folders whole.
 */
export interface ScreenshotPrefs { keepDays: number | null; noticeSeen: boolean; lookWidth: LookWidth }
/**
 * How wide the Look's picture is, in pixels: the Brain reads the image itself, so its
 * width is its token cost. 1280 reads a game's HUD or a sidebar list without the full 2K; the height follows OBS's
 * aspect.
 */
export const LOOK_WIDTHS = [768, 1024, 1280, 1600, 1920] as const;
type LookWidth = (typeof LOOK_WIDTHS)[number];
const DEFAULT_LOOK_WIDTH: LookWidth = 1280;
export const isLookWidth = (value: unknown): value is LookWidth => (LOOK_WIDTHS as readonly unknown[]).includes(value);
const DEFAULT_SCREENSHOT_PREFS: Readonly<ScreenshotPrefs> = Object.freeze({ keepDays: null, noticeSeen: false, lookWidth: DEFAULT_LOOK_WIDTH });
/** The days a "keep the last N days" may name. */
export const SCREENSHOT_KEEP_DAYS = { min: 1, max: 3650 } as const;
/** The one line Settings and the first-screenshot notice show. */
export const SCREENSHOT_NOTICE = 'Every screenshot Nakama takes is saved here. Delete any time.';
export function isKeepDays(value: unknown): value is number | null {
  return value === null || (Number.isInteger(value) && (value as number) >= SCREENSHOT_KEEP_DAYS.min && (value as number) <= SCREENSHOT_KEEP_DAYS.max);
}
/** Whatever is on disk becomes prefs; an unreadable field takes its default. */
export function normalizeScreenshotPrefs(raw: unknown): ScreenshotPrefs {
  const o = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    keepDays: isKeepDays(o.keepDays) ? o.keepDays : DEFAULT_SCREENSHOT_PREFS.keepDays, noticeSeen: o.noticeSeen === true,
    lookWidth: isLookWidth(o.lookWidth) ? o.lookWidth : DEFAULT_LOOK_WIDTH,
  };
}
/** `GET /api/screenshots`: the folder, what it holds, the keep setting, and whether the first-shot notice is due. */
export interface ScreenshotsStatus {
  path: string;
  count: number;
  bytes: number;
  days: number;
  keepDays: number | null;
  /** The Look's picture width (`LOOK_WIDTHS`). */
  lookWidth: LookWidth;
  /** True once a first screenshot was kept and the notice has not been shown yet. */
  noticeDue: boolean;
}
