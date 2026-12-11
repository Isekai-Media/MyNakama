/**
 * A companion's behaviour as DATA: the `behaviour` block of its folder's `creature.json`
 * (`library/props/<id>/creature.json`, ENGINE_ASSET_CONTRACT §3). The engine reads the block; nothing
 * about one companion lives in code. A prop without a valid block plays as before (its defaultClip).
 */
import { validateWalkBlend, type WalkBlendSpec } from './walk/walkBlend.ts';
import { validateTurnFeel, type TurnAirSpec, type TurnEnergySpec, type WingTipSpec } from './turning/turnFeel.ts';
import { validateLookAtRig, type LookAtRig } from '../contracts/lookAt.ts';
import { validateBreath, type BreathSpec } from '../life/breath.ts';
import { validateStageBehaviour, type StageBehaviour } from './package/stageSpec.ts';
import { validateGovernor, type GovernorSpec } from '../governor/frameGovernor.ts';
import { validateClipContact, type ClipContact } from '../contracts/clipContact.ts';
import { validateDirector, type DirectorSpec, type MotionEnergy } from '../director/directorSpec.ts';
import { validateAir, type AirSpec } from './turning/airAxes.ts';
import { validateAnchors, type CompanionAnchors } from './package/anchors.ts';
import { validateEvents, type ReactionEvents } from './reactionQueue.ts';
import { MANEUVER_CLIPS } from './flight/jetCarrier.ts';
import type { BodyAbilities } from '@nakama/contracts/body';
import type { EnergyWords } from '@nakama/contracts/companion';
import { readEnergyWords } from './package/energyWords.ts';

export interface FidgetSpec {
  clip: string;
  /** Relative chance in the weighted draw (> 0). */
  weight: number;
  /** Where it reads from (item 12): `front` facing the camera, `side` in profile, `any` (the default) from every heading. */
  reads?: FidgetReads;
}
const FIDGET_READS = ['front', 'side', 'any'] as const;
export type FidgetReads = (typeof FIDGET_READS)[number];

/** Crossfade seconds per kind of change. A fidget starts on the base loop's seam, so its fade only smooths. */
interface BehaviourFades {
  /** base loop → fidget, at the base loop's seam */
  fidget: number;
  /** fidget → base loop, at the fidget's end (its seam) */
  return: number;
  /** anything → interrupt clip, at once (may be mid-fidget) */
  interrupt: number;
  /** interrupt clip → base loop, at the interrupt clip's end */
  interruptReturn: number;
}

export interface CompanionBehaviour {
  version: 1;
  /** Override of the card's top-level `baseLoop` (normally absent: Promote flips the card's). */
  baseLoop?: string;
  fidgets: FidgetSpec[];
  /** Gap between fidgets, seconds, drawn uniformly from [min, max]. */
  gapSeconds: [number, number];
  fades: BehaviourFades;
  /**
   * Event kind (alert intent kind or `mention`) → the clip that cuts in, or an ordered preference list of clips: the
   * first one the model holds plays. Unmapped kinds are ignored.
   */
  interrupts: Record<string, string | string[]>;
  /** Optional variant/admission policy extending interrupts; their preference lists remain the fallback. */
  events?: ReactionEvents;
  /** An interrupt arriving while one plays: 1 = keep it as the next (one slot), 0 = drop it. Never stacks. */
  interruptQueue: 0 | 1;
  /** Walking around. Absent → the companion stays on its spot. */
  walk?: WalkSpec;
  /** Flying. Absent → the companion never leaves the ground. */
  flight?: FlightSpec;
  /** Turning that looks alive: the procedural turn layer, the steering, and the scripted demo paths. Absent → off. */
  turning?: TurningSpec;
  /** Optional mechanical air limits and test-only roll capability; absent/disabled preserves the ordinary layer. */
  air?: AirSpec;
  /** Postures (rest loops) and the edge clips between them. Absent → the companion only stands. */
  postures?: PosturesSpec;
  /**
   * The body's root bone: a turn clip (one whose card row declares `turnDegrees`) yaws the body about it, so the engine
   * keeps it in place when it takes the yaw over. Absent → `flight.rootBone`, else the model origin.
   */
  rootBone?: string;
  /** The look-at mapping in the LOOK_AT contract's shape (roles to this species' bones, limits). Absent → no gaze layer. */
  lookAt?: LookAtRig;
  /** The breathing additive (life/breath.ts): bones, each one's turn at the top of a breath, the period's range. Absent → none. */
  breath?: BreathSpec;
  /** The stage: its on-screen size, set once, and how it comes back when it leaves (stageSpec.ts). Absent → contract defaults. */
  stage?: StageBehaviour;
  /** The idle frame cap's numbers and each mode's cost (governor/frameGovernor.ts); absent fields take the defaults. */
  governor?: Partial<GovernorSpec>;
  /** The director's rhythm, thresholds and the species' intent map (director/directorSpec.ts). */
  director?: Partial<DirectorSpec>;
  /** Where the engine attaches its own visuals (companion/anchors.ts): the thought bubble's head bone and crown. */
  anchors?: CompanionAnchors;
  /** What each energy is for on this body, the brain's words (energyWords.ts; the v2 manifest's `energy` in the same shape). Absent: none. */
  energy?: EnergyWords;
}

