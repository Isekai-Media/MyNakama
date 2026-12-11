/**
 * THE PLACES OF THE PICTURE: the full set of named places, plus one custom place the agent fills by its own
 * inference. FROZEN: the engine
 * builds the body side on it and reads it, it never changes it; a change is a new version, asked for first.
 *
 * Three things, all in the picture's own terms, never in metres, so a name means the same at any canvas or body size:
 *
 * - THE NAMED PLACES: the five floor places as they were, four air places (high in the air box at the left wall, the
 *   middle and the right wall, and the middle of the picture), and three face-cam places worked out from the face
 *   cam's live box. The body lists in its registry the ones it can reach now; the book's rows name them.
 * - THE FREE PLACE (`SPOT_PLACE`): a spot given as how far across and how far up the picture, as fractions or as the
 *   thirds-and-halves words. The body clamps it into the air box or onto the floor, bends it around every
 *   no-movement zone, and its answer names where it really went (`spotReason`). It is refused only when the picture
 *   cannot hold it (`SPOT_NO_ROOM`).
 * - THE NO-MOVEMENT ZONES (`NO_MOVE_ZONES`): what the body never moves through or stops in. Today the face cam only,
 *   in every scene. A zone either follows a live box (the face cam) or carries its own shape, so a box or a circle
 *   the streamer draws in the Studio later joins the list as one more entry. There is no flight cap per scene: for now the
 *   companion roams freely and keeps clear of the face cam only.
 *
 * ONE SPELLING FOR THE MIDDLE: across, the middle third is `centre` (the floor place's own name); `middle` is the
 * middle of the picture as a place and the middle height of a spot. `center` is read as `centre` and never written.
 *
 * Pure: no I/O, no stage, no three.js.
 */

/** The floor places, left to right: unchanged (the stage's `X_PLACES`). */
export const FLOOR_PLACES = ['left_edge', 'left', 'centre', 'right', 'right_edge'] as const;
/** The air places: high in the air box at the left wall, the middle and the right wall; and the middle of the picture. */
export const AIR_PLACES = ['top_left', 'top', 'top_right', 'middle'] as const;
/** The face-cam places, from its live box: sitting on its top, hovering just over it, standing on the floor beside it on its open side. */
export const FACECAM_PLACES = ['facecam_top', 'above_facecam', 'beside_facecam'] as const;
/** Every named place, in that order. */
export const NAMED_PLACES = [...FLOOR_PLACES, ...AIR_PLACES, ...FACECAM_PLACES] as const;
export type NamedPlace = (typeof NAMED_PLACES)[number];

/** How a named place holds the body: on the floor, in the air, or sitting on a thing. */
type PlaceSits = 'floor' | 'air' | 'on';
/** Each named place: how it holds the body and what it is, in the book's own words. The registry's `is` may say more. */
export const PLACE_IS: Readonly<Record<NamedPlace, { sits: PlaceSits; is: string }>> = Object.freeze({
  left_edge: { sits: 'floor', is: 'the floor right against the left wall of the picture' },
  left: { sits: 'floor', is: 'the middle of the left third of the floor' },
  centre: { sits: 'floor', is: 'the middle of the floor' },
  right: { sits: 'floor', is: 'the middle of the right third of the floor' },
  right_edge: { sits: 'floor', is: 'the floor right against the right wall of the picture' },
  top_left: { sits: 'air', is: 'high in the picture, at the left wall' },
  top: { sits: 'air', is: 'high in the picture, in the middle' },
  top_right: { sits: 'air', is: 'high in the picture, at the right wall' },
  middle: { sits: 'air', is: 'the middle of the picture, in the air' },
  facecam_top: { sits: 'on', is: "sitting on top of the streamer's face cam" },
  above_facecam: { sits: 'air', is: "hovering just over the streamer's face cam" },
  beside_facecam: { sits: 'floor', is: "on the floor next to the streamer's face cam, on its open side" },
});

/**
 * A LITTLE TO THE SIDE (slice A2; asked for "a little right", the companion once ran all
 * the way to the right third): a few steps left or right of where it stands, never a run to a place. Not a place of
 * the picture (where it ends is where it started, a step over), so not in NAMED_PLACES: two moves of their own, on the
 * registry's place field. A step is STEP_SHARE of the floor's width; at a wall or a solid it stops short of it.
 */
export const STEP_MOVES = ['step_left', 'step_right'] as const;
export type StepMove = (typeof STEP_MOVES)[number];
/** How far one "a little" goes: this share of the floor's width (a few of its own steps on the 2560 canvas). */
export const STEP_SHARE = 0.1;
/** What each step move is, in the book's own words. */
export const STEP_IS: Readonly<Record<StepMove, string>> = Object.freeze({
  step_left: 'a few steps to the left of where it stands, a little, never all the way to the wall',
  step_right: 'a few steps to the right of where it stands, a little, never all the way to the wall',
});

/** The name of the free place in the body's registry: listed when the body can go to a spot of the picture. */
export const SPOT_PLACE = 'spot';

/**
 * A spot of the picture: `across` from its left border (0) to its right border (1), `up` from its bottom border (0)
 * to its top border (1). Fractions of the whole picture, whatever its size.
 */
