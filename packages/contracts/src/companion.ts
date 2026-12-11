/**
 * A companion package, manifest v2: the companion package's `companion.json` and the skeleton family's `family.json`, typed
 * as the authoring pipeline writes them (its manifest is the spec). ONE file loads a companion: its model, its family, every
 * clip with its kind, the fades and blend pairs, the alert reactions by event name, the idle cycle, locomotion, scale,
 * look-at, face and sockets. Each clip is its own small GLB beside the manifest.
 *
 * Only the keys the port reads are typed; the engine's reader keeps these and drops every other key. Notes (`note`,
 * `*_note`) are the author's prose and are not carried; in EVERY name map (reactions, sockets, chains, fade, patches…) a
 * key named `note` or ending `_note` is skipped, so no event, socket, chain or patch may be named that way. Every
 * file path (clip, model, atlas) stays inside the companion's own folder: no `..`, no leading `/`, no `\`, no `:`.
 * Body axes: x = left, y = up, z = nose; lengths in metres; angles in degrees; times in seconds.
 */
import { TASK_SETS, type CompanionEnergy, type TaskName } from './avatar.js';

/**
 * What each energy is FOR on this body, in plain words the brain reads in its move registry (never a phrase to say):
 * one line each, 1 to 160 characters, no quotation mark or backtick; all four keys. A line names only what the body
 * declares to the stage (no flying words on a body that does not fly). The contract is frozen: a change is a new version.
 */
export type EnergyWords = Readonly<Record<CompanionEnergy, string>>;

/** The manifest number a v2 package declares (`manifest: 2`). A v1 card has no `manifest` field, or `manifest: 1`. */
export const COMPANION_MANIFEST_VERSION = 2;

/** What a clip is for: a loop it stays in, a stride, a road between two loops, a one-shot, an alert, a prop beat, a course move, one of the standing idle mix (`cycle.idles`). */
export type ClipKind = 'posture' | 'gait' | 'transition' | 'move' | 'event' | 'prop' | 'obstacle' | 'idle';
export const CLIP_KINDS: readonly ClipKind[] = ['posture', 'gait', 'transition', 'move', 'event', 'prop', 'obstacle', 'idle'];

/**
 * The four-legged base set's two labels, which every clip carries.
 * `set`: the row's home set; `flying` rows join only a body whose `locomotion.flight` is not false, and a
 * `special` is one companion's own move. The five Tasks names (`working`, `presenting`, `waiting`, `done`, `failed`)
 * use this same field: they are a layer over the energy, not an energy row, and the day's draw never picks them.
 * `role`: how the row plays. scripts/companion/import-companion.mjs holds the same two
 * lists (it cannot import this module); a test pins one to the other.
 */
export type ClipSet = 'idle' | 'calm' | 'lively' | 'hyper' | 'flying' | 'special' | TaskName;
export const CLIP_SETS: readonly ClipSet[] = ['idle', 'calm', 'lively', 'hyper', 'flying', 'special', ...TASK_SETS];
export type ClipRole = 'idle' | 'locomotion' | 'one-shot' | 'dance' | 'transition';
export const CLIP_ROLES: readonly ClipRole[] = ['idle', 'locomotion', 'one-shot', 'dance', 'transition'];

/** The moment in a prop clip where the prop changes hands (`prop`). */
export interface ClipPropBeat {
  /** The clip frame of the beat. */
  frame: number;
  /** What happens: 'grab', 'release', 'hit'. */
  do: string;
  /** The socket that holds or strikes (`sockets` key). */
  socket: string;
  /** Where the prop is at the beat, body axes. */
  at?: [number, number, number];
  /** Release or hit speed, metres a second. */
  speed?: number;
  /** Release or hit elevation, degrees. */
  elevation?: number;
  /** A hit's direction, body axes. */
  direction?: [number, number, number];
  /** A hit's reach, metres. */
  reach?: number;
}