/** One posture: the loop it rests on, how long it stays, and where it goes next. */
interface PostureState {
  loop: string;
  /** How long it rests here before moving on, seconds, drawn uniformly (the home posture: its whole standing life). */
  dwellSeconds: [number, number];
  /** Posture → draw weight of moving there next ({} = it only leaves for an alert). */
  next: Record<string, number>;
  /** Fidgets authored on this posture's loop (start and end on its seam). The home posture's are `behaviour.fidgets`. */
  fidgets?: FidgetSpec[];
  /**
   * The place it needs: an edge to sit on (`edge-sit`) or a top to perch on (`perch`). The engine
   * enters it where the place allows, placed by its loop clip's `contact`; the life never draws it.
   */
  needs?: 'edge-sit' | 'perch';
}

/** An edge clip: it starts on `from`'s loop seam and ends on `to`'s. */
export interface PostureEdge { from: string; to: string; clip: string }

/**
 * Postures as data: rest loops and the edges between them. The home posture is the one that rests on the base
 * loop; walk, flight and the fidgets run only there. A move follows the shortest chain of edges the model holds.
 */
export interface PosturesSpec {
  states: Record<string, PostureState>;
  edges: PostureEdge[];
  /** Crossfades: a loop (or an edge) into an edge, and an edge into the loop it lands on. Both on seams: they only smooth. */
  fades: { edge: number; rest: number };
  /**
   * The startle fast path: posture → a clip straight up to the home posture, taken only for an alert of
   * `fastWakeKinds`, cutting in at once (the idle rhythm never routes over it). Without the clip, the chain plays.
   */
  fastWake?: Record<string, string>;
  /** The interrupt kinds that startle (the alert family); required with `fastWake`. */
  fastWakeKinds?: string[];
}

/**
 * Ground-plane bounds around the anchor (the companion's placed spot), in model units: [min, max] per axis. `taper`
 * (a stage's walk): the x range narrows by this much per unit of depth toward the camera beyond z = 0, as the frustum's
 * sides do, so the bound is exact at every depth (absent: a rectangle).
 */
export interface RoamBounds { x: [number, number]; z: [number, number]; taper?: number }

/** The x range at depth z (narrower toward the camera by `taper`). */
export function roamX(b: RoamBounds, z: number): [number, number] {
  const k = (b.taper ?? 0) * Math.max(0, z);
  return [b.x[0] + k, b.x[1] - k];
}

/** Is (x, z) inside the bounds (tapered)? */
export function inRoam(b: RoamBounds, x: number, z: number): boolean {
  const [lo, hi] = roamX(b, z);
  return x >= lo - 1e-9 && x <= hi + 1e-9 && z >= b.z[0] - 1e-9 && z <= b.z[1] + 1e-9;
}

export interface WalkSpec {
  /** The in-place walk loop; its ground speed is the card's `speeds[clip]` (the promoted gait), never a constant. */
  clip: string;
  /** Weight of "walk somewhere" in the same draw as the fidgets. */
  weight: number;
  /** How far one walk goes, model units, drawn uniformly then rounded to whole walk cycles. */
  distance: [number, number];
  bounds: RoamBounds;
  /** The model's forward axis (the way the walk clip faces). */
  forward: '+z' | '-z' | '+x' | '-x';
  /** Pivot speed of the eased in-place turn before a walk (and back after it). */
  turnDegPerSecond: number;
  /** After a walk, pivot back to the anchor's facing (toward the viewer). */
  settleFacing: boolean;
  /** Crossfades into the walk (on the base seam) and out of it (on the walk's own seam). */
  fades: { start: number; stop: number };
  /** The authored load and brake poses on the walk's fades, and the eased travel (walkBlend.ts). Absent: as before. */
  blend?: WalkBlendSpec;
}

/**
 * Flight bounds around the anchor, model units. x and z bound the ground-plane position; y bounds the ALTITUDE:
 * how high the root bone rides above its standing height (the take-off clip's own lift plus the engine's climb).
 */