export interface PictureSpot { across: number; up: number }

/** The thirds across, each read as the middle of its third. */
export const SPOT_ACROSS: Readonly<Record<string, number>> = Object.freeze({ left: 1 / 6, centre: 1 / 2, right: 5 / 6 });
/** The halves up, each read as the middle of its half, and the middle height. */
export const SPOT_UP: Readonly<Record<string, number>> = Object.freeze({ top: 3 / 4, middle: 1 / 2, bottom: 1 / 4 });
/** Read, never written: the one other spelling of the middle third. */
const SPELLINGS: Readonly<Record<string, string>> = { center: 'centre' };

const fraction = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** A spot off the wire: undefined when it is not one (missing, out of 0 to 1, not numbers). Extra keys are dropped. */
export function readPictureSpot(v: unknown): PictureSpot | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { across, up } = v as Record<string, unknown>;
  return fraction(across) && fraction(up) ? { across, up } : undefined;
}

/**
 * A spot as the Brain writes it: two values, across then up, each a fraction (`0.8`) or a word of its axis
 * (`left|centre|right`, `top|middle|bottom`). Two words that each name only one axis may come in either order
 * ("top right"). Anything else is refused with the reason, word for word what the Brain is told.
 */
export function readSpotWords(text: string): { ok: true; spot: PictureSpot } | { ok: false; why: string } {
  const words = text.trim().toLowerCase().split(/[\s,]+/).filter(Boolean).map((w) => SPELLINGS[w] ?? w);
  const no = { ok: false as const, why: 'it takes two values, across then up: each a number from 0 to 1, or left|centre|right then top|middle|bottom' };
  if (words.length !== 2) return no;
  let [a, u] = words as [string, string];
  // "top right": an up-only word first and an across-only word second are read in that order.
  if (a in SPOT_UP && !(a in SPOT_ACROSS) && u in SPOT_ACROSS && !(u in SPOT_UP)) [a, u] = [u, a];
  const value = (w: string, table: Readonly<Record<string, number>>): number | undefined => {
    if (w in table) return table[w];
    if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)$/.test(w)) return undefined;
    return Number(w);
  };
  const across = value(a, SPOT_ACROSS), up = value(u, SPOT_UP);
  return across === undefined || up === undefined ? no : { ok: true, spot: { across, up } };
}

/** How the body changed a spot it was asked for: not at all, clamped into the air box or onto the floor, or bent around a zone. */
const SPOT_BENDS = ['none', 'clamped', 'around_zone'] as const;
export type SpotBend = (typeof SPOT_BENDS)[number];
/** The refusal reason when the picture cannot hold the spot at all (no air box and no floor that reaches it). */
export const SPOT_NO_ROOM = 'the picture cannot hold that spot';

/**
 * The answer's reason for a spot the body went to, in fixed words: where it really went (the stage's region words,
 * "in view, top right") and, when it changed the spot, how, in brackets (a fence keeps them). The Brain reads it as
 * display text and says where it went.
 */
export function spotReason(bend: SpotBend, where: string): string {
  const how = bend === 'clamped' ? 'moved in to where it can be' : bend === 'around_zone' ? 'moved out of a no-movement zone' : '';
  return `went to ${where}${how ? ` (${how})` : ''}`;
}

/**
 * A no-movement zone's own shape, in fractions of the picture like a spot: a box (`x`, `y` its bottom-left corner,
 * `w`, `h` its size) or a circle (its centre and radius, the radius a fraction of the picture's width).
 */
export type ZoneShape =
  | { shape: 'box'; x: number; y: number; w: number; h: number }
  | { shape: 'circle'; across: number; up: number; r: number };

/**
 * One no-movement zone. `follows`: its box is a live box the stage already knows (the face cam's, from the streamer's
 * rectangle or the world's default), so it moves when that box moves. `drawn`: it carries its own shape (the Studio's
 * boxes and circles, after V1).
 */
export type NoMoveZone =
  | { id: string; from: 'follows'; box: 'facecam' }
  | { id: string; from: 'drawn'; area: ZoneShape };

/** The face cam's zone: the first and today the only member of the list. */
export const FACECAM_ZONE: NoMoveZone = Object.freeze({ id: 'facecam', from: 'follows', box: 'facecam' });
/** The zones the body never moves through or stops in, in every scene. A drawn zone is appended, never a rework. */
export const NO_MOVE_ZONES: readonly NoMoveZone[] = Object.freeze([FACECAM_ZONE]);

/** A drawn zone's shape off the wire: undefined when it is not one (unknown shape, out of the picture, no size). */
export function readZoneShape(v: unknown): ZoneShape | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  if (o.shape === 'box') {
    const { x, y, w, h } = o;
    if (!fraction(x) || !fraction(y) || !fraction(w) || !fraction(h) || !(w > 0) || !(h > 0) || x + w > 1 || y + h > 1) return undefined;
    return { shape: 'box', x, y, w, h };
  }
  if (o.shape === 'circle') {
    const { across, up, r } = o;
    return fraction(across) && fraction(up) && fraction(r) && r > 0 ? { shape: 'circle', across, up, r } : undefined;
  }
  return undefined;
}