export interface ManifestClip {
  name: string;
  frames: number;
  fps: number;
  loop: boolean;
  kind: ClipKind;
  /**
   * The base set's labels (absent on a clip its author has not labelled yet). `set` is read by the base set's energy
   * pools and the brain's Spellbook (flying rows). `role` is read by the Spellbook (`dance` rows are the dances it
   * can be asked for); the ui engine picks clips by `kind`, not by `role`.
   */
  set?: ClipSet;
  role?: ClipRole;
  /**
   * The energies its author files the clip under (`Calm`, `Lively`, `Hyper`, `Idle`, or `any`). Optional. The base set's
   * director reads it for one thing: which energy a `flying` row joins (ui `avatar/companion/v2/baseSet.ts`).
   */
  energy?: string[];
  /**
   * A kept clip that stands for a base-set row under its own name (the dragon's `spin` is the row `tail_chase`): asked
   * for by the row's name, the engine plays this clip (`clipNamed`). It names no clip of the package, and no two clips
   * share one.
   */
  baseRow?: string;
  /** The clip's GLB, relative to the manifest. */
  file: string;
  /** Ground travel: metres a second for the whole clip, or per frame (frames + 1 values). */
  travel: number | number[];
  /** Footfalls a cycle (a gait). */
  beats?: number;
  /** The loop it starts on and the loop it ends on (a transition, a one-shot). */
  from?: string;
  to?: string;
  /** Yaw: degrees a second per frame (frames + 1 values), or a flier's steady rate. */
  turn?: number | number[];
  /** The whole turn the clip makes, degrees (left positive). */
  turns?: number;
  /** The clip it is the mirror of. */
  mirrorOf?: string;
  /** Highest root lift, metres. */
  apex?: number;
  /** Ground covered, metres. */
  distance?: number;
  prop?: ClipPropBeat;
  /** Off the ground: [first, last] air frame of a course move, or true for a flier's air clip. */
  air?: [number, number] | boolean;
  /** [first, last] low frame (ducking under). */
  low?: [number, number];
  /** The eyes through the clip ('closed' while asleep). */
  eyes?: string;
  /** A flier's lift and bank, as its author measured them. */
  lift?: number;
  bank?: number;
  /** The event this clip answers (a flier's air reaction). */
  event?: string;
  /**
   * The move's small variations (clip names, this clip first or not), played in turn while a reply's voice still speaks
   * (stage/moveWindow.ts: the one that still ends with the voice). Absent: the clip repeats.
   */
  variants?: string[];
}

/** The skeleton block: where the family file is and how many joints this companion has. */
interface ManifestSkeleton {
  /** The family file, relative to the manifest: exactly `../family.json` (the family sits one folder up), as the importer writes it. */
  family: string;
  root: string;
  joints: number;
}

interface ManifestModel {
  /** The default (lean) model, relative to the manifest. */
  file: string;
  triangles?: number;
  vertices?: number;
  bytes?: number;
}

export interface ManifestScale {
  unit: 'metre';
  height: number;
  length: number;
  width: number;
}

export interface ManifestGait { clip: string; speed: number }
interface ManifestFlight { hover: string; forward: string; takeOff: string; land: string; speed: number }
export interface ManifestLocomotion {
  /** false for a ground animal; the flier's clips otherwise. */
  flight: false | ManifestFlight;
  walk: ManifestGait | null;
  run: ManifestGait | null;
  sprint?: ManifestGait;
  turn?: { left: string; right: string; degrees: number };
  jump?: { clip: string; height: number };
  pounce?: { clip: string; distance: number; height: number };
}

/** One tour step: [clip or '@course' / '@ball', seconds to stay (0 for a one-shot), optional turn in degrees a second]. */
export type TourStep = [string, number] | [string, number, number];
export interface ManifestCycle {
  idle: string;
  fidgets: string[];
  rest: string[];
  /** The idle mix: while it stands with nothing asked, one of these plays every `idleEvery` seconds, never the same twice running. */
  idles?: string[];
  /** [shortest, longest] seconds between two idles. */
  idleEvery?: [number, number];
  sleep?: { loop: string; enter: string[]; leave: string[] };
  tour: TourStep[];
  /** Thinking beats: one may play on a body idle on its base while the brain composes (v2/think.ts); handed back at the first sound. */
  think?: string[];
}

export interface ManifestTransitions {
  /** Fade seconds: `default`, or by the clip being started. */
  fade: { default: number } & Record<string, number>;
  /** Loops that crossfade straight into each other. */
  blend: [string, string][];
  seamCut?: boolean;
  easedFade?: boolean;
  gaitsInStep?: boolean;
}