export interface FlightBounds { x: [number, number]; y: [number, number]; z: [number, number] }

/**
 * Flight: take off, live in the air, land. The clips own the lift-off and the touch-down (their root rises and
 * drops); the engine owns every further climb or descent, the turns and the travel. Without `clips.fly` (or its
 * cruise speed) the companion still flies, hover only: it climbs and descends in place.
 */
export interface FlightSpec {
  /**
   * take_off: stand seam → hover seam (one-shot); hover: the loop in the air; land: hover seam → stand seam; fly: the
   * cruise loop in place. hoverToFly / flyToHover: optional edges (hover seam → fly seam, fly seam → hover seam),
   * played between hover and the cruise when the model holds them; a crossfade when it does not.
   */
  clips: { takeOff: string; hover: string; land: string; fly?: string; hoverToFly?: string; flyToHover?: string };
  /** The bone whose translation carries the clips' lift (the engine reads take_off's rise from it). */
  rootBone: string;
  /** Weight of "fly somewhere" in the same draw as the fidgets and the walk (drawn only while standing). */
  weight: number;
  /** How long it stays up, seconds from the first hover, drawn uniformly; it heads home at the first decision after. */
  airSeconds: [number, number];
  /** Hovering between legs, seconds, drawn uniformly; a decision waits for the hover loop's next seam. */
  hoverSeconds: [number, number];
  /** How far one fly leg goes, model units, drawn then rounded to whole fly cycles. */
  legDistance: [number, number];
  bounds: FlightBounds;
  /** Where it may touch down (x, z around the anchor): inside `bounds`, and around the walk's bounds. */
  landBounds: RoamBounds;
  /** Mean speed of the engine's eased climbs and descents (peak 1.5x). */
  climbUnitsPerSecond: number;
  /** Mean speed of the eased in-air turn before a leg, and of the settle turn after landing. */
  turnDegPerSecond: number;
  /** After landing, pivot back to the anchor's facing (toward the viewer). */
  settleFacing: boolean;
  /**
   * The arrival: seconds a leg (with no out-edge clip) or a navigator drift takes to slow from its speed to the hover,
   * a decelerating approach; the hover fade without it.
   */
  arriveSeconds?: number;
  /** Crossfades: base → take_off, (take_off|fly) → hover, hover → fly, (hover|take_off|fly) → land, land → base. */
  fades: { takeOff: number; hover: number; fly: number; land: number; stand: number };
}

/** Bone name → its share of a turn-layer angle. Down a chain the shares add up (a child inherits its parent's turn). */
export type BoneShares = Record<string, number>;

/**
 * Turning that looks alive. An ADDITIVE layer on top of whatever clip plays, ground and air,
 * computed from how the engine moves the companion: lean or bank from v x omega (flight banks at the coordinated-turn
 * angle atan(gain v omega / g), g from the card's size; the ground lean is a fraction of it), the head leading the
 * turn, yaw spread along the spine, the tail trailing on a spring and damper, and (in the air) a little pitch with
 * climb and dive. Every channel is clamped and eased; straight level travel adds exactly zero. Bone names are data.
 */
export interface TurningSpec {
  /** The toggle: false = the engine exactly as before the layer (no bone is touched). */
  layer: boolean;
  /** Time constant of the eased channels (lean, pitch, head, spine), seconds. */
  easeSeconds: number;
  lean: {
    /** Stylisation inside the bank angle: atan(gain x v x omega / g). 1 = physical. */
    gain: number;
    /** The ground lean is this fraction of the flight bank. */
    groundFraction: number;
    maxGroundDeg: number;
    /** Bones that lean on the ground (the body, not the feet) and bones that bank in the air (the whole body). */
    groundBones: BoneShares;
    airBones: BoneShares;
  };
  /** In the air only: nose up when climbing, down when diving. */
  pitch: { degPerUnitPerSecond: number; maxDeg: number; bones: BoneShares };
  /** The head leads: it yaws toward the heading the body will have leadSeconds from now. */
  head: { leadSeconds: number; maxDeg: number; bones: BoneShares };
  /** The spine curves into the turn: the chest leads the hips by the angle turned in leadSeconds. */
  spine: { leadSeconds: number; maxDeg: number; bones: BoneShares; /** How long the hips take to catch the chest once the turn ends (absent: easeSeconds). */ settleSeconds?: number };
  /** The tail trails the turn (by the angle turned in trailSeconds) on a spring and damper: it swings out and settles. */
  tail: { trailSeconds: number; frequencyHz: number; dampingRatio: number; maxDeg: number; bones: BoneShares };
  /** Steering a travelled path: a limited turn rate and turn acceleration; the turn radius is at least max(minRadius, v / rate). */
  steering: { turnDegPerSecond: number; turnAccelDegPerSecond2: number; minRadius: number };
  /** The chest announces steering in the air (turnFeel.ts). Absent: the bank and pitch as before. */
  air?: TurnAirSpec;
  /** Per energy, the hips' lag and the tail's trail (turnFeel.ts). Absent: the base for every energy. */
  energies?: Partial<Record<MotionEnergy, TurnEnergySpec>>;
  /** The folded wing tips trail on the tail's spring, capped (turnFeel.ts). Absent: untouched. */
  wingTips?: WingTipSpec;
  /** A scripted path for the side-by-side: the companion walks it for ever, at the walk's gait, instead of living. Absent = life. */
  demo?: { path: 'circle' | 'figure8'; radius: number };
}

/** A promoted locomotion clip's measured gait (creature.json `speeds`, written by Promote from the gait that built it). */
interface GaitSpeed { groundSpeedUnitsPerSecond: number; strideUnits?: number | null }

/** What the engine needs from a creature card. */
export interface CompanionData {
  id: string;
  baseLoop: string;
  behaviour: CompanionBehaviour;
  /** Clip name → the head channels it owns (the engine's additive layers yield to them). */
  owns: Record<string, string[]>;
  /** Clip name → its gait (only promoted locomotion clips with a known gait have one). */
  speeds: Record<string, GaitSpeed>;
  /** Metres per model unit (the card's size.scaleMPerUnit): gives the turn layer its g in model units. Null = unknown. */
  metresPerUnit?: number | null;
  /** Clip name → the net yaw a turn clip carries, degrees (+ = counter-clockwise from above, the companion's left). */
  turns?: Record<string, number>;
  /** Clip name → where it meets a raised surface (SURFACE.md § Clip contact; Promote carries it from the clip studio). */
  contacts?: Record<string, ClipContact>;
  /** Every clip whose declared contact was refused, and why (logged at load; the clip simply has no contact). */
  contactNotes?: string[];
}

const MAX_FADE_S = 2;
/** The longest decelerating arrival a flight may ask for, seconds. */
const MAX_ARRIVE_S = 4;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const named = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Schema check of a `behaviour` block. Returns every error, never just the first. */
export function validateBehaviour(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour must be an object'];
  const errors: string[] = [];
  if (raw.version !== 1) errors.push('behaviour.version must be 1');
  if (raw.baseLoop !== undefined && !named(raw.baseLoop)) errors.push('behaviour.baseLoop must name a clip when set');
  if (!Array.isArray(raw.fidgets)) errors.push('behaviour.fidgets must be a list');
  else {
    const seen = new Set<string>();
    raw.fidgets.forEach((f, i) => {
      if (!isObj(f) || !named(f.clip) || !positive(f.weight)) errors.push(`behaviour.fidgets[${i}] needs a clip and a weight > 0`);
      else if (f.reads !== undefined && !(FIDGET_READS as readonly unknown[]).includes(f.reads)) errors.push(`behaviour.fidgets[${i}].reads must be one of ${FIDGET_READS.join(', ')}`);
      else if (seen.has(f.clip)) errors.push(`behaviour.fidgets lists ${f.clip} twice`);
      else seen.add(f.clip);
    });
  }
  const gap = raw.gapSeconds;
  if (!Array.isArray(gap) || gap.length !== 2 || !positive(gap[0]) || !positive(gap[1]) || gap[0] > gap[1]) {
    errors.push('behaviour.gapSeconds must be [min, max] seconds with 0 < min <= max');
  }
  if (!isObj(raw.fades)) errors.push('behaviour.fades must be an object');
  else {
    for (const key of ['fidget', 'return', 'interrupt', 'interruptReturn'] as const) {
      const v = raw.fades[key];
      if (!positive(v) || v > MAX_FADE_S) errors.push(`behaviour.fades.${key} must be seconds in (0, ${MAX_FADE_S}] (a zero fade is a hard cut)`);
    }
  }
  if (!isObj(raw.interrupts) || Object.keys(raw.interrupts).length === 0) errors.push('behaviour.interrupts must map at least one event kind to a clip');
  else for (const [kind, clip] of Object.entries(raw.interrupts)) {
    const list = Array.isArray(clip) ? clip : [clip];
    if (!list.length || !list.every(named) || new Set(list).size !== list.length) errors.push(`behaviour.interrupts.${kind} must name a clip, or a list of different clips in order of preference`);
  }
  if (raw.interruptQueue !== 0 && raw.interruptQueue !== 1) errors.push('behaviour.interruptQueue must be 0 (drop) or 1 (keep one)');
  if (raw.events !== undefined) errors.push(...validateEvents(raw.events, raw.interrupts));
  if (raw.rootBone !== undefined && !named(raw.rootBone)) errors.push('behaviour.rootBone must name a bone when set');
  if (raw.walk !== undefined) errors.push(...validateWalk(raw.walk));
  if (raw.flight !== undefined) errors.push(...validateFlight(raw.flight, isObj(raw.walk) ? raw.walk.bounds : undefined));
  if (raw.turning !== undefined) errors.push(...validateTurning(raw.turning));
  if (raw.air !== undefined) errors.push(...validateAir(raw.air));
  if (raw.postures !== undefined) errors.push(...validatePostures(raw.postures));
  if (raw.lookAt !== undefined) errors.push(...validateLookAtRig(raw.lookAt).map((e) => `behaviour.${e}`));
  if (raw.breath !== undefined) errors.push(...validateBreath(raw.breath, 'behaviour.breath'));
  if (raw.stage !== undefined) errors.push(...validateStageBehaviour(raw.stage));
  if (raw.governor !== undefined) errors.push(...validateGovernor(raw.governor));
  if (raw.director !== undefined) errors.push(...validateDirector(raw.director));
  if (raw.anchors !== undefined) errors.push(...validateAnchors(raw.anchors));
  if (raw.energy !== undefined) errors.push(...readEnergyWords(raw.energy, 'behaviour.energy').reasons);
  return errors;
}