export interface ManifestAlerts {
  entry: { mode: 'immediate'; fade: number };
  /** `resume`: the loops it goes back to after a reaction; a filter, so it may name a loop this companion lacks (the dragon lists walk and run). */
  return: { fade: number; resume: string[] };
  /** How many reactions wait. */
  queue: number;
  /**
   * Event name (follow, sub, raid, cheer, mention, and any a companion adds) to this companion's own clip, or to a list
   * of clips: the event's variations, taken in turn from one alert to the next (a single name is one variation).
   */
  reactions: Record<string, string | string[]>;
  /** A flier's reactions off the ground, by event name (a name or a list, as `reactions`). */
  air?: Record<string, string | string[]>;
}

interface LookAtLimits { yaw: number; up: number; down: number }
export interface ManifestLookAt {
  /** [joint, share of the turn]. */
  joints: [string, number][];
  limits: LookAtLimits;
  /** How fast it catches up, per second. */
  speed: number;
  /** Clips during which the head is left alone. */
  off: string[];
}

export interface FacePatch {
  centre: [number, number, number];
  size: [number, number];
  mirror?: boolean;
  /** How far in front of or behind the centre a triangle may lie, metres (small keeps a hair strand out of an eye patch). */
  depth?: number;
  /** State (half, closed, open, o …) to an atlas frame. */
  frames: Record<string, string>;
}
export interface ManifestFace {
  blink: { every: [number, number]; close: number; hold: number; open: number; double: number };
  speech: { charsPerSecond: number; pause: Record<string, number>; half: number; open: number; attack: number; release: number };
  jaw: { joint: string; open: number };
  patches: Record<string, FacePatch>;
  atlas: { file: string; cell: number; frames: string[] };
  /** Emotion to its eye and mouth frames. */
  emotions?: Record<string, { eye?: string; mouth?: string }>;
}

export interface ManifestSocket {
  joint: string;
  at: [number, number, number];
  /** How far the jaw stays open round what it holds, degrees. */
  holdJaw?: number;
}

/** A number for the whole chain, or one per joint (root first; the last value carries on). */
export type PerJoint = number | number[];

/** A spring collider on a joint: a sphere at `at`, or a capsule from `at` to `to` (body axes at rest, metres). */
export interface SpringCollider {
  joint: string;
  shape: 'sphere' | 'capsule';
  at: [number, number, number];
  to?: [number, number, number];
  radius: number;
}

/** One spring chain (a spring bone): joints from root to tip, each swinging round the clip's pose. */
export interface SpringChain {
  name: string;
  joints: string[];
  /** Where the last bone ends, body axes at rest (default: the last bone carried on along its parent's direction). */
  end?: [number, number, number];
  stiffness?: PerJoint;
  drag?: PerJoint;
  gravity?: PerJoint;
  gravityDir?: [number, number, number];
  /** The joint's hit radius, metres. */
  radius?: PerJoint;
  /** Its share of the wind, 0..1. */
  wind?: number;
  /** Degrees a joint may leave its clip pose. */
  limit?: PerJoint;
  colliders?: string[];
  floor?: boolean;
  /** The share of the body's travel the chain is carried along with (overrides the set's). */
  follow?: number;
}

/** `springs`: secondary motion (tail, ears, hair) on top of every clip; the authoring pipeline's springs.js, the spring bone's method and numbers. */
export interface ManifestSprings {
  colliders?: Record<string, SpringCollider>;
  /** A ground plane every chain with `floor: true` stays above, metres; absent or null: none. */
  floor?: number | null;
  /** The share of the body's travel every chain is carried along with, 0..1 (default 0.8). */
  follow?: number;
  /** The most fixed steps one frame runs (default 3). */
  maxSteps?: number;
  wind?: { dir?: [number, number, number]; strength?: number; gust?: number; period?: number };
  chains: SpringChain[];
}

/** `sway`: the idle body sway on top of every clip; `inertia` scales the chest's lag on a stop or a start (0: off). */
export interface ManifestSway { amount: number; inertia?: number }

/** `exaggerate`: every clip's turn of the listed joints away from rest made `amount` times larger, once, at load. */
export interface ManifestExaggerate { amount: number; joints: string[] }