/** Schema check of `behaviour.postures` (the shape only: a clip the model lacks is resolved later, never an error here). */
export function validatePostures(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.postures must be an object'];
  const errors: string[] = [];
  const at = 'behaviour.postures';
  const states = isObj(raw.states) ? raw.states : null;
  if (!states || Object.keys(states).length < 2) errors.push(`${at}.states must name at least two postures`);
  for (const [name, s] of Object.entries(states ?? {})) {
    const here = `${at}.states.${name}`;
    if (!isObj(s)) { errors.push(`${here} must be an object`); continue; }
    if (!named(s.loop)) errors.push(`${here}.loop must name its rest loop`);
    if (!range(s.dwellSeconds, true)) errors.push(`${here}.dwellSeconds must be [min, max] with 0 < min <= max`);
    if (!isObj(s.next)) errors.push(`${here}.next must map postures to draw weights ({} = it leaves only for an alert)`);
    else for (const [to, w] of Object.entries(s.next)) {
      if (!states![to]) errors.push(`${here}.next names '${to}', which is not a posture`);
      else if (to === name) errors.push(`${here}.next.${to}: a posture cannot move to itself`);
      if (!positive(w)) errors.push(`${here}.next.${to} must be a weight > 0`);
    }
    if (s.fidgets !== undefined) {
      if (!Array.isArray(s.fidgets) || !s.fidgets.every((f) => isObj(f) && named(f.clip) && positive(f.weight))) errors.push(`${here}.fidgets must list a clip and a weight > 0 each`);
    }
    if (s.needs !== undefined && s.needs !== 'edge-sit' && s.needs !== 'perch') errors.push(`${here}.needs must be edge-sit or perch`);
  }
  // A posture that needs a place is entered by the engine where the place allows, never drawn by the life.
  for (const [name, s] of Object.entries(states ?? {})) {
    if (!isObj(s) || !isObj(s.next)) continue;
    for (const to of Object.keys(s.next)) {
      const t = states![to];
      if (isObj(t) && t.needs !== undefined) errors.push(`${at}.states.${name}.next names '${to}', which needs a place (${String(t.needs)}): the engine enters it, never a draw`);
    }
  }
  if (!Array.isArray(raw.edges) || raw.edges.length === 0) errors.push(`${at}.edges must list at least one edge`);
  else {
    const seen = new Set<string>();
    raw.edges.forEach((e, i) => {
      if (!isObj(e) || !named(e.from) || !named(e.to) || !named(e.clip)) { errors.push(`${at}.edges[${i}] needs from, to and a clip`); return; }
      for (const end of [e.from, e.to]) if (states && !states[end]) errors.push(`${at}.edges[${i}] names '${end}', which is not a posture`);
      if (e.from === e.to) errors.push(`${at}.edges[${i}] goes from '${e.from}' to itself`);
      const key = `${e.from} → ${e.to}`;
      if (seen.has(key)) errors.push(`${at}.edges lists ${key} twice`);
      seen.add(key);
    });
  }
  const f = raw.fades;
  if (!isObj(f) || !(['edge', 'rest'] as const).every((k) => positive(f[k]) && (f[k] as number) <= MAX_FADE_S)) {
    errors.push(`${at}.fades must give edge and rest seconds in (0, ${MAX_FADE_S}] (a zero fade is a hard cut)`);
  }
  if (raw.fastWake !== undefined) {
    if (!isObj(raw.fastWake)) errors.push(`${at}.fastWake must map postures to the clip that springs up from them`);
    else for (const [from, clip] of Object.entries(raw.fastWake)) {
      if (states && !states[from]) errors.push(`${at}.fastWake names '${from}', which is not a posture`);
      if (!named(clip)) errors.push(`${at}.fastWake.${from} must name a clip`);
    }
    const k = raw.fastWakeKinds;
    if (!Array.isArray(k) || !k.length || !k.every(named)) errors.push(`${at}.fastWakeKinds must list the alert kinds that startle (required with fastWake)`);
  }
  return errors;
}

const range = (v: unknown, nonNegative = false): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) && v[0]! <= v[1]! && (!nonNegative || v[0]! > 0);

/** Schema check of `behaviour.walk`. */
export function validateWalk(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.walk must be an object'];
  const errors: string[] = [];
  if (!named(raw.clip)) errors.push('behaviour.walk.clip must name the walk loop');
  if (!positive(raw.weight)) errors.push('behaviour.walk.weight must be > 0');
  if (!range(raw.distance, true)) errors.push('behaviour.walk.distance must be [min, max] units with 0 < min <= max');
  const b = raw.bounds;
  if (!isObj(b) || !range(b.x) || !range(b.z) || b.x[0] > 0 || b.x[1] < 0 || b.z[0] > 0 || b.z[1] < 0) {
    errors.push('behaviour.walk.bounds must be { x: [min, max], z: [min, max] } around the anchor (each range contains 0)');
  }
  if (!['+z', '-z', '+x', '-x'].includes(raw.forward as string)) errors.push('behaviour.walk.forward must be +z, -z, +x or -x');
  if (!positive(raw.turnDegPerSecond)) errors.push('behaviour.walk.turnDegPerSecond must be > 0');
  if (typeof raw.settleFacing !== 'boolean') errors.push('behaviour.walk.settleFacing must be true or false');
  if (!isObj(raw.fades) || !positive(raw.fades.start) || raw.fades.start > MAX_FADE_S || !positive(raw.fades.stop) || raw.fades.stop > MAX_FADE_S) {
    errors.push(`behaviour.walk.fades must give start and stop seconds in (0, ${MAX_FADE_S}] (a zero fade is a hard cut)`);
  }
  if (raw.blend !== undefined) errors.push(...validateWalkBlend(raw.blend));
  return errors;
}

type Box = Record<string, [number, number]>;
/** Ranges on `axes`, each containing 0 (bounds around the anchor). */
const around = (b: unknown, axes: readonly string[]): b is Box =>
  isObj(b) && axes.every((a) => range(b[a]) && (b[a] as number[])[0]! <= 0 && (b[a] as number[])[1]! >= 0);
const inside = (inner: Box, outer: Box, axes: readonly string[]) => axes.every((a) => inner[a]![0] >= outer[a]![0] && inner[a]![1] <= outer[a]![1]);