/** `shading`: as the model was made, or toon (banded light and an ink outline, `outline` metres; 0: none). */
export interface ManifestShading { mode: 'standard' | 'toon'; bands?: number[]; ink?: string; outline?: number }

/**
 * Which of its clips does what on the obstacle stage; `clears` is the tallest thing it jumps, in its own heights.
 * CARRIED, NOT READ YET: the reader checks its clip names, and the importer brings the shared stage
 * (`companions/stage/*.json`), but no runtime code plays the course (the tour's `@course` step ends at once). The stage's
 * solids come from the world manifest instead. It is read when the obstacle course is built.
 */
export interface ManifestObstacles { actions: Record<string, string>; clears: number }

/** The ball play: which clip does each beat (fetch, solo rounds). */
export interface ManifestBall {
  play: string;
  approach?: string;
  pounce?: string;
  grab?: string;
  carry?: string;
  drop?: string;
  after?: string;
  bat?: string;
  toss?: string;
  solo?: boolean;
  rounds?: number;
  hurry?: number;
  dropAt?: [number, number, number];
}

/** `companion.json`, manifest v2. */
/**
 * What the conversation brain is offered by name, as its author curated it for this companion (`brain.clips`): each clip
 * with one plain line of what it does. Absent: the stage offers the clips by their kind.
 */
export interface ManifestBrain { clips: Array<{ clip: string; does: string }> }

export interface CompanionManifest {
  manifest: typeof COMPANION_MANIFEST_VERSION;
  id: string;
  name: string;
  /** What the companion is, in its own word (fox, dragon). */
  kind: string;
  class?: string;
  family: string;
  skeleton: ManifestSkeleton;
  model: ManifestModel;
  scale: ManifestScale;
  /** The loop every move and alert starts and ends on. */
  base: string;
  /**
   * Whether it flies, as its author declares it. `locomotion.flight` wins: it carries the four clips flight needs and is
   * what the engine and the base set key flight on. Absent, it is read from `locomotion.flight`; present, it must say
   * the same, or the manifest is refused, so the brain and the body never disagree. `companionCanFly` is the one rule.
   */
  canFly?: boolean;
  locomotion: ManifestLocomotion;
  cycle: ManifestCycle;
  transitions: ManifestTransitions;
  alerts: ManifestAlerts;
  lookAt?: ManifestLookAt;
  face?: ManifestFace;
  sockets: Record<string, ManifestSocket>;
  springs?: ManifestSprings;
  sway?: ManifestSway;
  exaggerate?: ManifestExaggerate;
  shading?: ManifestShading;
  obstacles?: ManifestObstacles;
  ball?: ManifestBall;
  /** The energy words (absent: the companion has none, and its registry lists no energies). */
  energy?: EnergyWords;
  brain?: ManifestBrain;
  clips: ManifestClip[];
}

interface FamilyJoint { name: string; parent: string | null }

/** `family.json`: the skeleton family every companion of it shares. */
export interface CompanionFamily {
  family: string;
  version: number;
  root: string;
  /** Every joint any companion of this family has. */
  joints: FamilyJoint[];
  /** Named chains (spine, neck, tail …). A limb chain names its joints without the _L/_R side. */
  chains: Record<string, string[]>;
  /** Joint sets the engine drives (breath, turning, feet). */
  maps: Record<string, string[]>;
  abilities: { flight: boolean; walk: boolean; run: boolean; jump: boolean };
  lookAt?: ManifestLookAt;
}

/**
 * Whether a companion flies: THE one rule, for the ui and the daemon alike. It flies when `locomotion.flight` is a
 * flight block (an object); `false`, absent or any other shape: it stays on the ground. Takes the read manifest or the
 * raw JSON (the daemon reads manifests raw). The ui reader refuses a `canFly` that disagrees with this.
 */
export function companionCanFly(manifest: unknown): boolean {
  const loco = manifest && typeof manifest === 'object' ? (manifest as { locomotion?: unknown }).locomotion : undefined;
  const flight = loco && typeof loco === 'object' ? (loco as { flight?: unknown }).flight : undefined;
  return !!flight && typeof flight === 'object' && !Array.isArray(flight);
}