/** Schema check of `behaviour.flight`; `walkBounds` (when the walk block has them) must fit where it lands. */
function validateFlight(raw: unknown, walkBounds?: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.flight must be an object'];
  const errors: string[] = [];
  const c = raw.clips;
  const optional = ['fly', 'hoverToFly', 'flyToHover'] as const;
  if (!isObj(c) || !named(c.takeOff) || !named(c.hover) || !named(c.land) || optional.some((k) => c[k] !== undefined && !named(c[k]))) {
    errors.push('behaviour.flight.clips must name takeOff, hover and land (and fly, hoverToFly, flyToHover when set)');
  } else {
    const roles = [c.takeOff, c.hover, c.land, ...optional.map((k) => c[k])].filter(named);
    if (new Set(roles).size !== roles.length) errors.push('behaviour.flight.clips must name a different clip for each role');
  }
  if (!named(raw.rootBone)) errors.push('behaviour.flight.rootBone must name the bone that carries the lift');
  if (!positive(raw.weight)) errors.push('behaviour.flight.weight must be > 0');
  for (const key of ['airSeconds', 'hoverSeconds', 'legDistance'] as const) {
    if (!range(raw[key], true)) errors.push(`behaviour.flight.${key} must be [min, max] with 0 < min <= max`);
  }
  const b = raw.bounds, xz = ['x', 'z'] as const;
  const boundsOk = around(b, xz) && range(b.y) && b.y[0] >= 0;
  if (!boundsOk) errors.push('behaviour.flight.bounds must be { x, y, z } [min, max]: x and z around the anchor (each contains 0), y the altitude above standing (0 <= min <= max)');
  if (!around(raw.landBounds, xz)) errors.push('behaviour.flight.landBounds must be { x: [min, max], z: [min, max] } around the anchor (each range contains 0)');
  else {
    if (boundsOk && !inside(raw.landBounds, b, xz)) errors.push('behaviour.flight.landBounds must lie inside behaviour.flight.bounds');
    if (around(walkBounds, xz) && !inside(walkBounds, raw.landBounds, xz)) errors.push('behaviour.flight.landBounds must contain behaviour.walk.bounds (it takes off wherever it walked to)');
  }
  if (!positive(raw.climbUnitsPerSecond)) errors.push('behaviour.flight.climbUnitsPerSecond must be > 0');
  if (!positive(raw.turnDegPerSecond)) errors.push('behaviour.flight.turnDegPerSecond must be > 0');
  if (typeof raw.settleFacing !== 'boolean') errors.push('behaviour.flight.settleFacing must be true or false');
  if (raw.arriveSeconds !== undefined && !(positive(raw.arriveSeconds) && (raw.arriveSeconds as number) <= MAX_ARRIVE_S)) errors.push(`behaviour.flight.arriveSeconds must be seconds in (0, ${MAX_ARRIVE_S}]`);
  const f = raw.fades;
  if (!isObj(f) || !(['takeOff', 'hover', 'fly', 'land', 'stand'] as const).every((k) => positive(f[k]) && (f[k] as number) <= MAX_FADE_S)) {
    errors.push(`behaviour.flight.fades must give takeOff, hover, fly, land and stand seconds in (0, ${MAX_FADE_S}] (a zero fade is a hard cut)`);
  }
  return errors;
}

const shares = (v: unknown): v is BoneShares =>
  isObj(v) && Object.entries(v).every(([k, w]) => k.length > 0 && typeof w === 'number' && Number.isFinite(w) && w >= 0 && w <= 1);
const nonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const upTo = (v: unknown, max: number) => positive(v) && v <= max;

/** Schema check of `behaviour.turning`. Returns every error. */
export function validateTurning(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.turning must be an object'];
  const errors: string[] = [];
  const need = (ok: boolean, msg: string) => { if (!ok) errors.push(`behaviour.turning.${msg}`); };
  const SHARES = 'a map of bone name to a share in [0, 1]';
  need(typeof raw.layer === 'boolean', 'layer must be true or false (the toggle)');
  need(upTo(raw.easeSeconds, MAX_FADE_S), `easeSeconds must be in (0, ${MAX_FADE_S}]`);
  const l = raw.lean;
  need(isObj(l) && positive(l.gain) && nonNeg(l.groundFraction) && l.groundFraction <= 1 && upTo(l.maxGroundDeg, 45)
    && shares(l.groundBones) && shares(l.airBones), `lean needs gain > 0, groundFraction in [0, 1], maxGroundDeg in (0, 45], groundBones and airBones (${SHARES})`);
  const p = raw.pitch;
  need(isObj(p) && nonNeg(p.degPerUnitPerSecond) && upTo(p.maxDeg, 45) && shares(p.bones), `pitch needs degPerUnitPerSecond >= 0, maxDeg in (0, 45] and bones (${SHARES})`);
  for (const key of ['head', 'spine'] as const) {
    const h = raw[key];
    need(isObj(h) && nonNeg(h.leadSeconds) && h.leadSeconds <= 2 && upTo(h.maxDeg, 90) && shares(h.bones), `${key} needs leadSeconds in [0, 2], maxDeg in (0, 90] and bones (${SHARES})`);
  }
  const t = raw.tail;
  need(isObj(t) && nonNeg(t.trailSeconds) && t.trailSeconds <= 2 && upTo(t.frequencyHz, 20) && upTo(t.dampingRatio, 4) && upTo(t.maxDeg, 90) && shares(t.bones),
    `tail needs trailSeconds in [0, 2], frequencyHz in (0, 20], dampingRatio in (0, 4], maxDeg in (0, 90] and bones (${SHARES})`);
  const s = raw.steering;
  need(isObj(s) && positive(s.turnDegPerSecond) && positive(s.turnAccelDegPerSecond2) && positive(s.minRadius), 'steering needs turnDegPerSecond, turnAccelDegPerSecond2 and minRadius > 0');
  errors.push(...validateTurnFeel(raw));
  need(!isObj(raw.spine) || raw.spine.settleSeconds === undefined || upTo(raw.spine.settleSeconds, 2), 'spine.settleSeconds, when set, must be in (0, 2]');
  const d = raw.demo;
  need(d === undefined || (isObj(d) && (d.path === 'circle' || d.path === 'figure8') && positive(d.radius)), 'demo, when set, needs path circle or figure8 and a radius > 0');
  return errors;
}

/**
 * The companion data from a parsed `creature.json`, or null with the reasons when it has no usable
 * behaviour (no block: `reasons` is empty, the prop simply plays as today).
 */
export function readCompanion(card: unknown, diagnostic: (message: string) => void = console.warn): { data: CompanionData | null; reasons: string[] } {
  if (!isObj(card) || card.behaviour === undefined) return { data: null, reasons: [] };
  const reasons = validateBehaviour(card.behaviour);
  const behaviour = card.behaviour as unknown as CompanionBehaviour;
  const baseLoop = behaviour?.baseLoop ?? card.baseLoop;
  if (!named(baseLoop)) reasons.push('the card names no baseLoop');
  if (reasons.length) return { data: null, reasons };
  const lean = behaviour.turning?.lean;
  if (lean && 'maxBankDeg' in lean) diagnostic('behaviour.turning.lean.maxBankDeg is deprecated and ignored; air feel and explicit roll capability own the air limits');
  const owns: Record<string, string[]> = {};
  const turns: Record<string, number> = {};
  const contacts: Record<string, ClipContact> = {};
  const contactNotes: string[] = [];
  for (const row of Array.isArray(card.clips) ? card.clips : []) {
    if (isObj(row) && named(row.name) && Array.isArray(row.owns)) owns[row.name] = row.owns.filter(named);
    // Promote writes a turn clip's declared net yaw on its row (the authoring tool companionFolder.mjs, from the clip spec).
    if (isObj(row) && named(row.name) && typeof row.turnDegrees === 'number' && Number.isFinite(row.turnDegrees) && row.turnDegrees !== 0) turns[row.name] = row.turnDegrees;
    if (isObj(row) && named(row.name) && row.contact !== undefined) {
      const errs = validateClipContact(row.contact);
      if (errs.length) contactNotes.push(`clip '${row.name}': its contact is refused (${errs.join('; ')})`);
      else contacts[row.name] = row.contact as ClipContact;
    }
  }
  const speeds: Record<string, GaitSpeed> = {};
  for (const [clip, gait] of Object.entries(isObj(card.speeds) ? card.speeds : {})) {
    if (isObj(gait) && positive(gait.groundSpeedUnitsPerSecond)) speeds[clip] = { groundSpeedUnitsPerSecond: gait.groundSpeedUnitsPerSecond, strideUnits: typeof gait.strideUnits === 'number' ? gait.strideUnits : null };
  }
  const metresPerUnit = isObj(card.size) && positive(card.size.scaleMPerUnit) ? card.size.scaleMPerUnit : null;
  return { data: { id: named(card.id) ? card.id : 'companion', baseLoop: baseLoop as string, behaviour, owns, speeds, metresPerUnit, turns, contacts, contactNotes }, reasons: [] };
}

/**
 * What the body can do, derived from its own blocks and the clips it holds (one truth, never a second list): `walk` by a
 * walk block whose clip it holds; `fly` by a flight block whose take-off, hover and landing clips it holds (a flight with
 * no cruise clip still flies: a hover drift); `hover` and `land` with `fly`. A body with no flight block (a dog) declares
 * no fly, hover or land. The shape is the wire's (`@nakama/contracts/body`); the engine computes it.
 */
export function bodyAbilities(data: Pick<CompanionData, 'behaviour'>, clips: { has(name: string): boolean }): BodyAbilities {
  const w = data.behaviour.walk, f = data.behaviour.flight;
  const walk = !!w && clips.has(w.clip);
  const fly = !!f && clips.has(f.clips.takeOff) && clips.has(f.clips.hover) && clips.has(f.clips.land);
  return { walk, fly, hover: fly, land: fly };
}

/** The authored maneuvers the body holds; they fly, so none without `fly`. */
export function bodyActions(data: Pick<CompanionData, 'behaviour'>, clips: { has(name: string): boolean }): string[] {
  return bodyAbilities(data, clips).fly ? MANEUVER_CLIPS.filter((c) => clips.has(c)) : [];
}
