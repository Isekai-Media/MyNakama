/**
 * The companion state machine's decision core: pure, clock-driven, no three.js.
 *
 * Slice 1: it holds the base loop, draws a fidget after a gap, starts it ON the base loop's seam, returns to
 * the base loop when the fidget ends, and lets an interrupt (an alert or a chat mention) cut in.
 * Slice 2: "walk somewhere" joins the same weighted draw. The engine picks a target inside the bounds,
 * pivots in place to face it (eased, on the base loop), starts the walk loop on the base loop's next seam,
 * carries the companion at the promoted gait's ground speed for whole walk cycles (so the walk ends on its
 * own seam, which is the base pose by contract), returns to the base loop and pivots back to its facing.
 * Travel speed follows the walk clip's crossfade weight, so the feet never slide through a fade.
 * Slice 3: "fly somewhere" joins the draw too (flight.ts says who owns height). take_off on the base seam;
 * hover; then, at hover seams, fly legs (an eased in-air turn, whole cruise cycles at the recorded cruise speed,
 * an eased climb or descent) or in-place climbs, inside the flight bounds; when the air time is up it flies home
 * into the landing area, descends to the clip's own hover height, and lands on a hover seam.
 * When the model holds hover_to_fly / fly_to_hover, each leg plays them between hover and the cruise (the travel ramps
 * over the edge); without them, a crossfade.
 * Turning: the core plans its turns, so it can say where it will face a moment from now
 * (`headingAhead`: the head leads). A scripted demo path (`behaviour.turning.demo`, circle or figure-eight) replaces
 * the life with a walk that steers (steering.ts: limited turn rate, minimum turn radius), for the side-by-side.
 * Slice 4: postures (postures.ts resolves the graph). After its dwell the home posture leaves on the base seam for a
 * drawn posture, along the shortest chain of edge clips the model holds; each edge starts on a loop's seam and plays
 * whole onto the next loop's seam; a rest loop may play its own fidgets; walk, flight and the home fidgets run only at
 * home. An alert anywhere else gets up first (at the rest loop's next seam, or at the end of the edge playing), then cuts in.
 * A turn clip (its card row declares `turnDegrees`): its Root carries the yaw while it plays; at its end the engine
 * takes the yaw into the heading and shifts the placement so the Root stays put; the next clip starts with a pose-
 * continuous cut (fade 0), since a crossfade would blend two facings.
 * Every clip change is a `Play` with a crossfade from the data; the adapter (actor.ts) turns them into
 * mixer actions and applies `placement` to the object. Fidgets, interrupts and walks play once by their
 * role here, whatever a clip's loop flag says; only the base loop, the walk, hover and fly cycles repeat.
 */
import type { CompanionData, FidgetReads, FlightBounds, RoamBounds, WalkSpec } from './behaviour.ts';
import { inRoam, roamX } from './behaviour.ts';
import { EasedRate } from './package/variation.ts';
import type { ClipVariation } from '../contracts/variation.ts';
import { climbSeconds, cruiseAcross, drawOffset, flightLeg, homeLeg, inArea, legOf, offsetRange, planLeg, resolveFlight, type AirPos, type Flight, type FlyLeg } from './flight/flight.ts';
import type { ReactionSelection } from './reactionQueue.ts';
import { drawNext, resolvePostures, routeBetween, type Edge as PostureEdge, type Postures } from './postures.ts';
import { PathSteer, demoPath, demoRefused, type LoopPath, type SteeringSpec } from './steering.ts';
import { SEAM_EPS, cyclesFor, easedAt, easedLeft, headingOffset, legDistance, travelAt, turnBetween, type Eased, type Travel } from './tracks.ts';
import { clearLanding, nearestClear, type SolidField } from './solids.ts';
import { BANK_MIN_RADIANS, planBank, planCruiseEntry, type CruiseEntryPlan } from './bank.ts';
import { obstacleFootprint, type ManifestObstacle } from '../contracts/obstacle.ts';
import { flightDepthIntersection, validFlightTarget } from './flight/jetDepth.ts';
import { jetAt, type JetPlan, type ManeuverResult } from './flight/jetCarrier.ts';

/**
 * A walk of the life changes depth by this share of the depth it drew (item 13's lateral bias: H-F4, L-F10): the
 * camera reads travel across the stage, while a walk mostly into the scene reads as a stall at 240 px.
 */
const WALK_DEPTH_SHARE = 0.35;
/** Item 12: a fidget the heading hides keeps this share of its weight (scaled down, never removed). */
const READS_HIDDEN_WEIGHT = 0.1;
/** `front` reads within 60° of facing the camera; `side` within 60° of profile (|sin| >= 0.5). */
const READS_CONE_COS = 0.5, READS_PROFILE_SIN = 0.5;
/** At most this many solid notes wait for the actor (it takes them every frame; a test may not). */
const MAX_SOLID_NOTES = 64;
/** N10: a leg over a low solid clears its top by this much (units). */
const LOW_CLEAR = 0.02;
/** A leg refused low is tried from this many heights more, evenly up to the top (legOverLow). */
const LEG_CLIMB_STEPS = 4;
/** N10: a refused drift draws again this many times; the climb over a low solid is searched in steps this tall (units). */
const DRIFT_TRIES = 6, DRIFT_CLIMB_STEP = 0.02;
/** The take-off spot search: rings 0.05 u apart out to 1.5 u (a spot further than that is a route, not a step aside). */
/**
 * A flat stage's depth (z [0, 0]: the desktop, OBS) with room to spare: a turn clip's pivot hands over a few cm of z
 * (D3: 0.0388 u), and a companion standing that far off the line still stands in the landing area. A deep area is as is.
 */
function flatSafe<T extends { z: [number, number] }>(b: T): T { return b.z[1] - b.z[0] > FLAT_DEPTH ? b : { ...b, z: [b.z[0] - FLAT_DEPTH, b.z[1] + FLAT_DEPTH] }; }
const FLAT_DEPTH = 0.1;
/** A flat stage's depth (z [0, 0]) with a hair of room: ring points sit at z ~1e-17, never exactly on the line. */
const TAKE_OFF_SEARCH = { step: 0.05, reach: 1.5 };

type PlayReason = 'start' | 'fidget' | 'return' | 'interrupt' | 'queued' | 'walk' | 'takeoff' | 'hover' | 'flyIn' | 'fly' | 'flyOut' | 'land' | 'demo' | 'edge' | 'rest' | 'fall' | 'touchdown';

export interface Play {
  clip: string;
  /** Crossfade seconds from the clip playing now (0 only for the very first start). */
  fade: number;
  loop: boolean;
  reason: PlayReason;
  /** True when the change happens at a seam (base loop wrap or a clip's end); false = an interrupt cutting in. */
  atSeam: boolean;
  /** Simulated time of the change, seconds since start. */
  at: number;
  /** Radians the heading took over from the turn clip that just ended (only then; the change is a pose-continuous cut). */
  turned?: number;
  /** Authored maneuver seams keep their recorded clock, independent of variety. */
  rate?: number;
  startAt?: number;
}

/**
 * Something the engine asks for (the stage's return scripts, the showcase) instead of the life's own draw. It starts on
 * the base loop's next seam, as a drawn choice would; resting, the companion gets up first (a posture goes straight there).
 */
export type Directive =
  | { kind: 'clip'; clip: string }
  | { kind: 'walk' }
  | { kind: 'walkTo'; x: number; z: number }
  | { kind: 'fly' }
  /**
   * Round 7 (step a): take off and cruise ACROSS the stage on one leg that plays the edge clips whole (hover_to_fly, the
   * cruise, fly_to_hover; flight.ts cruiseAcross), then come down. Without room for one, it says why and flies as `fly`.
   */
  | { kind: 'cruise' }
  | { kind: 'posture'; to: string }
  /**
   * Settle straight into a posture's rest loop, no edge (the perch card: landed from the air on a perch-only top, too
   * small to stand on, it gathers into `perch` from the landing). From home only.
   */
  | { kind: 'settle'; posture: string }
  /**
   * The navigator's short flight: take off, climb to `cruise`, turn, drift across to (x, z) in the hover clip, settle to
   * `land`, land. Heights are the altitude offset above the surface it takes off from; it lands `land` higher (the stage
   * folds that into its new surface: takeAltitude). Dropped when it cannot fly.
   */
  | { kind: 'flyTo'; x: number; z: number; cruise: number; land: number; hold?: boolean };

/** The space the stage gives the companion (stage/frame.ts): null = no room for a walk, or for a flight. */
/**
 * The life's tempo (the director's energy table, director/directorSpec.ts): how often the life does
 * something new. Null is the card's own numbers (calm: today). Every field optional.
 */
export interface LifeTempo {
  /** Between the life's draws (instead of `behaviour.gapSeconds`). Any gap waits for the base loop's seam. */
  gapSeconds?: [number, number];
  /** The chance the next draw follows at once, with no rest loop between (1: back to back, never a still loop). */
  backToBack?: number;
  /** Its home posture's dwell times this (longer: fewer rests); other postures' dwell times `restDwellScale`. */
  homeDwellScale?: number;
  restDwellScale?: number;
  /** False: the life never leaves home for a rest posture by itself (a directed one still plays whole). */
  rests?: boolean;
  /** Multipliers on the card's walk and flight draw weights. */
  walkWeight?: number;
  flightWeight?: number;
  /** The draw avoids the last this-many behaviours it started (more variety a minute; never an empty draw). */
  avoidRecent?: number;
  /**
   * The quiet look (round 7, Calm r6's 16 s plain stand): a stand at home stays plain for at most this many whole base
   * loops while its gap runs on; at the seam that ends them, one of `quietLooks` plays (never the one that played last).
   * The gap keeps running through the look and the next draw keeps it, so the other moves keep their cadence: one look
   * per gap, never a busier draw. A gap that ends first draws as before. Absent: no cap.
   */
  quietLoops?: number;
  quietLooks?: string[];
  /** A flight's time aloft and a hover's dwell (instead of the card's). */
  airSeconds?: [number, number];
  hoverSeconds?: [number, number];
  /** The rate of an in-place pivot on the ground, deg/s (the energy's mood of a turn), instead of the walk's. */
  turnDegPerSecond?: number;
  /** C5: how far a walk of the life goes, [min, max] units (instead of `walk.distance`). */
  walkDistance?: [number, number];
  /** C5: how far a leg, a drift or a glide of the life goes, [min, max] units (instead of `flight.legDistance`). */
  legDistance?: [number, number];
  /**
   * Round 9 (depth, the jet-ready steer): the world depth a directed flight may be sent to, [far, near] units (z: far is
   * away from the camera), inside the landing area. Absent: the landing area's own depth.
   */
  flightDepth?: [number, number];
}

/** Where the life may move: everywhere, ground only (no flight at all), air only (flight cycles; no fidgets or rests). */
export type LifeRange = 'everywhere' | 'ground' | 'air';
const GROUND_ONLY = 'ground only (the streamer’s range)';
/** R7-3: the shortest walk's directions, in order: across the stage first (a walk reads as travel across it), then the diagonals, then toward and away from the camera. */
const SHORT_WALK_HEADINGS = [Math.PI / 2, -Math.PI / 2, Math.PI / 4, -Math.PI / 4, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, 0, Math.PI];
/** A cruise's start this near where it hovers is here: a climb in place, no drift (units). */
const CRUISE_HERE = 0.05;
/** At a cruise's start it is at its height within this (units). */
const CRUISE_HEIGHT_EPS = 0.005;
/** Past the rings' reach, the landing search's grid over the whole landing area, this fine (units). */
const LANDING_GRID = 0.03;
/** A draw that found nothing waits at least this long (never a zero-gap spin). */
const NOTHING_DRAWN_S = 1;
/** How many recent behaviours the machine keeps (the most a tempo may avoid). */
const RECENT_KEPT = 8;
/** After a quiet look, the gap it carries waits at least this long: the stand after a look is one whole loop, never 0 s. */
const QUIET_RESUME_S = 1;

export interface StageBounds { walk: RoamBounds | null; flight: { bounds: FlightBounds; landBounds: RoamBounds } | null }

export type InterruptResult =
  | { outcome: 'playing'; play: Play }
  /** Asleep or lying, an alert: the fast edge cuts in now (`play`); the reaction plays on its end. */
  | { outcome: 'startled'; play: Play; reason: string }
  | { outcome: 'queued' | 'dropped' | 'ignored'; reason: string };

/**
 * Where the engine puts the companion relative to its anchor (model units): ground-plane x, z; y, the engine's
 * altitude offset on top of what the clip's root lifts (0 on the ground and at the clip's own hover height);
 * and which way it faces (radians).
 */
export interface Placement { x: number; y: number; z: number; heading: number; moving: boolean }

/** A short brake at the current altitude, followed by a stage-certified landing. Units are actor-local. */
export interface AirBrake { from: Placement; x: number; z: number; seconds: number }
export interface AirLanding { x: number; z: number; land: number }
const AIR_VELOCITY_SAMPLE = 0.001;

type Mode = 'base' | 'fidget' | 'interrupt' | 'walk' | 'takeoff' | 'hover' | 'fly' | 'land' | 'demo' | 'rest' | 'edge' | 'fall' | 'touchdown';
/** What the state reports: the modes, and 'turn' while it pivots on the base loop (a behaviour of its own, with its own
 *  frame cost: the governor draws an unknown mode at full rate, so a pivot is never drawn at the resting ceiling). */
type ReportedMode = Mode | 'turn';
/** A pivot this large or larger is announced (takeTurns): the film's timeline timestamps turns with it. */
export const TURN_TELEMETRY_DEG = 30;
/** Why a pivot turned: toward a walk, back to (or onto) a facing, or toward a leg in the air. */
/** `bank` (round 9): an air turn flown with the travel it leads into, a banked curve (bank.ts). */
type TurnWhy = 'walk' | 'facing' | 'air' | 'bank';
interface TurnNote { degrees: number; seconds: number; why: TurnWhy }
/** A leg flown: a cruise (the fly loop), a drift (the hover carried across in the life's wander) or a glide (a hover-only
 *  flight, or the navigator's, carried to its place); distance in model units, seconds to arrive. */
/** A leg that moved it. `edges` (a cruise, round 8): 'whole' when it plays its authored in- and out-edge clips, else 'crossfaded'. */
export interface LegNote { kind: 'cruise' | 'drift' | 'glide'; distance: number; seconds: number; edges?: 'whole' | 'crossfaded' }
type Choice = { kind: 'fidget'; clip: string } | { kind: 'walk' } | { kind: 'fly' };

const AIRBORNE: ReadonlySet<Mode> = new Set<Mode>(['takeoff', 'hover', 'fly', 'land', 'fall']);
/** Crossfade into a fall or a landing (it happens at once, never on a seam). */
const FALL_FADE = 0.15;
/** Without a recorded cruise speed, a navigator flight drifts at this many times the walk's ground speed. */
const DRIFT_PER_WALK_SPEED = 2;
const ALT_EPS = 1e-6;
/** The farthest a drawn turn clip may leave the companion from its rest facing (radians). */
const MAX_TURN_OFF_REST = Math.PI / 2;
const FORWARD_ANGLE: Record<WalkSpec['forward'], number> = { '+z': 0, '+x': Math.PI / 2, '-z': Math.PI, '-x': -Math.PI / 2 };

interface WalkPlan { heading: number; cycles: number }

/** The shortest walk to a take-off spot, whole cycles (round 7: one intention into the launch, never a one-cycle stutter). */
const MIN_TAKE_OFF_CYCLES = 2;

/** Deterministic seeded random in [0, 1) (mulberry32): the headless runs and the tests replay exactly. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CompanionMachine {
  private readonly durations: ReadonlyMap<string, number>;
  private readonly baseDuration: number;
  /** The walk as resolved from the card (its own bounds); `walk` is it inside the stage's bounds, or null without room. */
  private readonly walkBase: (WalkSpec & { cycle: number; speed: number }) | null;
  private walk: (WalkSpec & { cycle: number; speed: number }) | null;
  /** The walk's clip (the card's; null: it does not walk): the actor measures its body box with it. */
  get walkClip(): string | null { return this.walkBase?.clip ?? null; }
  private walkStage: string | null = null;
  private flight: Flight | null;
  private flightOff: string | null;
  private readonly lift: number | null;
  // The stage card: the life can be switched off (a tour), the engine can direct a move, and bounds wait for the ground.
  private life = true;
  private tempo: LifeTempo | null = null;
  private rangeWanted: LifeRange = 'everywhere';
  private afterJetRange: LifeRange | null = null;
  private afterJetTempo: { value: LifeTempo | null } | null = null;
  private directed: Directive | null = null;
  private pendingBounds: StageBounds | null = null;
  /** A stage's bounds are in force (not only the card's). */
  private stageApplied = false;
  get stageBoundsApplied(): boolean { return this.stageApplied; }
  /** A posture the life does not draw by itself (the director: no dozing off while someone is there). */
  private avoided: string | null = null;
  /**
   * Perched on a top too small to stand on (settled there from a landing): it stays perched (no life move, no alert
   * stands it up) and leaves only by air, taking off straight from the perch.
   */
  private perchOnly = false;
  /** A navigator flight under way, and where in it it is. */
  /** `hold` (a hover hold): at the target it hovers in place (phase `hold`) until released, never descending. */
  private flyTarget: { x: number; z: number; cruise: number; land: number; hold?: boolean; release?: 'down' | 'life'; held?: boolean; phase: 'up' | 'turn' | 'go' | 'down' | 'land' | 'hold' } | null = null;
  private jet: { plan: JetPlan; phase: 'prepare' | 'entry' | 'clip' | 'exit' | 'brake'; time: number; preparing: boolean } | null = null;
  private readonly restHeading: number;
  private mode: Mode = 'base';
  private clock = 0;
  /** The base loop's place in its cycle, CLIP seconds (it plays at `baseRate`, eased between its seams' draws). */
  private baseTime = 0;
  private readonly baseRate = new EasedRate();
  /** The hover loop's rate, drawn at each of its seams inside its tolerances row and eased (hover variety; no new clip). */
  private readonly hoverRate = new EasedRate();
  private readonly variation: ((clip: string) => ClipVariation) | null;
  /** What each clip drew at its last start (VARIATION.md: inside its row; 1 and 1 when not varied). */
  private readonly drawn = new Map<string, { speed: number; amplitude: number }>();
  private gapLeft = 0;
  /** The quiet look (`LifeTempo.quietLoops`): base seams passed plain since the stand began; the gap a look carries; spent. */
  private plainSeams = 0;
  private quietCarry: { left: number; at: number } | null = null;
  private quietSpent = false;
  private current = '';
  private currentTime = 0;
  private currentDuration = 0;
  private queued: string | null = null;
  private lastOneShot: string | null = null;
  /** The behaviours started lately, newest last (the tempo's `avoidRecent`). */
  private recent: string[] = [];
  // Tracks are functions of the clock, independent of which clip plays: travel (walk or fly), turn, climb.
  private travel: Travel | null = null;
  private turn: Eased | null = null;
  private heading0: number;
  private climb: Eased | null = null;
  private alt0 = 0;
  private plan: WalkPlan | null = null;
  /** The interrupt clip a walk or a flight is stopping for (it cuts in at the walk seam, or once landed). */
  private stopFor: string | null = null;
  private reactionFade: number | null = null;
  /** The alert waiting is of the startle family: getting up takes the posture's fast edge when it has one. */
  private stopFast = false;
  /** Turn rate to settle back to the facing with, after the interrupt that stopped a walk or a flight. */
  private settleAfterInterrupt: number | null = null;
  // Slice 3: the air.
  private hoverTime = 0;
  /** When the hover loop started: it plays at least one whole cycle before the first decision. */
  private hoverSince = 0;
  private dwellLeft = 0;
  private airUntil = 0;
  private leg: FlyLeg | null = null;
  /** A drift in the hover clip, planned (turning toward it), when no cruise leg fits from where it is (never a treadmill). */
  /** `hold`: keep its height (an approach to a clear landing), no new climb drawn. `land`: the approach to a clear
   *  landing, which starts as soon as its turn (and any climb) is done, never waiting for a hover seam. */
  private driftPlan: { heading: number; distance: number; hold?: boolean; land?: boolean } | null = null;
  /** A wander drift is carrying it (the hover's decisions wait for it to arrive). */
  private drifting = false;
  /** This flight has gone somewhere (a leg or a drift): only then does its air time send it home (never a hop in place). */
  private flightTravelled = false;
  /** `headHome(true)` came during the take-off: the hover that follows heads home at once. */
  private homeNow = false;
  private eventLanding = false;
  /** C6: the world's solids (null: none) and what they refused or moved, for the actor's log. */
  private solids: SolidField | null = null;
  private solidNotes: string[] = [];
  /** Where a fly leg is: its in-edge, the cruise loop, or its out-edge. */
  private flyPhase: 'in' | 'cruise' | 'out' = 'cruise';
  // Turning: the scripted demo path (null = life) and the body steering along it once started.
  private readonly demo: { path: LoopPath; steering: SteeringSpec } | null = null;
  private readonly demoOff: string | null;
  private steer: PathSteer | null = null;
  // Slice 4: postures (null = it only stands), where it rests, and the edges of a move under way.
  private readonly postures: Postures | null;
  private readonly posturesOff: string | null;
  private readonly notes: string[];
  private posture = '';
  /** When the posture's dwell is up (it leaves on its loop's next seam after). */
  private postureUntil = Infinity;
  private restTime = 0;
  private restCycle = 0;
  /** When the base or rest loop playing now began. */
  private loopSince = 0;
  private edge: PostureEdge | null = null;
  /** The edges still to play after the one playing, to reach the posture drawn. */
  private route: PostureEdge[] = [];
  // A turn clip's yaw taken over: the turn pivot (heading frame) and the placement shift that keeps it in place.
  private readonly pivot: { x: number; z: number } | null;
  private shift = { x: 0, z: 0 };

  /**
   * @param clipDurations every clip the model holds, name → seconds. Fidgets, interrupts, a walk or a flight the
   *   model does not hold (not promoted yet) are skipped, never an error.
   * @param options.heading the companion's placed facing (radians, world yaw of its forward axis).
   * @param options.bounds a scene's own bounds, overriding the companion's (`behaviour.walk.bounds`).
   * @param options.lift how high the take-off clip's root rises (read from the clip by the actor); null = unknown.
   * @param options.pivot where a turn clip's root bone sits off the model origin, in the heading frame (+z forward);
   *   null = at the origin.
   * @param options.variation each clip's tolerances (variation.ts, VARIATION.md); absent = every clip as authored.
   */
  constructor(
    readonly data: CompanionData,
    clipDurations: ReadonlyMap<string, number>,
    private readonly random: () => number = Math.random,
    options: { heading?: number; bounds?: WalkSpec['bounds']; lift?: number | null; pivot?: { x: number; z: number } | null; variation?: (clip: string) => ClipVariation } = {},
  ) {
    this.pivot = options.pivot ?? null;
    this.variation = options.variation ?? null;
    const p = resolvePostures(data, clipDurations);
    this.postures = p.postures;
    this.posturesOff = p.off;
    this.notes = p.notes;
    this.posture = p.postures?.home ?? '';
    this.durations = clipDurations;
    const base = clipDurations.get(data.baseLoop);
    if (!base || base <= 0) throw new Error(`the model has no base loop clip '${data.baseLoop}'`);
    this.baseDuration = base;
    this.restHeading = options.heading ?? 0;
    this.heading0 = this.restHeading;
    const w = data.behaviour.walk;
    const cycle = w ? clipDurations.get(w.clip) : undefined;
    const speed = w ? data.speeds[w.clip]?.groundSpeedUnitsPerSecond : undefined;
    // A walk needs the clip in the model, its promoted ground speed, and a cycle longer than its fade in.
    this.walkBase = w && cycle && speed && cycle > w.fades.start ? { ...w, bounds: options.bounds ?? w.bounds, cycle, speed } : null;
    this.walk = this.walkBase;
    this.lift = options.lift ?? null;
    const flight = resolveFlight(data, clipDurations, this.lift);
    this.flight = flight.flight;
    this.flightOff = flight.off;
    const t = data.behaviour.turning;
    if (!t?.demo) this.demoOff = 'no demo path';
    else if (!this.walk) this.demoOff = `it walks the path, and ${this.walkUnavailable}`;
    else {
      this.demoOff = demoRefused(t.demo, t.steering, this.walk.speed, this.walk.bounds, this.restHeading);
      if (!this.demoOff) this.demo = { path: demoPath(t.demo, this.restHeading), steering: t.steering };
    }
  }

  /** Why the scripted demo path is not running, or null when it replaces the life. */
  get demoUnavailable(): string | null { return this.demoOff; }

  /** The fidgets the model actually holds. */
  get availableFidgets(): string[] {
    return this.data.behaviour.fidgets.map((f) => f.clip).filter((c) => this.durations.has(c));
  }

  /** Why walking is off, or null when the companion can walk. */
  get walkUnavailable(): string | null {
    const w = this.data.behaviour.walk;
    if (!w) return 'no walk block';
    if (this.walk) return null;
    if (this.walkStage) return this.walkStage;
    if (!this.durations.has(w.clip)) return `the model does not hold '${w.clip}' yet`;
    if (!this.data.speeds[w.clip]) return `creature.json has no ground speed for '${w.clip}'`;
    return `'${w.clip}' is not longer than its fade in`;
  }

  /** Why flying is off, or null when the companion can fly (perhaps hover only: see `flightHoverOnly`). */
  get flightUnavailable(): string | null { return this.rangeWanted === 'ground' && this.data.behaviour.flight ? GROUND_ONLY : this.flightOff; }

  /** Why the companion flies hover only (no fly legs), or null when it cruises too (or cannot fly at all). */
  get flightHoverOnly(): string | null { return this.flight?.hoverOnly ?? null; }
  /**
   * What flight this stage allows, in one line (the actor logs it whenever it changes): `legs of …` (their length, the
   * landing room, crossfades when the edges were skipped), `hover only: <why>`, or `off: <why>`.
   */
  get flightSummary(): string {
    const f = this.flight;
    if (!f) return `off: ${this.flightOff ?? 'no flight'}`;
    if (!f.cruise) return `hover only: ${f.hoverOnly}`;
    const legOne = flightLeg(f).distance(1), lb = f.landBounds, fmt = (r: [number, number]) => `[${r[0].toFixed(2)}, ${r[1].toFixed(2)}]`;
    return `legs of ${legOne.toFixed(2)} u per cruise cycle at ${f.cruise.speed} u/s, flight x ${fmt(f.bounds.x)}, landing x ${fmt(lb.x)} z ${fmt(lb.z)}`
      + `, arrival ${(f.arriveSeconds ?? f.fades.hover).toFixed(2)} s${f.edgesSkipped ? `; crossfades: ${f.edgesSkipped}` : ''}`;
  }

  /** The space a flight can use: bounds around the anchor and the clip's own lift (for the frame). Null = no flight. */
  get flightFrame(): Pick<Flight, 'bounds' | 'landBounds' | 'lift' | 'clips'> | null {
    const f = this.flight;
    return f ? { bounds: f.bounds, landBounds: f.landBounds, lift: f.lift, clips: f.cruise ? f.clips : { ...f.clips, fly: undefined } } : null;
  }

  /** Foot slip per walk cycle, model units: the ground the engine covers minus the clip's own stride (0 = no slide). */
  get walkSlipPerCycle(): number | null {
    const stride = this.walk ? this.data.speeds[this.walk.clip]?.strideUnits : null;
    return this.walk && typeof stride === 'number' ? this.walk.speed * this.walk.cycle - stride : null;
  }

  /** Why the companion only stands (no postures), or null when it rests too. */
  get posturesUnavailable(): string | null { return this.posturesOff; }

  /** The postures it can rest in, home first (empty without postures). */
  get postureNames(): string[] {
    const p = this.postures;
    return p ? [p.home, ...[...p.states.keys()].filter((n) => n !== p.home)] : [];
  }

  /** Every posture edge or posture that is off, and why (an unpromoted clip, a posture it could not get up from). */
  get postureNotes(): readonly string[] { return this.notes; }

  /** `posture`: where it rests ('' without postures); during an edge, the posture it is leaving. */
  get state(): { mode: ReportedMode; clip: string; queued: string | null; walking: boolean; turning: boolean; flying: boolean; posture: string } {
    const turning = this.steer ? this.steer.omega !== 0 : this.turnActive();
    const pivoting = this.mode === 'base' && turning && !!this.turn && this.clock >= this.turn.start - SEAM_EPS;
    return { mode: pivoting ? 'turn' : this.mode, clip: this.current, queued: this.queued ?? this.stopFor, walking: this.mode === 'walk' || this.mode === 'demo', turning, flying: AIRBORNE.has(this.mode), posture: this.posture };
  }

  /** The head channels the clip playing now owns (empty for the base loop unless its card says otherwise). */
  /** The speed and amplitude a clip drew at its last start (1 and 1 when it is not varied). */
  drawnFor(clip: string): { speed: number; amplitude: number } { return this.drawn.get(clip) ?? { speed: 1, amplitude: 1 }; }
  /**
   * Round 6 rank 2: the last walk's timing and the clock now (the walk blend's load and brake read it; null: no walk
   * yet). Live: a walk cut short or stopping shows its real end and stop fade.
   */
  get lastWalk(): { start: number; fadeIn: number; end: number; fadeOut: number; now: number } | null {
    const t = this.walkTravel;
    return t ? { start: t.start, fadeIn: t.fadeIn, end: t.end, fadeOut: t.fadeOut, now: this.clock } : null;
  }
  private walkTravel: Travel | null = null;
  /**
   * R7-2 (round 8, review item 1): the walk blend's brake after the stop fade, its hold and release, seconds (the actor's, for
   * the energy in force; 0 without a blend). A facing pivot after a walk starts once the brake is released, so the
   * planted stop's load and recovery read before the body turns: never inside it, never a pause past it.
   */
  setBrakeTail(seconds: number): void { this.brakeTail = Number.isFinite(seconds) && seconds > 0 ? seconds : 0; }
  private brakeTail = 0;
  /**
   * What is left of the last walk's brake (its stop fade, hold and release), seconds from now; 0 when it is over, or when
   * there is no brake (no walk blend: round 1's law holds, the turn back starts at the stop, inside the last stride).
   */
  private brakeLeft(): number {
    const t = this.walkTravel;
    return t && this.brakeTail > 0 ? Math.max(0, t.end + t.fadeOut + this.brakeTail - this.clock) : 0;
  }
  /** The base loop's playback rate now (eased between draws). */
  get baseRateNow(): number { return this.baseRate.now; }
  /** The hover loop's playback rate now (1 without a tolerances row for it). */
  get hoverRateNow(): number { return this.hoverRate.now; }

  get owns(): string[] {
    return this.data.owns[this.current] ?? [];
  }

  get placement(): Placement {
    if (this.jet && this.jet.phase !== 'prepare') {
      const { plan, time } = this.jet, p = jetAt(plan, time);
      const u = Math.max(0, Math.min(1, (time - plan.entry - plan.motion.duration) / plan.exit));
      return { x: p.x, y: p.y, z: p.z, heading: plan.heading + turnBetween(plan.heading, plan.exitHeading) * u, moving: time < plan.duration };
    }
    if (this.steer) return { x: this.steer.x, y: 0, z: this.steer.z, heading: this.steer.heading, moving: true };
    const t = this.travel;
    const { x, z } = travelAt(t, this.clock);
    const moving = (!!t && this.clock < t.end + t.fadeOut) || easedLeft(this.climb, this.clock) > 0;
    return { x: x + this.shift.x, y: this.altitude(), z: z + this.shift.z, heading: this.headingAt(this.clock), moving };
  }

  /**
   * Where the companion will face `seconds` from now, as far as the core has planned it (a pivot under way or waiting,
   * a turn in the air, the steering's current turn rate): the turn layer's head leads toward it.
   */
  headingAhead(seconds: number): number {
    if (this.steer) return this.steer.heading + this.steer.omega * seconds;
    return this.headingAt(this.clock + seconds);
  }

  /**
   * The stage's bounds (recomputed on every resize) replace the card's: the walk's, the flight's and the landing area,
   * the flight re-resolved against them (legs play when they fit). Walking or in the air, they wait for the ground.
   */
  setBounds(b: StageBounds): void {
    if (this.mode === 'walk' || AIRBORNE.has(this.mode)) { this.pendingBounds = b; return; }
    this.applyBounds(b);
  }

  private applyBounds(b: StageBounds): void {
    this.pendingBounds = null;
    this.stageApplied = true;
    this.walk = this.walkBase && b.walk ? { ...this.walkBase, bounds: b.walk } : null;
    this.walkStage = this.walkBase && !b.walk ? 'the stage has no room to walk' : null;
    const f = this.data.behaviour.flight;
    if (!f) return;
    if (!b.flight) { this.flight = null; this.flightOff = 'the stage has no room to fly'; return; }
    const r = resolveFlight({ ...this.data, behaviour: { ...this.data.behaviour, flight: { ...f, bounds: b.flight.bounds, landBounds: b.flight.landBounds } } }, this.durations, this.lift);
    this.flight = r.flight;
    this.flightOff = r.off;
  }

  /**
   * C6, the world's solids (null: none, as before). Every pick of the life asks them: walk goals and paths, the take-off
   * and landing columns, legs, drifts, glides and hover heights. Standing inside one now (a stage that placed it there),
   * it is moved out to the nearest clear spot inside the walk bounds, with a note.
   */
  setSolids(f: SolidField | null): void {
    this.solids = f;
    if (!f || this.jet || this.mode === 'walk' || AIRBORNE.has(this.mode) || this.steer) return;
    const p = this.placement, inside = f.standing(p.x, p.z);
    if (!inside) return;
    const w = this.walk;
    const out = nearestClear(p.x, p.z, (x, z) => !f.standing(x, z), (x, z) => !w || inRoam(w.bounds, x, z));
    if (!out) { this.noteSolid(`placed inside '${inside.id}': no clear spot within reach, it stays`); return; }
    this.relocate(out.x, out.z);
    this.noteSolid(`placed inside '${inside.id}': moved out to x ${out.x.toFixed(2)}, z ${out.z.toFixed(2)}`);
  }
  /** The solid field it plans against (its floor is the stand height: the actor keeps it current). */
  get solidField(): SolidField | null { return this.solids; }
  /** What the solids refused or moved, and where flight stands, since the last call: `solid: …` and `flight: …` (the actor logs each as `companion <note>`). */
  takeSolidNotes(): string[] { const n = this.solidNotes; this.solidNotes = []; return n; }
  private noteSolid(msg: string): void { if (this.solidNotes.length < MAX_SOLID_NOTES) this.solidNotes.push(`solid: ${msg}`); }
  /** One line per change: a flight line the same as the last one is not said again. */
  private noteFlight(msg: string): void {
    if (msg === this.flightSaid) return;
    this.flightSaid = msg;
    if (this.solidNotes.length < MAX_SOLID_NOTES) this.solidNotes.push(`flight: ${msg}`);
  }
  private flightSaid: string | null = null;
  /** Round 7: a cruise across was asked; planned at the first hover decision (decideInAir). */
  private cruiseWanted = false;
  /** A cruise across that drifts to its start first: the leg flown at the drift's end. */
  private cruiseLeg: FlyLeg | null = null;
  /**
   * Heading-aware bodies (2026-10-28): the height a cruise across starts at (its search checked the climb in place, then
   * level). Its drift and its leg wait for the climb there: on savanna a drift begun mid-climb froze the height, and the
   * leg then climbed through the edge of the rock top. Null: no cruise under way.
   */
  private cruiseFromY: number | null = null;
  /** A climb is still under way (the eased height has not reached its end). */
  private get climbing(): boolean { return !!this.climb && this.clock < this.climb.start + this.climb.duration - ALT_EPS; }
  /** The edges and the in-edge's lead of the leg flying now (a cruise across carries its own). */
  private legEdges: Flight['edges'] | null = null;
  private legLead = 0;
  /** R5-2: why a directed walk did not go (`walk: …`); the actor logs it as `companion walk: …`. */
  private noteWalk(msg: string): void { if (this.solidNotes.length < MAX_SOLID_NOTES) this.solidNotes.push(`walk: ${msg}`); }
  /** The last planWalk's first solid refusal (null: none): a dropped directed walk names the solids, not the bounds. */
  private walkRefused: string | null = null;
  /** R5-1: the directed flight already walked out once to a take-off spot (it never walks out twice for one directive). */
  private flyWalked = false;

  /**
   * R5-1 (chain r2: the directed take-off refused under the leaning trunk, then 76 s standing): a directed flight whose
   * take-off column meets a solid walks to the nearest clear take-off spot first, as the life's drawn flight does, and the
   * directive is taken again at the walk's stop. Once: a walk that still ends under a solid drops it, with a line.
   */
  private walkOutToFly(d: Directive = { kind: 'fly' }): Play | null {
    const p = this.placement, inside = this.solids!.column(p.x, p.z, 0)!.id, here = `fly: no room to take off here (inside '${inside}')`;
    if (this.flyWalked) { this.flyWalked = false; this.noteSolid(`${here} after its walk out: it stays on the ground`); return null; }
    const spot = this.walk ? this.takeOffSpot() : null;
    if (!spot) { this.noteSolid(`${here}; no clear take-off spot within reach, it stays on the ground`); return null; }
    this.noteFlight(`walks to a clear take-off spot first (x ${spot.x.toFixed(2)}, z ${spot.z.toFixed(2)})`);
    this.plan = spot.plan;
    this.directed = d; // taken again at the walk's stop (the walk's end starts a waiting directive)
    this.flyWalked = true;
    return this.startTurn(this.plan.heading, 'walk') ? null : this.startWalk();
  }
  /** The life's walk to a take-off spot (its travel), which ends in the take-off; pending until that walk starts after its pivot. */
  private takeOffAfter: Travel | null = null;
  private takeOffAfterWalk = false;

  /** Why it cannot take off from where it stands (null: it can): outside the landing area, or a solid in the take-off column. */
  private noTakeOffHere(): string | null {
    const fly = this.flyable, p = this.placement;
    if (!fly) return null;
    if (!inArea(p, flatSafe(fly.landBounds))) return `outside the landing area (x ${p.x.toFixed(2)}, z ${p.z.toFixed(2)}; the area is x [${fly.landBounds.x[0].toFixed(2)}, ${fly.landBounds.x[1].toFixed(2)}])`;
    const hit = this.solids?.column(p.x, p.z, 0);
    return hit ? `the take-off column here meets '${hit.id}'` : null;
  }

  /** The take-off state last said (one line per change): null = it can take off here. */
  private takeOffSaid: string | null | undefined = undefined;
  private sayTakeOff(why: string | null): void {
    if (why === this.takeOffSaid) return;
    if (why !== null) this.noteFlight(`no take-off here: ${why}`);
    else if (this.takeOffSaid !== undefined) this.noteFlight('takes off from here again');
    this.takeOffSaid = why;
  }

  /**
   * The nearest clear take-off spot it can walk to (the round 3 regression: never stranded where it cannot take off):
   * inside the landing area and the walk bounds, the take-off column clear with half a stride to spare (a whole-cycle
   * walk ends near it, not on it), in view, and the walk there clear. Null: none within reach.
   */
  private takeOffSpot(): { x: number; z: number; plan: WalkPlan } | null {
    const fly = this.flyable, w = this.walk, p = this.placement, sol = this.solids;
    if (!fly || !w) return null;
    // Judged where the whole-cycle walk there really ends (it ends near the point, not on it): in the landing area, the
    // take-off column clear and in view. The column first (cheap), the walk's plan only for a spot whose column is clear.
    let found: { x: number; z: number; plan: WalkPlan } | null = null;
    nearestClear(p.x, p.z, (x, z) => {
      if (sol?.column(x, z, 0)) return false;
      const drawn = this.planWalkTo(x, z, true);
      if (!drawn) return false;
      // Round 7 (review item 3, R6-1): one intention into the launch. A one-cycle walk is mostly its own fades, cut straight into
      // the take-off (a stutter, Lively r6 00:12-00:14.3): the approach is two whole cycles at least, along the same heading,
      // when that end also stands clear (else this spot is passed over).
      const plan = drawn.cycles >= MIN_TAKE_OFF_CYCLES ? drawn : { ...drawn, cycles: MIN_TAKE_OFF_CYCLES };
      const len = legDistance(w.speed, plan.cycles, w.cycle, w.fades.start, w.fades.stop);
      const ex = p.x + Math.sin(plan.heading) * len, ez = p.z + Math.cos(plan.heading) * len;
      if (plan !== drawn && (!inRoam(flatSafe(w.bounds), ex, ez) || this.walkBlocked(p.x, p.z, ex, ez))) return false;
      if (!inArea({ x: ex, z: ez }, flatSafe(fly.landBounds)) || sol?.column(ex, ez, 0) || sol?.hiddenStanding(ex, ez)) return false;
      if (!found || Math.hypot(ex - p.x, ez - p.z) < Math.hypot(found.x - p.x, found.z - p.z)) found = { x: ex, z: ez, plan };
      return true;
    }, (x, z) => inArea({ x, z }, flatSafe(fly.landBounds)) && inRoam(flatSafe(w.bounds), x, z), { x: p.x, z: p.z }, TAKE_OFF_SEARCH);
    return found;
  }


  /** Why a walk from (x, z) to (tx, tz) may not go (a solid at the end or on the way, or the end hidden); null: it may. */
  private walkBlocked(x: number, z: number, tx: number, tz: number): string | null {
    const f = this.solids;
    if (!f) return null;
    const at = f.standing(tx, tz);
    if (at) return `is inside '${at.id}'`;
    const way = f.walkPath(x, z, tx, tz, f.under(x, z)); // a solid it already stands in does not hold it there
    if (way) return `is past '${way.id}' (the way passes through it)`;
    const hid = f.hiddenStanding(tx, tz);
    return hid ? `is hidden behind '${hid.id}'` : null;
  }

  /** The take-off column here is clear (no solids: always). */
  private takeOffClear(): boolean {
    const p = this.placement;
    return !this.solids || !this.solids.column(p.x, p.z, 0);
  }

  /** A leg's end at its height: the way there, the hover point and the camera's view of it clear. */
  private legOk(from: AirPos): ((to: { x: number; z: number }, alt: number) => boolean) | undefined {
    const f = this.solids;
    if (!f) return undefined;
    return (to, alt) => {
      const hit = f.airPath(from.x, from.z, from.y, to.x, to.z, alt) ?? f.hovering(to.x, to.z, alt) ?? f.hiddenHovering(to.x, to.z, alt);
      if (hit) { this.legRefused ??= `the way to x ${to.x.toFixed(2)}, z ${to.z.toFixed(2)} meets '${hit.id}'`; this.legBlocker ??= hit; }
      return !hit;
    };
  }
  /** Lively N1: the first reason a leg was refused at this decision (said when no leg is flown). */
  private legRefused: string | null = null;
  /** N10: the first solid that refused a leg at this decision (a low one is climbed over). */
  private legBlocker: ManifestObstacle | null = null;

  /**
   * N10: a leg refused by a low solid (a rock step under the hover pose's hanging paws) is planned again from a height that
   * clears it; the climb in place comes first. Heading-aware bodies (2026-10-28, Lively N1): the height just over THAT
   * solid, then higher ones up to the top (LEG_CLIMB_STEPS of the way), the first that holds a leg: on savanna the legs
   * past the tree line also pass its branches, and one height never cleared both. A climb blocked overhead stops the
   * sweep. Each try is one planLeg (16 draws): a flight decision stays under a frame. Null: none.
   */
  private legOverLow(pos: AirPos, f: Flight): FlyLeg | null {
    const b = this.legBlocker, s = this.solids, air = s?.bodies.air;
    if (!b || !s || !air) return null;
    const need = obstacleFootprint(b).y[1] + LOW_CLEAR - s.floor - air.yMin, [, top] = offsetRange(f);
    if (need <= pos.y + ALT_EPS || need > top) return null;
    for (let k = 0; k <= LEG_CLIMB_STEPS; k++) {
      const h = need + ((top - need) * k) / LEG_CLIMB_STEPS;
      if (s.airPath(pos.x, pos.z, pos.y, pos.x, pos.z, h)) return null; // a solid overhead: no higher try clears it either
      const up = { ...pos, y: h }, ok = this.legOk(up)!;
      // Its own drawn height may dip back below the lift (the offsets reach under it): only one that stays at the climb.
      const leg = planLeg(this.legRanged(f), up, this.random, (to, alt) => alt >= h - ALT_EPS && ok(to, alt));
      if (leg && this.overrunsStep(pos.y, h, leg)) return null; // higher tries cost more
      if (leg) { this.startClimb(h); return leg; }
    }
    return null;
  }

  /** A home leg's end: as a leg's, and it can come down and land there in view. */
  private homeOk(from: AirPos): ((to: { x: number; z: number }, alt: number) => boolean) | undefined {
    const f = this.solids, leg = this.legOk(from);
    if (!f || !leg) return undefined;
    return (to, alt) => leg(to, alt) && !f.column(to.x, to.z, alt) && !f.hiddenStanding(to.x, to.z);
  }

  /** It may come down here: inside the landing area (anywhere, hover only), the column clear and the spot in view. */
  private landsHere(pos: AirPos): boolean {
    const fl = this.flight!, f = this.solids;
    if (!(inArea(pos, fl.landBounds) || !fl.cruise)) return false;
    return !f || (!f.column(pos.x, pos.z, pos.y) && !f.hiddenStanding(pos.x, pos.z));
  }

  /**
   * Round 10b: the lowest height above this one (LEG_CLIMB_STEPS of the way up to the flight's top) from which a clear
   * landing is reachable (landingSpot), the climb to it in place clear of the solids; null: none. A solid it already
   * meets where it is (the low one it came down beside) is what it climbs out of, never "overhead": only a solid the
   * climb newly meets stops it.
   */
  private landingHeightAbove(pos: AirPos): number | null {
    const f = this.solids, hi = offsetRange(this.flight!)[1];
    if (!f || hi <= pos.y + ALT_EPS) return null;
    const here = new Set<string>();
    for (let o = f.airPath(pos.x, pos.z, pos.y, pos.x, pos.z, pos.y); o; o = f.airPath(pos.x, pos.z, pos.y, pos.x, pos.z, pos.y, here)) here.add(o.id);
    for (let k = 1; k <= LEG_CLIMB_STEPS; k++) {
      const y = pos.y + ((hi - pos.y) * k) / LEG_CLIMB_STEPS;
      if (f.airPath(pos.x, pos.z, pos.y, pos.x, pos.z, y, here)) return null; // a solid overhead: it cannot climb past it
      if (this.landingSpot({ ...pos, y })) return y;
    }
    return null;
  }

  /** The nearest spot it can land on in view and drift to at its height, inside the landing area; null: none. */
  private landingSpot(pos: AirPos): { x: number; z: number } | null {
    const f = this.solids!, fl = this.flight!, lb = fl.landBounds;
    // Round 11 (N9: savanna's blocked landing searched 5116 columns, each a scan of every solid): the solid that blocked the
    // last point is tried first (neighbouring points mostly meet the same rock); the same answer, a fraction of the cost.
    let blocker: ManifestObstacle | null = null;
    const clear = (x: number, z: number) => {
      if (blocker && f.columnOver(blocker, x, z, pos.y)) return false;
      const o = f.column(x, z, pos.y);
      if (o) { blocker = o; return false; }
      return !f.hiddenStanding(x, z) && !f.airPath(pos.x, pos.z, pos.y, x, z, pos.y);
    };
    const near = nearestClear(pos.x, pos.z, clear, (x, z) => inArea({ x, z }, lb));
    if (near) return near;
    // Past the rings' reach, the whole landing area on a fine grid, nearest first (heading-aware bodies, 2026-10-28): a
    // cruise across can end 2.7 u from savanna's only clear ground, a patch smaller than the rings' spacing out there,
    // and it had come down inside the rock.
    const grid: Array<{ x: number; z: number; d: number }> = [];
    for (let x = lb.x[0]; x <= lb.x[1] + ALT_EPS; x += LANDING_GRID) {
      for (let z = lb.z[0]; z <= lb.z[1] + ALT_EPS; z += LANDING_GRID) grid.push({ x, z, d: Math.hypot(x - pos.x, z - pos.z) });
    }
    grid.sort((a, b) => a.d - b.d);
    for (const g of grid) if (clear(g.x, g.z)) return { x: g.x, z: g.z };
    return null;
  }

  /** Face a heading at once (a placement by a clip's contact: the stage puts it there). On the ground only. */
  face(heading: number): void {
    if (this.mode === 'walk' || AIRBORNE.has(this.mode)) return;
    this.turn = null;
    this.heading0 = heading;
  }

  /** Keep the life from drawing this posture by itself (null: no longer). A directive may still go there. */
  avoidPosture(posture: string | null): void { this.avoided = posture; }

  /** Whether the life draws its own moves (the navigator and the tour switch it off while they direct). */
  get lifeOn(): boolean { return this.life; }

  /** The life (drawn fidgets, walks, flights, posture moves) on or off; off, only directed moves happen (the showcase). */
  setLife(on: boolean): void {
    if (this.life === on) return;
    this.life = on;
    this.gapLeft = on ? this.drawGap() : Infinity;
    if (on && this.postures) this.postureUntil = this.clock + this.dwellOf(this.posture);
  }

  /** The life's tempo (an energy); null: the card's own numbers. Takes effect at once (a fresh gap and dwell). */
  /**
   * Round 8 (the sit ruling): a script's next step, in milliseconds from now (null: none). The life starts no leg
   * whose whole cost (the climb to it, its seam, the leg, the way down and the landing) would overrun it; a leg already
   * flying is never cut (a step that comes during it acts on the landing).
   */
  setStepAhead(ms: number | null): void { this.stepAt = ms === null || !Number.isFinite(ms) ? null : this.clock + ms / 1000; }
  private stepAt: number | null = null;

  /** A life leg's whole cost from here, seconds: the climb to its start, the seam it leaves on, the leg with its edges, the way down, one hover loop for the approach and its seam, and the landing. */
  private legCost(fromY: number, startY: number, leg: FlyLeg): number {
    const f = this.flight!, e = leg.edges ?? f.edges;
    return climbSeconds(f, fromY, startY) + f.hoverCycle + leg.cycles * f.cruise!.cycle + (e.in?.seconds ?? 0) + (e.out?.seconds ?? 0) + climbSeconds(f, leg.alt, 0) + f.hoverCycle + f.landSeconds;
  }

  /** A drift's whole cost from here, seconds: a climb first, the drift and its arrival, one hover loop, the way down from as high as it may draw, and the landing. */
  private driftCost(fromY: number, drift: { distance: number; climbTo?: number }): number {
    const f = this.flight!, top = Math.max(fromY, drift.climbTo ?? fromY, offsetRange(f)[1]);
    return climbSeconds(f, fromY, drift.climbTo ?? fromY) + drift.distance / this.driftSpeed + (f.arriveSeconds ?? f.fades.fly) + f.hoverCycle + climbSeconds(f, top, 0) + f.landSeconds;
  }

  /** Would this leg run past the script's next step? (Says why, for the flight's line.) */
  private overrunsStep(fromY: number, startY: number, leg: FlyLeg): boolean {
    if (this.stepAt === null) return false;
    const cost = this.legCost(fromY, startY, leg);
    if (this.clock + cost <= this.stepAt + SEAM_EPS) return false;
    this.legRefused = `a ${cost.toFixed(1)} s leg would overrun the script's next step in ${Math.max(0, this.stepAt - this.clock).toFixed(1)} s`;
    return true;
  }

  setTempo(t: LifeTempo | null): void {
    if (this.jet) { this.afterJetTempo = { value: t }; return; }
    this.tempo = t;
    if (!this.life) return;
    this.gapLeft = this.drawGap();
    if (this.postures) this.postureUntil = this.clock + this.dwellOf(this.posture);
  }
  get lifeTempo(): LifeTempo | null { return this.tempo; }

  /** Where the life may move (the streamer's range). Air only on a stage with no room to fly lives on the ground. */
  setRange(r: LifeRange): void { if (this.jet) this.afterJetRange = r; else this.rangeWanted = r; }
  /** The range in effect: air only falls back to the ground when the stage has no room to fly. */
  get rangeInEffect(): LifeRange { return this.rangeWanted === 'air' && !this.flight ? 'ground' : this.rangeWanted; }
  /** The flight it may take now: none under ground only. */
  private get flyable(): Flight | null { return this.rangeWanted === 'ground' ? null : this.flight; }
  /** Every draw follows at once (the tempo's back-to-back is certain): no rest loop, no whole-cycle wait on a fresh loop. */
  private get backToBack(): boolean { return (this.tempo?.backToBack ?? 0) >= 1; }

  /** Ask for a move; it starts on the next base (or rest) loop seam. A new directive replaces one not yet started; null cancels it. */
  direct(d: Directive | null): void {
    if (this.jet) return;
    // A hover hold is left by the next move from where it is: a flight flies straight on from the air (never landing
    // first), a cruise across leaves from the hover, anything on the ground lands first and is taken there (afterLand).
    if (d && this.hoverHolding) {
      this.dwellLeft = 0; // the hold's dwell ends: the next hover seam goes
      if (d.kind === 'flyTo') { this.flyTarget = { x: d.x, z: d.z, cruise: d.cruise, land: d.land, ...(d.hold ? { hold: true } : {}), phase: 'up' }; return; }
      this.releaseHover(d.kind !== 'cruise');
      if (d.kind === 'cruise') { this.cruiseWanted = true; return; }
    }
    this.directed = d;
    this.flyWalked = false;
  }

  /** It hovers in place at a held flight's target (a hover hold), until released. */
  get hoverHolding(): boolean { return this.mode === 'hover' && this.flyTarget?.phase === 'hold'; }

  /**
   * End a hover hold (or one still on its way there). `down`: it comes down at the hold's own target, as an unheld
   * flight does (an alert, a landing asked for, a move on the ground; still on its way, it lands there instead of
   * holding). Else, at the hold, the life decides in the air from the next hover seam, its air time drawn afresh (at
   * hyper it flies on, at calm it comes down soon). False when no hold was asked.
   */
  releaseHover(down = false): boolean {
    const ft = this.flyTarget;
    if (!ft?.hold) return false;
    // Still on its way: it reaches the hold point first (a navigator hover is handed to the floor there), then lets go.
    if (ft.phase !== 'hold') { ft.release = down ? 'down' : 'life'; return true; }
    this.letGo(down);
    return true;
  }

  /** The hold point lets go: `down`, homeward now (the life's own landing search finds a clear spot below); else its air time drawn afresh. */
  private letGo(down: boolean): void {
    this.flyTarget = null;
    this.dwellLeft = 0;
    this.flightTravelled = true;
    this.airUntil = down ? this.clock : this.clock + this.drawRange(this.tempo?.airSeconds ?? this.flight!.airSeconds);
  }

  /**
   * The navigator handed a held hover over to the surface below (it took off from a top): the stand height moved by
   * `-by`, so every altitude offset moves by `by` and nothing moves on screen. Airborne only.
   */
  rebaseAltitude(by: number): void {
    if (!AIRBORNE.has(this.mode) || !Number.isFinite(by)) return;
    this.alt0 += by;
    if (this.climb) this.climb = { ...this.climb, from: this.climb.from + by, to: this.climb.to + by };
    if (this.flyTarget) { this.flyTarget.cruise += by; this.flyTarget.land += by; }
  }

  /** The stage-sized flight used by command admission. No Jet energy is selected or ordinary envelope widened. */
  get maneuverFlight(): Flight | null { return this.flyable; }
  /** Read-only prospective stage flight: a perch has no ordinary life flight until its navigator takes off. */
  maneuverFlightFor(b: StageBounds): Flight | null {
    const f = this.data.behaviour.flight;
    if (!f || !b.flight || this.rangeWanted === 'ground') return null;
    return resolveFlight({ ...this.data, behaviour: { ...this.data.behaviour, flight: { ...f, ...b.flight } } }, this.durations, this.lift).flight;
  }
  get elapsed(): number { return this.clock; }
  get maneuverState(): { plan: JetPlan; phase: 'prepare' | 'entry' | 'clip' | 'exit' | 'brake'; time: number } | null {
    return this.jet ? { plan: this.jet.plan, phase: this.jet.phase, time: this.jet.time } : null;
  }
  get maneuverBusy(): boolean {
    return !!this.jet || !!this.stopFor || !!this.queued || !!this.directed || this.turnActive() || this.climbing
      || !['base', 'rest', 'hover'].includes(this.mode) || (this.mode === 'hover' && this.placement.moving);
  }
  /** Called only after the actor has proved the whole reserved body, path and landing column. */
  reserveManeuver(plan: JetPlan): ManeuverResult {
    if (this.maneuverBusy) return { ok: false, reason: 'busy' };
    if (!this.flyable?.cruise || !this.takeOffClear()) return { ok: false, reason: 'clearance' };
    this.jet = { plan, phase: 'prepare', time: 0, preparing: false };
    this.leg = null; this.driftPlan = null; this.cruiseLeg = null; this.cruiseWanted = false; this.flyTarget = null;
    const start = plan.points[0]!;
    const approach = { x: start.x, z: start.z, cruise: Math.max(0, this.placement.y, start.y), land: plan.landing ?? 0 };
    if (this.mode !== 'hover') this.directed = { kind: 'flyTo', ...approach };
    else this.flyTarget = { ...approach, phase: 'up' };
    return { ok: true };
  }
  /** A layout changed before entry: cancel the reservation and use the existing safe landing path. */
  cancelManeuverPreparation(): boolean {
    if (this.jet?.phase !== 'prepare') return false;
    this.jet = null; this.directed = null; this.releaseManeuverSettings(); this.headHome(true); return true;
  }
  recoverManeuver(plan: JetPlan): void { if (this.jet && this.jet.phase !== 'prepare') this.jet.plan = plan; }
  private releaseManeuverSettings(): void {
    if (this.afterJetRange) { this.rangeWanted = this.afterJetRange; this.afterJetRange = null; }
    if (this.afterJetTempo) { const t = this.afterJetTempo.value; this.afterJetTempo = null; this.setTempo(t); }
  }

  private maneuverPlay(clip: string, fade: number, loop: boolean): Play {
    this.current = clip;
    return { clip, fade, loop, reason: 'fly', atSeam: true, at: this.clock, rate: 1 };
  }
  /** Whole clips cannot be cut by alerts, Idle directives or a request to land. */
  private stepManeuver(left: number, out: Play[]): number {
    const j = this.jet!, p = j.plan, f = this.flight!;
    if (j.phase === 'prepare') {
      if (!j.preparing) {
        const here = this.placement;
        this.shift = { x: here.x, z: here.z }; this.travel = null;
        this.leg = null; this.driftPlan = null; this.dwellLeft = 0;
        this.startClimb(p.points[0]!.y);
        this.startTurn(p.heading, 'air', 0, f.turnDegPerSecond);
        j.preparing = true;
      }
      const busy = Math.max(this.turnLeft(), easedLeft(this.climb, this.clock));
      if (busy > SEAM_EPS) { const used = Math.min(left, busy); this.advanceHover(used); return left - used; }
      this.alt0 = p.points[0]!.y; this.climb = null; this.heading0 = p.heading; this.turn = null;
      j.phase = 'entry'; this.mode = 'fly'; out.push({ ...this.maneuverPlay(p.cruise, p.entry, true), startAt: (f.cruise!.cycle - p.entry % f.cruise!.cycle) % f.cruise!.cycle });
      return left;
    }
    const end = j.phase === 'entry' ? p.entry : j.phase === 'clip' ? p.entry + p.motion.duration : j.phase === 'exit' ? p.entry + p.motion.duration + p.exit : p.duration;
    const used = Math.min(left, Math.max(0, end - j.time));
    j.time += used; this.advance(used); left -= used;
    if (j.time < end - SEAM_EPS) return left;
    j.time = end;
    if (j.phase === 'entry') { j.phase = 'clip'; out.push(this.maneuverPlay(p.motion.clip, 0, false)); }
    else if (j.phase === 'clip') { j.phase = 'exit'; out.push(this.maneuverPlay(p.cruise, p.exit, true)); }
    else if (j.phase === 'exit') { j.phase = 'brake'; out.push(this.maneuverPlay(f.clips.hover, p.brake, true)); }
    else {
      const at = jetAt(p, p.duration);
      this.shift = { x: at.x, z: at.z }; this.alt0 = at.y; this.heading0 = p.exitHeading;
      this.travel = null; this.climb = null; this.turn = null; this.jet = null;
      this.releaseManeuverSettings();
      this.flightTravelled = true; this.airUntil = this.clock;
      this.flyTarget = { x: at.x, z: at.z, cruise: at.y, land: p.landing ?? 0, phase: 'down' };
      out.push(this.enterHover());
    }
    return left;
  }

  /**
   * The studio's directed flight to a point and a height (slice C, the preview's fly op): x is the stage's world x and
   * `height` the anchor's height above the floor, both in units; `z` the world depth (round 9; else it keeps its own).
   * Clamped to the stage: x and z into the landing area (it lands where it was sent), the height into the flight's bounds. Clamped to the solids: a landing that would
   * stand inside one moves to the nearest clear spot, and a way blocked at that height climbs until it is clear. Directs
   * the machine's `flyTo` (take off, climb, glide there at that height, come down, land); refused with the reason.
   */
  directFlyTo(x: number, height: number, z?: number, opts: { hold?: boolean } = {}): { ok: true; x: number; z: number; height: number } | { ok: false; reason: string } {
    if (this.jet) return { ok: false, reason: 'a maneuver owns the flight' };
    if (!validFlightTarget(x, height, z)) return { ok: false, reason: 'flight target must be finite with height at least 0' };
    const f = this.flyable;
    if (!f) return { ok: false, reason: `it cannot fly here (${this.flightUnavailable ?? 'no flight on this stage'})` };
    const lb = f.landBounds, s = this.solids, p = this.placement;
    const clamp = (v: number, r: readonly [number, number]) => Math.min(r[1], Math.max(r[0], v));
    const dz = this.tempo?.flightDepth, zr = flightDepthIntersection(lb.z, dz);
    if (!zr) return { ok: false, reason: `flight depth [${dz}] does not intersect landing depth [${lb.z}]` };
    let tx = clamp(x, lb.x), tz = clamp(z ?? p.z, zr);
    const [lo, hi] = offsetRange(f);
    let alt = clamp(height - f.lift, [lo, hi]);
    if (s) {
      // A hover point needs no landing under it (released, the life's own landing search brings it down clear).
      const near = opts.hold ? { x: tx, z: tz } : clearLanding(s, tx, tz, (cx, cz) => inArea({ x: cx, z: cz }, lb) && cz >= zr[0] && cz <= zr[1]);
      if (!near) return { ok: false, reason: `no clear landing near x ${tx.toFixed(2)} u` };
      tx = near.x; tz = near.z;
      // Already in the air (a hold, or the life's own flight over a solid): the climb is from where it is, never a take-off
      // column from the floor up through what lies below it (the scratch-stack run: refused over the face cam).
      const up = AIRBORNE.has(this.mode) ? this.altitude() : null;
      const climb = (a: number) => (up === null ? s.column(p.x, p.z, a) : s.airPath(p.x, p.z, up, p.x, p.z, a));
      const blocked = (a: number) => !!(climb(a) || s.airPath(p.x, p.z, a, tx, tz, a) || s.hovering(tx, tz, a));
      for (let k = 0; blocked(alt) && k <= LEG_CLIMB_STEPS; k++) alt = Math.min(hi, alt + (hi - lo) / LEG_CLIMB_STEPS);
      if (blocked(alt)) return { ok: false, reason: `the way to x ${tx.toFixed(2)} u meets a solid at every height` };
    }
    this.direct({ kind: 'flyTo', x: tx, z: tz, cruise: alt, land: 0, ...(opts.hold ? { hold: true } : {}) });
    return { ok: true, x: tx, z: tz, height: alt + f.lift };
  }
  /** A directed move is waiting for its seam (not yet taken). */
  get pendingDirective(): boolean { return this.directed !== null; }
  /** The energy's depth for a directed flight, [far, near] world z units (LifeTempo.flightDepth); null: the landing area's. */
  get flightDepth(): [number, number] | null { return this.tempo?.flightDepth ?? null; }

  /**
   * C4 to the seam (the D-A addendum): the wall seconds until the waiting directive is taken at the base (or rest) loop's
   * seam, after any pivot it waits for; null when none waits, or when it waits on something else (a walk, a one-shot,
   * a flight: those end on their own seams first).
   */
  get secondsToSeam(): number | null {
    if (!this.directed) return null;
    const turn = this.turnLeft();
    if (this.mode === 'base') {
      // The loop runs on under the pivot: where it is when the pivot ends, then the rest of that cycle (none when on a seam).
      const at = (this.baseTime + this.baseRate.clipIn(turn)) % this.baseDuration;
      const fresh = turn <= 0 && this.clock - this.loopSince <= SEAM_EPS && !this.backToBack && this.gapLeft > 0;
      if (at < SEAM_EPS && !fresh) return turn;
      return turn + this.baseRate.wallFor(this.baseDuration - at);
    }
    if (this.mode === 'rest') return Math.max(0, this.restCycle - this.restTime);
    return null;
  }

  /** At home or resting, nothing under way and nothing asked for: the moment the engine may direct the next move. */
  get idle(): boolean {
    return (this.mode === 'base' || this.mode === 'rest') && !this.directed && !this.plan && !this.turnActive() && this.stopFor === null && this.queued === null;
  }

  /** Put the companion at (x, z) around its anchor, out of sight (a return script starts off stage). On the ground only. */
  relocate(x: number, z: number): void {
    if (this.jet) return;
    if (this.mode === 'walk' || AIRBORNE.has(this.mode)) return;
    this.travel = null;
    this.shift = { x, z };
  }

  /**
   * A fly-in: the companion appears in the air off stage at (x, z), its altitude offset `offset` above the lift, already
   * homeward: at the hover seam it flies home across the stage and lands. Null when it has no fly legs (walk in instead).
   */
  flyIn(x: number, z: number, offset = 0): Play | null {
    if (this.jet) return null;
    const f = this.flyable;
    if (!f?.cruise) return null;
    this.directed = null;
    this.plan = null;
    this.travel = null;
    this.leg = null;
    this.climb = null;
    this.shift = { x, z };
    const [lo, hi] = offsetRange(f);
    this.alt0 = Math.min(hi, Math.max(lo, offset));
    this.shot(f.clips.takeOff);
    this.airUntil = this.clock; // homeward at once
    return this.enterHover();
  }

  /**
   * In the air: head home now (a resize that strands it). On the ground: nothing. `now`: no leg first either (a script's
   * posture hold waits on the landing, so "a flight travels before it goes home" is waived, as for an interrupt).
   */
  headHome(now = false): void {
    if (this.jet) return;
    if (!AIRBORNE.has(this.mode)) return;
    this.airUntil = this.clock;
    const dropped = this.leg !== null || (now && this.driftPlan !== null && !this.driftPlan.land);
    this.leg = null;
    this.dwellLeft = 0;
    // A landing approach already planned stands: it is the way down.
    if (now) { this.flightTravelled = true; if (!this.driftPlan?.land) this.driftPlan = null; }
    // The climb to a dropped leg's or drift's height (N10's climb over a low solid, up to 4.7 s) ends where it is: the
    // decision waited on it (Hyper's script sit: home asked at 16 s, decided at 22.5 s, seated 1 s of the hold).
    if (now && dropped && this.mode === 'hover' && !this.drifting && easedLeft(this.climb, this.clock) > 0) { this.alt0 = this.altitude(); this.climb = null; }
    // Asked during the take-off: kept until the hover begins (afterTakeOff draws the air time afresh).
    if (now && this.mode === 'takeoff') this.homeNow = true;
  }

  start(): Play {
    this.enterBase();
    if (this.postures) this.postureUntil = this.clock + this.dwellOf(this.postures.home);
    return { clip: this.current, fade: 0, loop: true, reason: 'start', atSeam: true, at: this.clock };
  }

  /**
   * Start in a posture's rest loop instead of the base loop (a world's `spawn.posture`, round 8: asleep on the face-cam
   * top), with that posture's dwell: placement, not a route (no edge plays). Only from the start, standing at home on the
   * ground loop; null when it has no such posture or has already moved.
   */
  startIn(posture: string): Play | null {
    const p = this.postures, s = p?.states.get(posture);
    if (!p || !s || posture === p.home || this.mode !== 'base' || this.posture !== p.home || this.directed || this.plan) return null;
    this.posture = posture;
    this.route = [];
    this.postureUntil = this.clock + this.dwellOf(posture);
    return this.enterRest(0, 'start');
  }

  /** Advance `dt` seconds; returns the changes that happened inside the step, in order. */
  step(dt: number): Play[] {
    const out: Play[] = [];
    let left = Math.max(0, dt);
    while (left > 0) {
      if (this.jet && (this.jet.phase !== 'prepare' || (this.mode === 'hover' && !this.flyTarget))) { left = this.stepManeuver(left, out); continue; }
      if (this.mode === 'base') {
        if (this.stopFor !== null) {
          const wait = this.baseTime < SEAM_EPS ? 0 : this.baseRate.wallFor(this.baseDuration - this.baseTime);
          const used = Math.min(left, wait);
          this.advanceBase(used); left -= used;
          if (used < wait) continue;
          const clip = this.stopFor; this.stopFor = null;
          out.push(this.playOnce(clip, 'interrupt', this.data.behaviour.fades.interrupt, true));
          continue;
        }
        const turnLeft = this.turnLeft();
        // The engine is turning (to walk, or back to the facing): no fidget is drawn until it is done.
        if (turnLeft > 0) { const a = Math.min(left, turnLeft); this.advanceBase(a); left -= a; continue; }
        const restIn = this.restIn();
        // The quiet look is due: the gap runs on, but its stand waits for the seam that ends its plain loops.
        const quiet = this.gapLeft > 0 && this.quietDue();
        if (!this.plan && !this.demo && !this.directed && restIn > 0 && this.gapLeft > 0 && !quiet) {
          const a = Math.min(left, this.gapLeft, restIn);
          this.advanceBase(a);
          this.gapLeft -= a;
          left -= a;
          continue;
        }
        // The gap is over, or a walk waits: everything starts on the base loop's next seam.
        const rest = this.baseRate.wallFor(this.baseDuration - this.baseTime);
        // A posture move never leaves a base loop the instant it began (a zero-length stand): one whole cycle first.
        const fresh = !this.backToBack && this.gapLeft > 0 && !this.plan && !this.demo && this.clock - this.loopSince <= SEAM_EPS;
        // A planned walk starts the moment its pivot ends, under every tempo (Calm r2 N3: never "turns to go, forgets, goes" a
        // base loop later; the pivot already moved the loop off its seam). Back to back (a tempo's zero gap) waits for none either.
        const toSeam = (this.baseTime < SEAM_EPS && !fresh) || rest < SEAM_EPS || this.plan !== null || (!!this.tempo?.backToBack && this.gapLeft <= 0) ? 0 : rest;
        if (toSeam > left) { this.advanceBase(left); if (quiet) this.gapLeft = Math.max(0, this.gapLeft - left); left = 0; continue; }
        this.advance(toSeam);
        this.baseRate.advance(toSeam);
        left -= toSeam;
        if (quiet) this.gapLeft = Math.max(0, this.gapLeft - toSeam);
        if (toSeam > 0) this.plainSeams++;
        this.baseTime = 0;
        this.baseRate.retarget(this.vary(this.data.baseLoop).speed); // a loop draws at each seam, eased
        if (this.demo) { out.push(this.startDemo()); continue; }
        if (this.plan) { out.push(this.startWalk()); if (this.takeOffAfterWalk) { this.takeOffAfter = this.travel; this.takeOffAfterWalk = false; } continue; }
        if (this.directed) { const play = this.startDirected(); if (play) out.push(play); continue; }
        if (this.restIn() <= 0) { const play = this.leave(); if (play) { out.push(play); continue; } }
        if (this.gapLeft > 0 && this.quietDue()) {
          const look = this.drawQuietLook();
          if (look) {
            this.quietCarry = { left: this.gapLeft, at: this.clock };
            out.push(this.playOnce(look, 'fidget', this.data.behaviour.fades.fidget, true));
            continue;
          }
        }
        const choice = this.draw();
        if (!choice) { this.gapLeft = Math.max(this.drawGap(), NOTHING_DRAWN_S); continue; }
        if (choice.kind === 'fidget') { out.push(this.playOnce(choice.clip, 'fidget', this.data.behaviour.fades.fidget, true)); continue; }
        if (choice.kind === 'fly' && this.noTakeOffHere() !== null) {
          // A flight drawn where it cannot take off: it walks to the nearest clear take-off spot, then takes off on arrival.
          const spot = this.takeOffSpot();
          this.plan = spot?.plan ?? null;
          if (!this.plan) { this.noteFlight('no clear take-off spot within reach: it stays on the ground'); this.gapLeft = Math.max(this.drawGap(), NOTHING_DRAWN_S); continue; }
          this.noteFlight(`walks to a clear take-off spot first (x ${spot!.x.toFixed(2)}, z ${spot!.z.toFixed(2)})`);
          // The life's own intent, not a directive (it never holds the machine busy or C4 to a seam), tied to this walk: an
          // interrupt that cuts it, or any later walk, takes off nothing.
          this.takeOffAfterWalk = true;
          if (!this.startTurn(this.plan.heading, 'walk')) { out.push(this.startWalk()); this.takeOffAfter = this.travel; this.takeOffAfterWalk = false; }
          continue;
        }
        if (choice.kind === 'fly') { if (this.flight && !this.flight.cruise) this.flyTarget = this.drawGlide(); out.push(this.startTakeOff()); continue; }
        this.plan = this.planWalk();
        if (!this.plan) { this.gapLeft = Math.max(this.drawGap(), NOTHING_DRAWN_S); continue; }
        if (!this.startTurn(this.plan.heading, 'walk')) out.push(this.startWalk()); // already facing it: walk on this seam
        continue;
      }
      if (this.mode === 'demo') { this.steer!.step(left); this.advance(left); left = 0; continue; }
      if (this.mode === 'rest') {
        // Resting: an alert, the dwell or a fidget gap acts on the rest loop's next seam (never mid-loop).
        const restIn = this.restIn();
        if (this.stopFor === null && !this.directed && restIn > 0 && this.gapLeft > 0) {
          const a = Math.min(left, this.gapLeft, restIn);
          this.advanceRest(a);
          this.gapLeft -= a;
          left -= a;
          continue;
        }
        const rest = this.restCycle - this.restTime;
        // Moving on (not getting up for an alert) waits one whole cycle of a loop that just began, as at home.
        const fresh = !this.backToBack && this.stopFor === null && this.clock - this.loopSince <= SEAM_EPS;
        const toSeam = (this.restTime < SEAM_EPS && !fresh) || rest < SEAM_EPS ? 0 : rest;
        if (toSeam > left) { this.advanceRest(left); left = 0; continue; }
        this.advance(toSeam);
        left -= toSeam;
        this.restTime = 0;
        const play = this.decideAtRest();
        if (play) out.push(play);
        continue;
      }
      if (this.mode === 'walk') {
        const toEnd = this.travel!.end - this.clock;
        if (toEnd > left) { this.advance(left); left = 0; continue; }
        this.advance(toEnd);
        left -= toEnd;
        const cut = this.stopFor;
        this.stopFor = null;
        if (cut) {
          this.travel!.fadeOut = this.data.behaviour.fades.interrupt;
          this.settleAfterInterrupt = this.walk!.settleFacing ? this.groundTurnRate : null;
          out.push(this.playOnce(cut, 'interrupt', this.data.behaviour.fades.interrupt, true));
          continue;
        }
        this.travel!.fadeOut = this.walk!.fades.stop;
        this.enterBase();
        // A directive that waited out the walk starts at its stop (as after a landing); else it returns to the base loop.
        // The life's walk to a take-off spot ends in its take-off (when the column there is clear; else the next draw decides).
        const fliesNow = this.takeOffAfter === this.travel && !this.directed && this.takeOffClear();
        this.takeOffAfter = null;
        const next = fliesNow ? this.startTakeOff() : this.directed ? this.startDirected() : null;
        out.push(next ?? { clip: this.current, fade: this.walk!.fades.stop, loop: true, reason: 'return', atSeam: true, at: this.clock });
        // The turn back is planned at the stop (round 1's C-F7 and H-F2: never stop, then stand there) and starts once the
        // brake is released (R7-2: the planted stop reads through the turn, the stop fade, hold and release first).
        if (!next && this.walk!.settleFacing) this.startTurn(this.restHeading, 'facing', this.brakeLeft());
        continue;
      }
      if (this.mode === 'hover') {
        // Turning to a leg, climbing or hovering a while: a decision waits for all three, then for the hover seam.
        this.descendIfHome(); // homeward over the landing area: come down as soon as any climb is done
        // A navigator flight also waits for its drift across to end (the hover clip loops while the engine carries it).
        const drift = (this.flyTarget || this.drifting) && this.travel ? Math.max(0, this.travel.end + this.travel.fadeOut - this.clock) : 0;
        const busy = Math.max(this.turnLeft(), easedLeft(this.climb, this.clock), this.dwellLeft, drift);
        if (busy > 0) { const a = Math.min(left, busy); this.advanceHover(a); this.dwellLeft = Math.max(0, this.dwellLeft - a); left -= a; continue; }
        // An admitted event has a certified short route: no extra hover loop between brake, approach and descent.
        if (this.eventLanding && this.flyTarget) {
          const play = this.flyStep();
          if (play) { play.atSeam = false; out.push(play); }
          continue;
        }
        // A landing approach carries the hover clip across (no clip change): it starts now, so the land meets the next seam
        // (Lively's script sit: the approach waited a whole hover loop for its seam, and it sat 5.5 s before the hold's end).
        if (this.driftPlan?.land && !this.drifting) { this.startDrift(); if (this.drifting) continue; }
        const rest = this.flight!.hoverCycle - this.hoverTime;
        // A hover just entered plays at least one whole cycle (never a zero-length clip).
        const onSeam = (this.hoverTime < SEAM_EPS || rest < SEAM_EPS) && this.clock - this.hoverSince > SEAM_EPS;
        const toSeam = onSeam ? 0 : this.hoverRate.wallFor(rest); // wall seconds to the seam at the loop's eased rate
        if (toSeam > left) { this.advanceHover(left); left = 0; continue; }
        this.advance(toSeam);
        this.hoverRate.advance(toSeam);
        left -= toSeam;
        this.hoverTime = 0;
        if (!onSeam) this.hoverRate.retarget(this.varySpeed(this.flight!.clips.hover)); // each seam draws its speed, eased
        const play = this.decideInAir();
        if (play) out.push(play);
        continue;
      }
      if (this.mode === 'fly') {
        const f = this.flight!, t = this.travel!, e = this.legEdges ?? f.edges;
        const until = this.flyPhase === 'in' ? t.start + this.legLead : this.flyPhase === 'cruise' ? t.end : t.end + e.out!.seconds;
        const toEnd = Math.max(0, until - this.clock);
        if (toEnd > left) { this.advance(left); left = 0; continue; }
        this.advance(toEnd);
        left -= toEnd;
        if (this.flyPhase === 'in') {
          this.flyPhase = 'cruise';
          this.current = f.cruise!.clip;
          out.push({ clip: f.cruise!.clip, fade: f.fades.fly, loop: true, reason: 'fly', atSeam: true, at: this.clock });
        } else if (this.flyPhase === 'cruise' && e.out) {
          this.flyPhase = 'out';
          this.current = e.out.clip;
          out.push({ clip: e.out.clip, fade: f.fades.hover, loop: false, reason: 'flyOut', atSeam: true, at: this.clock });
        } else {
          out.push(this.enterHover()); // the cruise always flares back into hover; land starts from a hover seam
        }
        continue;
      }
      if (this.mode === 'fall') { this.advance(left); left = 0; continue; } // until the stage says it touches down
      const toEnd = this.currentDuration - this.currentTime;
      if (toEnd > left) { this.currentTime += left; this.advance(left); left = 0; continue; }
      this.advance(toEnd);
      left -= toEnd;
      const turned = this.absorbTurn();
      const play = this.afterOneShot();
      if (turned) { play.fade = 0; play.turned = turned; }
      out.push(play);
    }
    return out;
  }

  /** A one-shot (fidget, interrupt, edge, take_off, land) has played whole: what plays next, on its last seam. */
  private afterOneShot(): Play {
    if (this.mode === 'takeoff') return this.afterTakeOff();
    if (this.mode === 'land') return this.afterLand();
    if (this.mode === 'touchdown') return this.afterTouchdown();
    if (this.mode === 'edge') return this.afterEdge();
    if (this.mode === 'interrupt' && this.queued) {
      const next = this.queued;
      this.queued = null;
      return this.playOnce(next, 'queued', this.data.behaviour.fades.interrupt, true);
    }
    if (!this.atHome()) {
      // A rest fidget ended on its loop's seam: get up for a waiting alert, or rest on.
      const up = this.stopFor !== null ? this.getUp() : null;
      return up ?? this.enterRest(this.data.behaviour.fades.return, 'return');
    }
    if (this.stopFor !== null) {
      const clip = this.stopFor; this.stopFor = null;
      return this.playOnce(clip, 'interrupt', this.data.behaviour.fades.interrupt, true);
    }
    const fade = this.mode === 'interrupt' ? this.data.behaviour.fades.interruptReturn : this.data.behaviour.fades.return;
    // A quiet look hands its stand the gap that ran on through it (an interrupt that cut it starts a fresh one).
    const carry = this.mode === 'fidget' ? this.quietCarry : null;
    this.enterBase();
    if (carry && this.life) {
      this.gapLeft = Math.max(QUIET_RESUME_S, carry.left - (this.clock - carry.at));
      this.quietSpent = true;
    }
    const play: Play = { clip: this.current, fade, loop: true, reason: 'return', atSeam: true, at: this.clock };
    // A walk or a flight an interrupt stopped settles where it stopped, then turns back to the facing.
    if (this.settleAfterInterrupt !== null) { this.startTurn(this.restHeading, 'facing', fade, this.settleAfterInterrupt); this.settleAfterInterrupt = null; }
    // A directive that waited out the one-shot starts on its last seam (the base pose), never a whole base loop later.
    if (this.directed) { const next = this.startDirected(); if (next) return next; }
    return play;
  }

  /**
   * An event (alert intent kind, or `mention`) asks to cut in. Priority over fidgets; never stacks. During a walk it
   * waits for the walk's next cycle seam (the base pose, at most one cycle away), then cuts in; the rest of the walk
   * is dropped and the companion settles where it stopped. A walk that was only planned (turning) is cancelled.
   * In flight (slice 3) it waits until the companion has landed: the flight is cut short (a fly leg stops at its
   * next cycle seam, no new leg is drawn), it flies home, lands, and the reaction cuts in on the land's last seam.
   * Resting (slice 4) it gets up first: at the rest loop's next seam (or the end of the edge or rest fidget playing) it
   * takes the shortest route home, and the reaction cuts in on the last edge's seam.
   * The mapping may be a preference list: the first clip the model holds plays.
   */
  interrupt(kind: string, selection?: ReactionSelection): InterruptResult {
    const mapped = this.data.behaviour.interrupts[kind];
    const wanted = mapped === undefined ? [] : Array.isArray(mapped) ? mapped : [mapped];
    const clip = selection ? (this.durations.has(selection.clip) ? selection.clip : undefined) : wanted.find((c) => this.durations.has(c));
    if (this.demo) return { outcome: 'ignored', reason: 'the scripted demo path is running (behaviour.turning.demo)' };
    if (this.perchOnly) return { outcome: 'ignored', reason: 'perched on a top too small to stand on: it stays perched' };
    if (!wanted.length && !selection) return { outcome: 'ignored', reason: `no interrupt is mapped for '${kind}'` };
    if (!clip) return { outcome: 'ignored', reason: `the model does not hold ${wanted.map((c) => `'${c}'`).join(' or ')} yet` };
    if (selection) {
      this.reactionFade = selection.fadeSeconds;
      if (!selection.immediate && this.atHome() && (this.mode === 'base' || this.mode === 'fidget')) {
        this.stopFor = clip; this.plan = null; this.takeOffAfterWalk = false;
        return { outcome: 'queued', reason: `'${clip}' waits for the current clip's seam` };
      }
      if (selection.immediate && this.mode === 'walk' && this.stopFor === null) {
        const p = this.placement;
        this.travel = null;
        this.walkTravel = null;
        this.shift = { x: p.x, z: p.z };
        this.heading0 = p.heading;
        this.turn = null;
        this.plan = null;
        this.takeOffAfterWalk = false;
        this.settleAfterInterrupt = this.walk?.settleFacing ? this.walk.turnDegPerSecond : null;
        return { outcome: 'playing', play: this.playOnce(clip, 'interrupt', selection.fadeSeconds, false) };
      }
    }
    const result = this.cutIn(clip, selection && !selection.immediate ? null : kind, selection?.immediate ?? false);
    if (selection?.immediate && result.outcome === 'queued' && this.mode === 'rest' && this.stopFor === clip) {
      const play = this.getUp();
      if (play) { play.fade = selection.fadeSeconds; play.atSeam = false; return { outcome: 'startled', play, reason: `'${clip}' wakes from rest now` }; }
    }
    return result;
  }

  /** Admission may expire an event waiting for a safe entry; a playing reaction is never cut by expiry. */
  cancelPendingReaction(clip: string): boolean {
    if (this.mode === 'interrupt' && this.current === clip) return false;
    if (this.stopFor === clip) { this.stopFor = null; this.stopFast = false; this.reactionFade = null; return true; }
    if (this.queued === clip) { this.queued = null; return true; }
    return false;
  }

  /**
   * A one-shot picked by name (the Companion Studio's preview, stage/clipPick.ts): it cuts in as an interrupt does (now
   * at home; after the walk's seam, the landing or getting up otherwise), never startles, and drops a move not yet started.
   */
  pick(clip: string): InterruptResult {
    if (this.demo) return { outcome: 'ignored', reason: 'the scripted demo path is running (behaviour.turning.demo)' };
    if (this.perchOnly) return { outcome: 'ignored', reason: 'perched on a top too small to stand on: it stays perched' };
    if (!this.durations.has(clip)) return { outcome: 'ignored', reason: `the model does not hold '${clip}'` };
    this.directed = null;
    return this.cutIn(clip, null);
  }

  /** A clip cutting in (an interrupt's, or a pick's). `kind`: the alert's kind (a startle may take its fast edge); null never startles. */
  private cutIn(clip: string, kind: string | null, admittedEvent = false): InterruptResult {
    // Before take-off an alert has priority; after take-off it waits for the reserved move and safe landing.
    if (this.jet?.phase === 'prepare' && !AIRBORNE.has(this.mode)) this.cancelManeuverPreparation();
    const flying = AIRBORNE.has(this.mode);
    const resting = !this.atHome() || this.mode === 'edge';
    const startles = resting && kind !== null && (admittedEvent || !!this.postures?.fastWakeKinds.has(kind));
    if (startles && this.stopFor === null && (this.mode === 'rest' || this.mode === 'fidget')) {
      const fast = this.postures!.fastWake.get(this.posture);
      if (fast) {
        // On a rest loop: no waiting for its seam. The fast edge cuts in now and the reaction plays on its end.
        this.stopFor = clip;
        this.stopFast = true;
        this.route = [];
        return { outcome: 'startled', play: this.startEdge(fast, this.data.behaviour.fades.interrupt, false), reason: `'${fast.clip}' springs it up from ${fast.from}; '${clip}' plays on its end` };
      }
    }
    if (this.mode === 'walk' || flying || resting) {
      if (this.stopFor === null) {
        this.stopFor = clip;
        this.stopFast = startles;
        if (flying) return { outcome: 'queued', reason: this.stopFlight(clip) };
        if (resting) return { outcome: 'queued', reason: this.getUpReason(clip) };
        return { outcome: 'queued', reason: `'${clip}' cuts in at the walk's next seam (${(this.cutTravel(this.walk!.cycle) - this.clock).toFixed(2)} s)` };
      }
      if (this.data.behaviour.interruptQueue === 1 && this.queued === null) {
        this.queued = clip;
        return { outcome: 'queued', reason: `'${clip}' plays after '${this.stopFor}'` };
      }
      const doing = flying ? 'flight is stopping' : resting ? 'companion is getting up' : 'walk is stopping';
      return { outcome: 'dropped', reason: `the ${doing} for '${this.stopFor}'${this.queued ? ` and '${this.queued}' is next` : ''}` };
    }
    if (this.mode === 'interrupt') {
      if (this.data.behaviour.interruptQueue === 1 && this.queued === null) {
        this.queued = clip;
        return { outcome: 'queued', reason: `'${clip}' plays when '${this.current}' ends` };
      }
      return { outcome: 'dropped', reason: `'${this.current}' is playing${this.queued ? ` and '${this.queued}' is next` : ''}` };
    }
    if (this.plan) {
      // A walk that was only planned does not start; the pivot toward it eases back to the facing instead.
      this.plan = null;
      this.takeOffAfterWalk = false; // nor its take-off
      if (this.walk?.settleFacing) this.startTurn(this.restHeading, 'facing');
    }
    const atSeam = this.mode === 'base' ? this.baseTime === 0 : this.currentTime === 0;
    return { outcome: 'playing', play: this.playOnce(clip, 'interrupt', this.data.behaviour.fades.interrupt, atSeam) };
  }

  private playOnce(clip: string, reason: PlayReason, fade: number, atSeam: boolean): Play {
    if (reason === 'interrupt' && this.reactionFade !== null) { fade = this.reactionFade; this.reactionFade = null; }
    this.mode = reason === 'fidget' ? 'fidget' : 'interrupt';
    this.current = clip;
    this.currentTime = 0;
    this.currentDuration = (this.durations.get(clip) ?? 0) / this.vary(clip).speed; // the drawn speed ends it sooner or later
    this.shot(clip);
    return { clip, fade, loop: false, reason, atSeam, at: this.clock };
  }

  private enterBase(): void {
    this.mode = 'base';
    this.current = this.data.baseLoop;
    this.baseTime = 0;
    this.baseRate.set(this.vary(this.data.baseLoop).speed); // entered fresh: its amplitude and first speed
    this.loopSince = this.clock;
    this.gapLeft = this.life ? this.drawGap() : Infinity;
    this.plainSeams = 0;
    this.quietCarry = null;
    this.quietSpent = false;
    if (this.pendingBounds) this.applyBounds(this.pendingBounds);
  }

  /** The quiet look is due: the tempo caps a plain stand, none played in this gap yet, and the stand has run its loops. */
  private quietDue(): boolean {
    const n = this.tempo?.quietLoops;
    if (!n || this.quietSpent || !this.life || this.mode !== 'base' || this.rangeInEffect === 'air') return false;
    return this.plainSeams >= n - 1 && this.quietPool().length > 0;
  }

  /** The quiet looks it holds, weighted as the card's fidgets (1 if not among them), never the one that played last. */
  private quietPool(): Array<{ clip: string; weight: number }> {
    const looks = this.tempo?.quietLooks ?? [];
    const fidgets = this.data.behaviour.fidgets;
    return looks
      .filter((clip) => this.durations.has(clip) && clip !== this.lastOneShot)
      .map((clip) => { const f = fidgets.find((x) => x.clip === clip); return { clip, weight: (f?.weight ?? 1) * this.readsFactor(f?.reads) }; })
      .filter((f) => f.weight > 0);
  }

  private drawQuietLook(): string | null {
    const pool = this.quietPool();
    const total = pool.reduce((s, f) => s + f.weight, 0);
    if (!pool.length || total <= 0) return null;
    let roll = this.random() * total;
    for (const f of pool) { roll -= f.weight; if (roll < 0) return f.clip; }
    return pool[pool.length - 1]!.clip;
  }

  /** The directive, on a base loop seam. Null when it cannot happen here (it is dropped, never retried). */
  private startDirected(): Play | null {
    const d = this.directed!;
    this.directed = null;
    switch (d.kind) {
      case 'clip': return this.durations.has(d.clip) ? this.playOnce(d.clip, 'fidget', this.data.behaviour.fades.fidget, true) : null;
      case 'fly':
        if (!this.flyable) return null;
        if (!this.takeOffClear()) return this.walkOutToFly();
        this.flyWalked = false;
        return this.startTakeOff();
      case 'cruise':
        if (!this.flyable) return null;
        this.cruiseWanted = true;
        if (!this.takeOffClear()) { const play = this.walkOutToFly(d); if (!play && !this.directed) this.cruiseWanted = false; return play; }
        this.flyWalked = false;
        return this.startTakeOff();
      case 'flyTo':
        if (!this.flyable) return null;
        this.flyTarget = { x: d.x, z: d.z, cruise: d.cruise, land: d.land, ...(d.hold ? { hold: true } : {}), phase: 'up' };
        return this.startTakeOff();
      case 'posture': return this.postures && d.to !== this.posture ? this.startRoute(d.to) : null;
      case 'settle': {
        const p = this.postures, s = p?.states.get(d.posture);
        if (!p || !s || d.posture === p.home || this.posture !== p.home) return null;
        this.posture = d.posture;
        this.route = [];
        this.perchOnly = true; // a settle is a landing on a top it cannot stand on
        this.postureUntil = Infinity;
        return this.enterRest(p.fades.rest, 'rest');
      }
      case 'walk':
      case 'walkTo': {
        if (!this.walk) { this.noteWalk('the directed walk is dropped: this companion does not walk'); return null; }
        // Under an energy's tempo, a roam right after a walk is dropped (never the same clip twice in a row): the life draws on.
        if (d.kind === 'walk' && this.tempo && this.lastOneShot === this.walk.clip) { this.noteWalk('the directed walk is dropped: it walked last (the tempo never repeats a clip)'); return null; }
        this.walkRefused = null;
        this.plan = d.kind === 'walk' ? this.planWalk() : this.planWalkTo(d.x, d.z);
        if (!this.plan) {
          // R5-2 (chain r2: a 22.8 s still frame after "'walk_forward' walks"): a refusal is a line, never a silence.
          const why = this.walkRefused ? 'every goal drawn met a solid (the line before)'
            : d.kind === 'walk' ? 'no walk of the drawn distance fits the walk bounds' : `no whole-cycle walk reaches x ${d.x.toFixed(2)}, z ${d.z.toFixed(2)}`;
          this.noteWalk(`the directed walk is dropped: ${why}`);
          return null;
        }
        return this.startTurn(this.plan.heading, 'walk') ? null : this.startWalk();
      }
    }
  }

  /** Whole walk cycles from here toward (x, z): the stage's return scripts walk in to a point. */
  private planWalkTo(x: number, z: number, quiet = false): WalkPlan | null {
    const w = this.walk!, p = this.placement;
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    if (d < 1e-3) return null;
    // Whole cycles end near the point, not on it: take the count that ends inside the walk bounds closest to it (a return
    // walks in to the edge of the bounds), else the one that ends nearest them.
    const n0 = cyclesFor(d, w.speed, w.cycle, w.fades.start, w.fades.stop), ux = dx / d, uz = dz / d, b = w.bounds;
    const outBy = (v: number, [lo, hi]: [number, number]) => Math.max(0, lo - v, v - hi);
    const score = (n: number) => {
      const len = legDistance(w.speed, n, w.cycle, w.fades.start, w.fades.stop), ez = p.z + uz * len;
      // Inside the bounds first, always (a hair past the edge reads as out of frame and strands a return), then nearest the point.
      const out = outBy(p.x + ux * len, roamX(b, ez)) + outBy(ez, b.z);
      return (out > 1e-9 ? 1e6 + out : 0) + Math.abs(len - d);
    };
    // C6: only a count whose way and end are clear of the solids (whole cycles may overshoot a goal set beside one): the
    // nearest of the three, else fewer cycles, else none (it stays, with a note).
    const clearFor = (n: number) => { const len = legDistance(w.speed, n, w.cycle, w.fades.start, w.fades.stop); return !this.walkBlocked(p.x, p.z, p.x + ux * len, p.z + uz * len); };
    const near = [n0 - 1, n0, n0 + 1].filter((n) => n >= 1 && (!this.solids || clearFor(n)));
    let cycles = near.length ? near.reduce((best, n) => (score(n) < score(best) ? n : best)) : 0;
    for (let n = n0 - 2; !cycles && n >= 1; n--) if (clearFor(n)) cycles = n;
    if (!cycles) { if (!quiet) this.noteSolid(`walk: toward x ${x.toFixed(2)}, z ${z.toFixed(2)}, every whole-cycle walk meets a solid; it stays`); return null; }
    return { heading: Math.atan2(dx, dz), cycles };
  }

  // ---- Slice 4: postures ----

  private atHome(): boolean { return !this.postures || this.posture === this.postures.home; }

  /** Seconds until the posture's dwell is up: 0 when it is (within a seam's epsilon), Infinity without postures. */
  private restIn(): number {
    if (!this.postures || !this.life) return Infinity;
    if (this.atHome() && (this.tempo?.rests === false || this.rangeInEffect === 'air')) return Infinity; // no rest drawn from home
    const r = this.postureUntil - this.clock;
    return r <= SEAM_EPS ? 0 : r;
  }

  /** The dwell is up, on a loop seam: move to a drawn posture. Null (and no more dwell) when it has nowhere to go. */
  private leave(): Play | null {
    if (this.perchOnly) { this.postureUntil = Infinity; return null; } // it stays perched until it flies off
    // N11: a life that never rests by itself (rests: false, air only) leaves a directed rest straight for home, never deeper.
    const noRests = this.tempo?.rests === false || this.rangeInEffect === 'air';
    const to = noRests ? this.postures!.home : drawNext(this.postures!, this.posture, this.random, this.avoided);
    const play = to ? this.startRoute(to) : null;
    if (!play) this.postureUntil = Infinity;
    return play;
  }

  /** The first edge toward `to` along the shortest route (the rest wait in `route`); null when there is none. */
  private startRoute(to: string): Play | null {
    const route = routeBetween(this.postures!, this.posture, to);
    if (!route?.length) return null;
    this.route = route.slice(1);
    return this.startEdge(route[0]!);
  }

  private startEdge(e: PostureEdge, fade = this.postures!.fades.edge, atSeam = true): Play {
    this.mode = 'edge';
    this.edge = e;
    this.current = e.clip;
    this.currentTime = 0;
    this.currentDuration = e.seconds / this.vary(e.clip).speed; // an edge varies its speed only (its row refuses amplitude)
    return { clip: e.clip, fade, loop: false, reason: 'edge', atSeam, at: this.clock };
  }

  /** Up for the alert waiting: the posture's fast edge for a startle (when held), else the shortest route home. */
  private getUp(): Play | null {
    const fast = this.stopFast ? this.postures!.fastWake.get(this.posture) : undefined;
    if (fast) { this.route = []; return this.startEdge(fast); }
    return this.startRoute(this.postures!.home);
  }

  /** An edge ended on its destination loop's seam: the next edge, the way back up for an alert, or rest there. */
  private afterEdge(): Play {
    const p = this.postures!;
    this.posture = this.edge!.to;
    this.edge = null;
    if (this.stopFor !== null) {
      // An alert waits: turn back (or carry on) up the shortest way, wherever the route was going.
      this.route = [];
      if (this.posture === p.home) return this.arriveHome();
      const up = this.getUp();
      if (up) return up;
    }
    const next = this.route.shift();
    if (next) return this.startEdge(next);
    if (this.posture === p.home) return this.arriveHome();
    this.postureUntil = this.clock + this.dwellOf(this.posture);
    return this.enterRest(p.fades.rest, 'rest');
  }

  /** Home again: the alert it got up for cuts in on this seam, or it stands, with a fresh dwell. */
  private arriveHome(): Play {
    const p = this.postures!;
    this.postureUntil = this.clock + this.dwellOf(p.home);
    const cut = this.stopFor;
    this.stopFor = null;
    this.stopFast = false;
    if (cut) return this.playOnce(cut, 'interrupt', this.data.behaviour.fades.interrupt, true);
    this.enterBase();
    return { clip: this.current, fade: p.fades.rest, loop: true, reason: 'rest', atSeam: true, at: this.clock };
  }

  /** Rest on the posture's loop (arrived, or back from a rest fidget); the dwell is not redrawn. */
  private enterRest(fade: number, reason: PlayReason): Play {
    const s = this.postures!.states.get(this.posture)!;
    this.mode = 'rest';
    this.current = s.loop;
    this.restTime = 0;
    this.restCycle = s.cycle;
    this.loopSince = this.clock;
    this.gapLeft = this.life && s.fidgets.length ? this.drawGap() : Infinity;
    return { clip: s.loop, fade, loop: true, reason, atSeam: true, at: this.clock };
  }

  /** On a rest loop seam: get up for an alert, move on when the dwell is up, or play a rest fidget. */
  private decideAtRest(): Play | null {
    if (this.perchOnly && this.directed) {
      // Only a flight leaves a top it cannot stand on: straight from the perch (a crossfade into the take-off).
      if (this.directed.kind !== 'flyTo' || !this.flight) { this.directed = null; return null; } // no flight: it stays
      this.perchOnly = false;
      this.posture = this.postures!.home;
      return this.startDirected();
    }
    if (this.directed && this.stopFor === null) {
      const d = this.directed;
      // A posture goes straight there; anything else happens at home, so it gets up first and the directive waits.
      if (d.kind === 'posture') { this.directed = null; return d.to === this.posture ? null : this.startRoute(d.to); }
      const up = this.startRoute(this.postures!.home);
      if (up) return up;
      this.directed = null;
      return null;
    }
    if (this.stopFor !== null) {
      const up = this.getUp();
      if (up) return up;
      this.stopFor = null; // never (a usable posture always has a way home): drop the alert rather than hang
      this.queued = null;
      return null;
    }
    if (this.restIn() <= 0) {
      const play = this.leave();
      if (play) return play;
    }
    if (this.gapLeft <= 0) {
      const clip = this.drawRestFidget();
      if (clip) return this.playOnce(clip, 'fidget', this.data.behaviour.fades.fidget, true);
      this.gapLeft = Math.max(this.drawGap(), NOTHING_DRAWN_S);
    }
    return null;
  }

  /** Weighted draw among the rest posture's own fidgets, never what played last. */
  private drawRestFidget(): string | null {
    const pool = this.postures!.states.get(this.posture)!.fidgets.filter((f) => f.clip !== this.lastOneShot);
    const total = pool.reduce((s, f) => s + f.weight, 0);
    if (!pool.length || total <= 0) return null;
    let roll = this.random() * total;
    for (const f of pool) { roll -= f.weight; if (roll < 0) return f.clip; }
    return pool[pool.length - 1]!.clip;
  }

  private getUpReason(clip: string): string {
    const p = this.postures!, from = this.edge?.to ?? this.posture;
    if (from === p.home) return `'${clip}' cuts in once '${this.edge!.clip}' has brought it up`;
    const route = routeBetween(p, from, p.home) ?? [];
    return `'${clip}' cuts in once it gets up (${from} → ${p.home}: ${route.map((e) => e.clip).join(' + ')})`;
  }

  private advanceRest(s: number): void {
    this.advance(s);
    this.restTime = (this.restTime + s) % this.restCycle;
  }

  /**
   * A turn clip just ended: take its declared yaw into the heading, and shift the placement by the pivot's swing so the
   * root bone (which turned in place under the clip) stays where it is. Returns the radians taken over (0: no turn clip).
   */
  private absorbTurn(): number {
    const deg = this.data.turns?.[this.current];
    if (!deg) return 0;
    const h = this.headingAt(this.clock), d = (deg * Math.PI) / 180;
    if (this.pivot) {
      const a = headingOffset(this.pivot, h), b = headingOffset(this.pivot, h + d);
      this.shift = { x: this.shift.x + a.x - b.x, z: this.shift.z + a.z - b.z };
    }
    this.heading0 = h + d;
    this.turn = null;
    return d;
  }

  private advance(s: number): void { this.clock += s; }

  private advanceBase(s: number): void {
    this.advance(s);
    let left = s;
    // Each seam crossed draws the next cycle's speed, exactly at the seam (the rate eases from there).
    for (let guard = 0; guard < 8 && this.baseTime + this.baseRate.clipIn(left) >= this.baseDuration - 1e-12; guard++) {
      const w = this.baseRate.wallFor(this.baseDuration - this.baseTime);
      this.baseRate.advance(w);
      left -= w;
      this.baseTime = 0;
      this.plainSeams++;
      this.baseRate.retarget(this.vary(this.data.baseLoop).speed);
    }
    this.baseTime = (this.baseTime + this.baseRate.advance(Math.max(0, left))) % this.baseDuration;
  }

  /** Draw a clip's speed and amplitude inside its row (no draw, and no random number, where a knob is not varied). */
  /** Draw a loop's next speed inside its row, keeping the amplitude drawn on entry (no random number without a row). */
  private varySpeed(clip: string): number {
    const v = this.variation?.(clip);
    if (!v) return 1;
    const [lo, hi] = v.speed;
    const speed = hi > lo ? lo + (hi - lo) * this.random() : lo;
    this.drawn.set(clip, { speed, amplitude: this.drawn.get(clip)?.amplitude ?? 1 });
    return speed;
  }

  private vary(clip: string): { speed: number; amplitude: number } {
    const v = this.variation?.(clip);
    const pick = ([lo, hi]: [number, number]) => (hi > lo ? lo + (hi - lo) * this.random() : lo);
    const d = v ? { speed: pick(v.speed), amplitude: pick(v.amplitude) } : { speed: 1, amplitude: 1 };
    this.drawn.set(clip, d);
    return d;
  }

  /** A behaviour started: it is the last one-shot, and the newest of the recent ones. */
  private shot(clip: string): void {
    this.lastOneShot = clip;
    this.recent.push(clip);
    if (this.recent.length > RECENT_KEPT) this.recent.shift();
  }

  private drawGap(): number {
    const t = this.tempo;
    if (t?.backToBack && this.random() < t.backToBack) return 0;
    return this.drawRange(t?.gapSeconds ?? this.data.behaviour.gapSeconds);
  }

  /** A posture's dwell, drawn (the tempo scales home's and the rest postures' separately). */
  private dwellOf(posture: string): number {
    const p = this.postures!, t = this.tempo;
    const d = this.drawRange(p.states.get(posture)!.dwell);
    if (!t) return d;
    return d * ((posture === p.home ? t.homeDwellScale : t.restDwellScale) ?? 1);
  }

  private drawRange([min, max]: [number, number]): number {
    return min + (max - min) * this.random();
  }

  /** Weighted draw among held fidgets, "walk somewhere" and "fly somewhere", never what played last. Null when nothing is eligible. */
  private draw(): Choice | null {
    // Air only: flights (and a walk back into the landing area when it is outside it); no fidgets.
    const air = this.rangeInEffect === 'air', fly = this.flyable, t = this.tempo;
    const noTakeOff = fly ? this.noTakeOffHere() : null, canFly = !!fly && noTakeOff === null;
    if (fly) this.sayTakeOff(noTakeOff);
    // Not from here, but it walks: a drawn flight walks to a clear take-off spot first (never silently out of the pool).
    // Right after a walk too when that walk parked it outside the landing area (R5-3, chain r2 and Hyper r5 at x 1.98):
    // the walk back in is the flight's own way, not a roam twice in a row, so it never waits out a fidget first.
    const outside = !!fly && !inArea(this.placement, flatSafe(fly.landBounds));
    const flyByWalk = !!fly && !canFly && !!this.walk && (this.lastOneShot !== this.walk.clip || outside);
    const pool: Array<{ choice: Choice; weight: number }> = air ? [] : this.data.behaviour.fidgets
      .filter((f) => this.durations.has(f.clip) && f.clip !== this.lastOneShot && this.turnKeepsFacing(f.clip))
      .map((f) => ({ choice: { kind: 'fidget', clip: f.clip }, weight: f.weight * this.readsFactor(f.reads) }));
    if (this.walk && this.lastOneShot !== this.walk.clip && (!air || !canFly)) pool.push({ choice: { kind: 'walk' }, weight: this.walk.weight * (t?.walkWeight ?? 1) });
    // A take-off only where the wings fit: the landing area (the walk may reach wider, by the standing body alone). Air
    // only takes off again at once (it never stands between flights by choice).
    if (fly && (canFly || flyByWalk) && (air || this.lastOneShot !== fly.clips.takeOff)) pool.push({ choice: { kind: 'fly' }, weight: fly.weight * (t?.flightWeight ?? 1) });
    const n = t?.avoidRecent ?? 0;
    const avoid = new Set(n > 0 ? this.recent.slice(-n) : []);
    const clipOf = (c: Choice) => (c.kind === 'fidget' ? c.clip : c.kind === 'walk' ? this.walk?.clip : fly?.clips.takeOff);
    const fresh = avoid.size ? pool.filter((f) => !avoid.has(clipOf(f.choice) ?? '')) : pool;
    const use = fresh.length ? fresh : pool;
    const total = use.reduce((s, f) => s + f.weight, 0);
    if (!use.length || total <= 0) return null;
    let roll = this.random() * total;
    for (const f of use) {
      roll -= f.weight;
      if (roll < 0) return f.choice;
    }
    return use[use.length - 1]!.choice;
  }

  /**
   * A turn clip may be drawn only when it leaves the companion within 90 deg of its rest facing (it never shows the
   * viewer its back); the other turn brings it round. Any other clip: always.
   */
  /** Item 12: a fidget the heading hides (seen head-on, from behind, or not in profile) is drawn READS_HIDDEN_WEIGHT as often. */
  private readsFactor(reads: FidgetReads | undefined): number {
    if (!reads || reads === 'any') return 1;
    const h = this.headingAt(this.clock);
    const seen = reads === 'front' ? Math.cos(h) >= READS_CONE_COS : Math.abs(Math.sin(h)) >= READS_PROFILE_SIN;
    return seen ? 1 : READS_HIDDEN_WEIGHT;
  }

  private turnKeepsFacing(clip: string): boolean {
    const deg = this.data.turns?.[clip];
    if (!deg) return true;
    const after = this.headingAt(this.clock) + (deg * Math.PI) / 180;
    return Math.abs(turnBetween(this.restHeading, after)) <= MAX_TURN_OFF_REST + 1e-6;
  }

  /** A target inside the bounds: a drawn distance in a drawn direction, rounded to whole walk cycles. Null if none fits. */
  /**
   * A target inside the bounds: a drawn length (whole walk cycles) to a drawn depth inside the bounds, across the stage to
   * the side with room (either, drawn, when both have it); so a flat stage (depth [0, 0]: the desktop, a ledge) still
   * walks. Null if none fits.
   */
  private planWalk(): WalkPlan | null {
    const w = this.walk!;
    const { x, z } = this.placement;
    let refused: string | null = null, shortest = false;
    const plan = ((): WalkPlan | null => {
      for (let attempt = 0; attempt < 16; attempt++) {
        const range = this.tempo?.walkDistance ?? w.distance;
        const want = range[0] + (range[1] - range[0]) * this.random();
        const cycles = cyclesFor(want, w.speed, w.cycle, w.fades.start, w.fades.stop);
        const d = legDistance(w.speed, cycles, w.cycle, w.fades.start, w.fades.stop);
        // The depth drawn inside the bounds, then pulled toward where it stands (a walk reads as travel across the stage);
        // standing outside the bounds' depth (a flat stage after a landing), the whole way back in.
        const drawn = w.bounds.z[0] + (w.bounds.z[1] - w.bounds.z[0]) * this.random() - z;
        const dz = z >= w.bounds.z[0] && z <= w.bounds.z[1] ? drawn * WALK_DEPTH_SHARE : drawn;
        if (Math.abs(dz) > d) continue;
        const across = Math.sqrt(d * d - dz * dz), drawnSide = this.random() < 0.5 ? 1 : -1;
        // Outside the landing area (a walk past its edge), the side back toward it first: it never strands itself where
        // it cannot take off (round 3: Lively parked past x 1.47 u beside the trunk and never flew again).
        const lb = this.flyable?.landBounds, first = lb && (x < lb.x[0] || x > lb.x[1]) ? (x > lb.x[1] ? -1 : 1) : drawnSide;
        for (const side of [first, -first]) {
          const tx = x + side * across, tz = z + dz;
          if (!inRoam(w.bounds, tx, tz)) continue;
          const why = this.walkBlocked(x, z, tx, tz);
          if (why) { refused ??= `walk: a goal at x ${tx.toFixed(2)}, z ${tz.toFixed(2)} ${why}`; continue; }
          return { heading: Math.atan2(side * across, dz), cycles };
        }
      }
      // R7-3 (round 8): no drawn distance has room; before giving up, the shortest whole-cycle walk (one cycle), across
      // the stage first, then toward and away from the camera.
      const d1 = legDistance(w.speed, 1, w.cycle, w.fades.start, w.fades.stop);
      for (const heading of SHORT_WALK_HEADINGS) {
        const tx = x + Math.sin(heading) * d1, tz = z + Math.cos(heading) * d1;
        if (!inRoam(w.bounds, tx, tz) || this.walkBlocked(x, z, tx, tz)) continue;
        shortest = true;
        return { heading, cycles: 1 };
      }
      return null;
    })();
    if (refused) this.noteSolid(plan ? `${refused}; ${shortest ? 'the shortest whole-cycle walk instead (one cycle)' : 'another goal drawn'}` : `${refused}; no clear goal, it stays`);
    this.walkRefused = refused;
    return plan;
  }

  private startWalk(): Play {
    const w = this.walk!, plan = this.plan!;
    this.plan = null;
    this.startTravel(plan.heading, w.speed, w.fades.start, plan.cycles * w.cycle, w.fades.stop);
    if (w.blend?.easeTravel) this.travel!.ease = true; // round 6 rank 2: translation on the push, eased onto the stop
    this.walkTravel = this.travel;
    this.mode = 'walk';
    this.current = w.clip;
    this.shot(w.clip);
    return { clip: w.clip, fade: w.fades.start, loop: true, reason: 'walk', atSeam: true, at: this.clock };
  }

  /** Straight travel from where it is now, along `heading` (which it already faces). */
  private startTravel(heading: number, speed: number, fadeIn: number, seconds: number, fadeOut: number): void {
    const { x, z } = this.placement;
    this.shift = { x: 0, z: 0 }; // the travel starts from where it is, the shift included
    this.heading0 = this.headingAt(this.clock);
    this.turn = null;
    this.travel = { x0: x, z0: z, dx: Math.sin(heading), dz: Math.cos(heading), speed, start: this.clock, fadeIn, end: this.clock + seconds, fadeOut };
  }

  /**
   * Round 9 (review r8): a hover-carried travel (a drift, a glide) to `to` that needs a turn of BANK_MIN_RADIANS or more
   * starts with that turn, as a banked curve (bank.ts): after the air lead-in (the head and chest choose first) the speed
   * eases up as the heading comes round and the path follows the heading, then runs straight to `to`. The curve is
   * checked against the flight bounds and the solids at `alts`: it never goes farther outside the bounds than where it
   * starts (a take-off from the face-cam top starts outside them, beyond the flight area, and glides in), and it meets no
   * solid. False when no banked curve serves (a small turn, a curve that would leave the bounds or meet a solid, or one
   * that would overshoot): the caller turns first, as before.
   */
  private startBanked(to: { x: number; z: number }, speed: number, fadeOut: number, alts: readonly number[]): boolean {
    const f = this.flight!, s = this.solids, p = this.placement, b0 = f.bounds;
    const outside = (q: { x: number; z: number }) => Math.max(0, b0.x[0] - q.x, q.x - b0.x[1]) + Math.max(0, b0.z[0] - q.z, q.z - b0.z[1]);
    const start0 = outside(p);
    const plan = planBank({
      at: { x: p.x, z: p.z }, heading: this.headingAt(this.clock), to, speed, fadeOut, rate: (f.turnDegPerSecond * Math.PI) / 180, minSeconds: f.fades.fly,
      inBounds: (q) => outside(q) <= start0 + 1e-9,
      clear: (a, b, turning) => !s || alts.every((y) => !(turning ? s.airTurning(a.x, a.z, y, b.x, b.z, y) : s.airPath(a.x, a.z, y, b.x, b.z, y))),
    });
    if (!('bend' in plan)) { this.noteFlight(`no banked curve: ${plan.why}; it turns first`); return false; }
    // Round 10: a constrained route flies the nearest shape that fits (bank.ts SHAPES), and says which and why.
    if (plan.instead) this.noteFlight(`banked curve on a constrained route: the course leads the heading over ${Math.round(plan.lead * 100)}% of the turn, at ${Math.round((plan.speed / speed) * 100)}% of the leg's speed (${plan.instead})`);
    const start = this.clock + (this.data.behaviour.turning?.air?.leadInSeconds ?? 0), b = plan.bend;
    this.shift = { x: 0, z: 0 }; // the travel starts from where it is, the shift included
    this.heading0 = b.from;
    this.turn = { from: b.from, to: b.from + b.delta, start, duration: b.duration };
    const degrees = (b.delta * 180) / Math.PI;
    this.turnNotes.push({ degrees: Math.round(degrees * 10) / 10, seconds: Math.round(b.duration * 100) / 100, why: 'bank' });
    this.travel = { x0: p.x, z0: p.z, dx: plan.dx, dz: plan.dz, speed: plan.speed, start, fadeIn: b.duration, ease: true, end: start + plan.seconds, fadeOut: plan.fadeOut, bend: b };
    return true;
  }

  /** The turn to `heading` is big enough that a travel after it is flown as a banked curve (it never turns first). */
  private banks(heading: number): boolean { return Math.abs(turnBetween(this.headingAt(this.clock), heading)) >= BANK_MIN_RADIANS; }

  /** Cut the travel at its locomotion loop's next cycle seam (at least one cycle in, after `lead` s of edge); returns that time. */
  private cutTravel(cycle: number, lead = 0): number {
    const t = this.travel!;
    const cycles = Math.max(1, Math.ceil((this.clock - t.start - lead) / cycle - SEAM_EPS));
    t.end = Math.min(t.end, t.start + lead + cycles * cycle);
    return t.end;
  }

  /** The scripted demo path: on the base seam, the walk loop starts and the body steers along the path for ever. */
  private startDemo(): Play {
    const w = this.walk!, d = this.demo!, { x, z } = this.placement;
    this.steer = new PathSteer(d.path, d.steering, w.speed, w.fades.start, { x, z, heading: this.headingAt(this.clock) });
    this.turn = null;
    this.mode = 'demo';
    this.current = w.clip;
    return { clip: w.clip, fade: w.fades.start, loop: true, reason: 'demo', atSeam: true, at: this.clock };
  }

  // ---- Slice 3: the air ----

  private startTakeOff(): Play {
    const f = this.flight!;
    this.mode = 'takeoff';
    this.current = f.clips.takeOff;
    this.currentTime = 0;
    this.currentDuration = f.takeOffSeconds;
    this.shot(f.clips.takeOff); // never two flights in a row
    this.flightTravelled = false;
    this.homeNow = false;
    this.climb = null;
    this.alt0 = 0;
    return { clip: f.clips.takeOff, fade: f.fades.takeOff, loop: false, reason: 'takeoff', atSeam: true, at: this.clock };
  }

  /** take_off ends on hover's seam: hover, or (stopped for an interrupt before it got going) land at once. */
  private afterTakeOff(): Play {
    const homeNow = this.homeNow;
    this.homeNow = false;
    if (this.flyTarget || this.jet) { this.airUntil = Infinity; return this.enterHover(); }
    this.airUntil = homeNow ? this.clock : this.clock + this.drawRange(this.tempo?.airSeconds ?? this.flight!.airSeconds);
    if (homeNow) this.flightTravelled = true;
    return this.landReady() ? this.startLand() : this.enterHover();
  }

  private enterHover(): Play {
    const f = this.flight!;
    this.mode = 'hover';
    this.current = f.clips.hover;
    this.hoverTime = 0;
    this.hoverRate.set(this.vary(f.clips.hover).speed); // entered fresh: its amplitude and first speed
    this.hoverSince = this.clock;
    this.dwellLeft = this.flyTarget || this.homeward() ? 0 : this.drawRange(this.tempo?.hoverSeconds ?? f.hoverSeconds);
    this.descendIfHome();
    this.preplanLeg();
    return { clip: f.clips.hover, fade: f.fades.hover, loop: true, reason: 'hover', atSeam: true, at: this.clock };
  }

  /**
   * H-F6: when the hover's dwell ends inside this cycle, the next leg is planned now and its air turn eases during the
   * cycle, so the cruise starts on the first seam (before: the decision at that seam, the turn, the cruise a cycle later:
   * a whole hover loop in place per leg). Only a cruise leg, only on the life's own flight; landing waits for its seam.
   */
  private preplanLeg(): void {
    if (this.jet) return;
    const f = this.flight!;
    if (!f.cruise || this.flyTarget || this.leg || this.driftPlan || this.homeward()) return;
    if (this.dwellLeft > this.hoverRate.wallFor(f.hoverCycle)) return; // a longer dwell decides on a later seam, as before
    // From where the body comes to rest (a cruise's ramp-out still carries it as the hover begins) at its climb's height.
    const t = this.travel, end = t ? travelAt(t, t.end + t.fadeOut) : null, p = this.placement;
    const pos: AirPos = { x: end ? end.x + this.shift.x : p.x, z: end ? end.z + this.shift.z : p.z, y: this.climb ? this.climb.to : this.altitude() };
    const leg = planLeg(this.legRanged(f), pos, this.random, this.legOk(pos));
    if (!leg || this.overrunsStep(pos.y, pos.y, leg)) return;
    this.leg = leg;
    this.startTurn(leg.heading, 'air', 0, f.turnDegPerSecond);
  }

  /** At a hover seam: fly the planned leg, head home, descend, land, or draw the next leg or climb. Never idle. */
  private decideInAir(): Play | null {
    if (this.flyTarget) return this.flyStep();
    this.drifting = false;
    const f = this.flight!;
    // A cruise across asked: planned before any leg the hover began with (it replaces that leg).
    if (this.cruiseWanted) this.leg = null;
    if (this.leg) return this.startFly();
    if (this.driftPlan) { if (this.cruiseFromY !== null && this.climbing) return null; return this.startDrift(); } // a cruise's drift: at its height
    const pos = this.airPos();
    if (this.cruiseLeg) {
      // At the cruise's start, at its height first (the climb in place its search checked), then the leg.
      if (this.cruiseFromY !== null && (this.climbing || Math.abs(pos.y - this.cruiseFromY) > CRUISE_HEIGHT_EPS)) {
        if (!this.climbing) this.startClimb(this.cruiseFromY);
        return null;
      }
      const leg = this.cruiseLeg;
      this.cruiseLeg = null;
      this.cruiseFromY = null;
      return this.planFly(leg);
    }
    if (this.cruiseWanted) {
      this.cruiseWanted = false;
      const across = cruiseAcross(f, pos, (s) => this.legOk(s));
      if (across.leg) {
        this.noteFlight(`cruises across: ${across.leg.cycles} cruise cycle(s) with '${f.authoredEdges.in!.clip}' and '${f.authoredEdges.out!.clip}' whole, then down${across.start ? ` (it drifts to x ${across.start.x.toFixed(2)}, z ${across.start.z.toFixed(2)} first)` : ''}`);
        this.airUntil = this.clock; // the leg, then home (it ends in the landing area)
        this.flightTravelled = true;
        if (!across.start) return this.planFly(across.leg);
        // The drift to the cruise's start (holding the start's height), then the leg on the hover seam after it. A start
        // right where it hovers is a climb in place only: the leg on the hover seam after it.
        const dx = across.start.x - pos.x, dz = across.start.z - pos.z;
        this.cruiseFromY = across.start.y;
        // Right where it hovers: it climbs and turns to the leg at once (head-led, as a glide), and the leg leaves on the seam after.
        // Round 11: a big turn waits for the leg (planFly carries it into the in-edge).
        if (Math.hypot(dx, dz) <= CRUISE_HERE) { this.leg = null; this.cruiseLeg = across.leg; this.startClimb(across.start.y); if (!this.banks(across.leg.heading)) this.startTurn(across.leg.heading, 'air', 0, f.turnDegPerSecond); return null; }
        this.driftPlan = { heading: Math.atan2(dx, dz), distance: Math.hypot(dx, dz), hold: true };
        this.leg = null;
        this.cruiseLeg = across.leg;
        if (Math.abs(across.start.y - pos.y) > ALT_EPS) { this.startClimb(across.start.y); return null; } // the climb first (the hover seam waits), then the drift
        return this.turnToDrift();
      }
      this.noteFlight(`cruise: ${across.why}; it flies as it would`);
    }
    if (this.homeward()) {
      // Hover only never moved across the floor: it lands where it took off, wherever that was.
      if (this.landsHere(pos)) {
        if (Math.abs(pos.y) > ALT_EPS) { this.startClimb(0); return null; }
        return this.startLand();
      }
      if (this.solids && (inArea(pos, f.landBounds) || !f.cruise)) {
        // Over the landing area, but a solid is under it (or hides the spot): drift to the nearest clear landing first.
        const blocker = this.solids.column(pos.x, pos.z, pos.y) ?? this.solids.hiddenStanding(pos.x, pos.z);
        const spot = this.landingSpot(pos);
        if (spot) {
          const dx = spot.x - pos.x, dz = spot.z - pos.z;
          this.noteSolid(`land: the spot at x ${pos.x.toFixed(2)}, z ${pos.z.toFixed(2)} is blocked by '${blocker?.id}'; it drifts to x ${spot.x.toFixed(2)}, z ${spot.z.toFixed(2)}`);
          this.driftPlan = { heading: Math.atan2(dx, dz), distance: Math.hypot(dx, dz), hold: true, land: true };
          return this.turnToDrift();
        }
        // Round 10b (navigator/solids seed 4: it had come down beside a low rock, and from there every way to a landing
        // met it): a clear landing reachable from a height above, the climb to it in place clear, is climbed to first;
        // the next decision drifts to it from there. Never the fallback below a height that has one.
        const above = this.landingHeightAbove(pos);
        if (above !== null) {
          this.noteSolid(`land: no clear landing from this height (by '${blocker?.id}'); it climbs to ${above.toFixed(2)} u, where one is`);
          this.startClimb(above);
          return null;
        }
        // No clear landing anywhere in the landing area: the world leaves it no room, so it comes down here (said once).
        this.noteSolid(`land: no clear landing in the landing area; it lands at x ${pos.x.toFixed(2)}, z ${pos.z.toFixed(2)} by '${blocker?.id}'`);
        if (Math.abs(pos.y) > ALT_EPS) { this.startClimb(0); return null; }
        return this.startLand();
      }
      const home = homeLeg(f, pos, this.homeOk(pos));
      if (home) return this.planFly(home);
      // Not reachable in whole cycles from here (resolveFlight's landing-area check rules this out): wander on, retry.
    }
    this.legRefused = null;
    this.legBlocker = null;
    const leg = f.cruise ? planLeg(this.legRanged(f), pos, this.random, this.legOk(pos)) : null;
    if (leg && !this.overrunsStep(pos.y, pos.y, leg)) return this.planFly(leg);
    const over = f.cruise ? this.legOverLow(pos, f) : null;
    if (over) { this.leg = over; this.startTurn(over.heading, 'air', 0, f.turnDegPerSecond); return null; } // the climb, the turn, then the leg on a seam
    // Lively N1: a flight that flies no leg says why (once per change), and drifts or hovers instead.
    if (f.cruise) this.noteFlight(`no leg from here: ${this.legRefused ?? 'none of the drawn lengths fits the flight bounds from here'}`);
    // No cruise leg fits from here (or it flies hover only): it drifts across in the hover, never hanging in place.
    const drift = this.planDrift(pos);
    // The same for a drift (round 8): with a script step too near for any travel, the flight comes down for it (homeward,
    // a drift is its way home and stands).
    if (drift && !this.homeward() && this.stepAt !== null && this.clock + this.driftCost(pos.y, drift) > this.stepAt + SEAM_EPS) {
      this.noteFlight(`no travel before the script's next step in ${Math.max(0, this.stepAt! - this.clock).toFixed(1)} s: it comes down for it`);
      this.flightTravelled = true;
      this.airUntil = Math.min(this.airUntil, this.clock);
      return this.decideInAir();
    }
    if (drift?.climbTo !== undefined) {
      // Over a low solid: climb in place first (the hover seam waits for it), then the drift keeps that height.
      this.startClimb(drift.climbTo);
      this.driftPlan = { heading: drift.heading, distance: drift.distance, hold: true };
      if (!this.banks(drift.heading)) this.startTurn(drift.heading, 'air', 0, f.turnDegPerSecond); // a big turn banks with the drift
      return null;
    }
    if (drift) {
      this.driftPlan = drift;
      return this.turnToDrift();
    }
    // Nowhere to go from here: its air time stands (it comes down at this decision when the time is up).
    if (!this.flightTravelled && this.clock >= this.airUntil - SEAM_EPS) { this.flightTravelled = true; return this.decideInAir(); }
    const to = drawOffset(f, this.random);
    this.startClimb(this.solids?.airPath(pos.x, pos.z, pos.y, pos.x, pos.z, to) ? pos.y : to); // a solid overhead: it holds its height
    this.dwellLeft = this.drawRange(this.tempo?.hoverSeconds ?? f.hoverSeconds);
    return null;
  }

  /**
   * A drift: a drawn leg distance (`legDistance`) across the stage (along x, keeping its depth) to the side with room in
   * the landing area, so it can come down wherever the drift ends. Null when neither side has room.
   */
  private planDrift(from: AirPos): { heading: number; distance: number; climbTo?: number } | null {
    const f = this.flight!, [lo, hi] = this.legRange;
    let refused: string | null = null;
    // A refused drift draws again (N10): another distance, another side, up to DRIFT_TRIES. A drift may end over a low
    // solid (savanna's rock steps): coming down from there is a landing approach first (decideInAir).
    for (let attempt = 0; attempt < DRIFT_TRIES; attempt++) {
      const d = lo + (hi - lo) * this.random(), first = this.random() < 0.5 ? 1 : -1;
      for (const side of [first, -first]) {
        const tx = from.x + side * d;
        if (!inArea({ x: tx, z: from.z }, f.landBounds)) continue;
        if (!this.solids) return { heading: Math.atan2(side, 0), distance: d };
        const alt = this.clearDriftAlt(from, tx, from.z);
        if (alt === null) { refused ??= `drift: x ${tx.toFixed(2)} is blocked at every height in the flight's bounds`; continue; }
        return { heading: Math.atan2(side, 0), distance: d, ...(alt > from.y + ALT_EPS ? { climbTo: alt } : {}) };
      }
    }
    if (refused) this.noteSolid(`${refused}; no clear drift drawn`);
    return null;
  }

  /**
   * N10: the lowest height from its own up to the flight's top where a drift to (tx, tz) is clear: the climb in place, the
   * way across and the end, in view (a low solid, a rock step, is climbed over; the hover pose's paws hang below the
   * lift). Null when none in the bounds.
   */
  private clearDriftAlt(from: AirPos, tx: number, tz: number): number | null {
    const s = this.solids!, [, top] = offsetRange(this.flight!);
    for (let alt = from.y; alt <= top + 1e-9; alt += DRIFT_CLIMB_STEP) {
      if (s.airPath(from.x, from.z, from.y, from.x, from.z, alt) || s.airPath(from.x, from.z, alt, tx, tz, alt)) continue;
      if (s.hovering(tx, tz, alt) || s.hiddenHovering(tx, tz, alt)) continue;
      return alt;
    }
    return null;
  }


  /** Turn to the planned drift and fly it: a big turn banks into it (startDrift flies the curve); a small one turns first, as before. */
  private turnToDrift(): null {
    const h = this.driftPlan!.heading;
    return this.banks(h) || !this.startTurn(h, 'air', 0, this.flight!.turnDegPerSecond) ? this.startDrift() : null;
  }

  /** The drift itself: the hover clip carried across at the drift speed, a climb to a drawn height on the way, slowing to the
   *  hover over the arrival. No clip changes (the hover loops on). */
  private startDrift(): null {
    const f = this.flight!, plan = this.driftPlan!;
    this.driftPlan = null;
    if (this.solids) {
      // The height may have eased since the plan (a dwell's descent while it turned): re-checked from where it is now.
      const here = this.airPos(), ex = here.x + Math.sin(plan.heading) * plan.distance, ez = here.z + Math.cos(plan.heading) * plan.distance;
      const alt = this.clearDriftAlt(here, ex, ez);
      if (alt === null) { this.noteSolid(`drift: to x ${ex.toFixed(2)} is blocked from here now; it stays`); return null; }
      if (alt > here.y + ALT_EPS) { this.startClimb(alt); this.driftPlan = { ...plan, hold: true }; return null; }
    }
    const speed = this.driftSpeed, arrive = f.arriveSeconds ?? f.fades.fly, p = this.placement;
    const ex = p.x + Math.sin(plan.heading) * plan.distance, ez = p.z + Math.cos(plan.heading) * plan.distance;
    // Round 9: a big turn is flown with the drift, as a banked curve; a small one (or a curve that does not fit) is
    // turned first, as before, and the drift starts on the hover seam after it (callers no longer turn first).
    const turning = Math.abs(turnBetween(this.headingAt(this.clock), plan.heading)) > 1e-4;
    const banked = turning && this.banks(plan.heading) && this.startBanked({ x: ex, z: ez }, speed, arrive, [this.altitude()]);
    if (turning && !banked) { this.driftPlan = plan; this.startTurn(plan.heading, 'air', 0, f.turnDegPerSecond); return null; }
    let seconds = Math.max(f.fades.fly, plan.distance / speed + f.fades.fly / 2 - arrive / 2);
    if (banked) seconds = this.travel!.end - this.clock;
    else this.startTravel(plan.heading, speed, f.fades.fly, seconds, arrive);
    this.flightTravelled = true;
    this.noteLeg('drift', plan.distance, seconds + this.travel!.fadeOut);
    const from = this.altitude();
    // The drawn height, unless the way there at it meets a solid (or it holds its height for a landing): then it keeps its own.
    const drawn = plan.hold ? from : drawOffset(f, this.random);
    const to = this.solids?.airPath(p.x, p.z, from, ex, ez, drawn) || this.solids?.hovering(ex, ez, drawn) ? from : drawn;
    this.climb = { from, to, start: this.clock, duration: seconds + this.travel!.fadeOut }; // it ends with the travel (round 10: a slower curve brakes sooner)
    this.drifting = true;
    return null;
  }

  /** C5: the life's leg distance, the energy's or the card's. */
  private get legRange(): [number, number] { return this.tempo?.legDistance ?? this.flight!.legDistance; }
  /** The flight with the energy's leg distance (C5), for the leg planner. */
  private legRanged(f: Flight): Flight { return this.tempo?.legDistance ? { ...f, legDistance: this.tempo.legDistance } : f; }

  /** How fast the hover clip is carried across (a drift, a glide): the cruise speed, else twice the walk's. */
  private get driftSpeed(): number { return this.flight?.cruise?.speed ?? (this.walkBase ? this.walkBase.speed * DRIFT_PER_WALK_SPEED : 0.5); }

  /**
   * Face the leg and fly it. Round 11 (review r10, the cruise entries): a turn of BANK_MIN_RADIANS or more is carried into
   * the in-edge (bank.ts planCruiseEntry), the leg flown from this seam; where that does not fit (or the turn is small) it
   * turns in the air first (eased, on hover), as before, and the cruise starts on the hover seam after it.
   */
  private planFly(leg: FlyLeg): Play | null {
    this.leg = leg;
    if (this.banks(leg.heading)) {
      this.legEntry = this.cruiseEntry(leg);
      if (this.legEntry) return this.startFly();
    }
    return this.startTurn(leg.heading, 'air', 0, this.flight!.turnDegPerSecond) ? null : this.startFly();
  }

  /** The cruise entry for `leg` from where it hovers (checked against the flight bounds and the solids), or null: it turns first, and says why. */
  private cruiseEntry(leg: FlyLeg): CruiseEntryPlan | null {
    const f = this.flight!, c = f.cruise!, edges = leg.edges ?? f.edges, shape = legOf(f, c.speed, c.cycle, edges), p = this.placement, s = this.solids, b0 = f.bounds;
    const d = shape.distance(leg.cycles), alts = [this.altitude(), leg.alt];
    // As a banked curve (startBanked): never farther outside the bounds than where it starts, and clear of every solid.
    const outside = (q: { x: number; z: number }) => Math.max(0, b0.x[0] - q.x, q.x - b0.x[1]) + Math.max(0, b0.z[0] - q.z, q.z - b0.z[1]);
    const start0 = outside(p), to = { x: p.x + Math.sin(leg.heading) * d, z: p.z + Math.cos(leg.heading) * d }, land = inArea(to, f.landBounds);
    const plan = planCruiseEntry({
      at: { x: p.x, z: p.z }, heading: this.headingAt(this.clock), to,
      speed: c.speed, rampIn: shape.rampIn, seconds: shape.lead + leg.cycles * c.cycle, rampOut: shape.rampOut, rate: (f.turnDegPerSecond * Math.PI) / 180,
      inBounds: (q) => outside(q) <= start0 + 1e-9,
      clear: (a, b, turning) => !s || alts.every((y) => !(turning ? s.airTurning(a.x, a.z, y, b.x, b.z, y) : s.airPath(a.x, a.z, y, b.x, b.z, y))),
      // An end short of the planned one: the planner's checks of an end (in the bounds; in the landing area when the
      // planned end was, a cruise across or home; hovering there clear and in view).
      endOk: (q) => inArea(q, b0) && (!land || inArea(q, f.landBounds)) && (!s || (!s.hovering(q.x, q.z, leg.alt) && !s.hiddenHovering(q.x, q.z, leg.alt))),
    });
    if ('bend' in plan) {
      const off = Math.hypot(plan.end.x - to.x, plan.end.z - to.z);
      this.noteFlight(`cruise entry: the ${Math.round(Math.abs(plan.bend.delta) * 180 / Math.PI)} deg turn is carried into the in-edge${plan.lead < 1 ? `, the course leading the heading over ${Math.round(plan.lead * 100)}% of the turn` : ''}; the leg ends ${off.toFixed(2)} u from its plan`);
      return plan;
    }
    this.noteFlight(`no banked cruise entry: ${plan.why}; it turns first`);
    return null;
  }
  /** Round 11: the cruise entry planned for the leg about to fly (planFly), taken by startFly. */
  private legEntry: CruiseEntryPlan | null = null;

  private startFly(): Play {
    const f = this.flight!, c = f.cruise!, leg = this.leg!, edges = leg.edges ?? f.edges, shape = legOf(f, c.speed, c.cycle, edges), edgeIn = edges.in;
    this.legEdges = edges;
    this.legLead = shape.lead;
    this.leg = null;
    // With an in-edge the travel ramps up over the edge, then the cruise runs whole cycles; with an out-edge it ramps down over it.
    const seconds = shape.lead + leg.cycles * c.cycle;
    const entry = this.legEntry;
    this.legEntry = null;
    if (entry) {
      // Round 11: the turn is flown with the edge: the travel keeps the leg's own time and ramps (the edges whole), its
      // start a curve along the heading as it comes round, then straight on to the leg's planned end.
      const p = this.placement, b = entry.bend;
      this.shift = { x: 0, z: 0 };
      this.heading0 = b.from;
      this.turn = { from: b.from, to: b.from + b.delta, start: this.clock, duration: b.duration };
      this.turnNotes.push({ degrees: Math.round(((b.delta * 180) / Math.PI) * 10) / 10, seconds: Math.round(b.duration * 100) / 100, why: 'bank' });
      this.travel = { x0: p.x, z0: p.z, dx: entry.dx, dz: entry.dz, speed: c.speed, start: this.clock, fadeIn: shape.rampIn, end: this.clock + seconds, fadeOut: shape.rampOut, bend: b };
    } else this.startTravel(leg.heading, c.speed, shape.rampIn, seconds, shape.rampOut);
    this.flightTravelled = true;
    this.noteLeg('cruise', shape.distance(leg.cycles), seconds + shape.rampOut, edges.in && edges.out ? 'whole' : 'crossfaded');
    const from = this.altitude();
    this.climb = { from, to: leg.alt, start: this.clock, duration: seconds };
    this.mode = 'fly';
    this.flyPhase = edgeIn ? 'in' : 'cruise';
    this.current = edgeIn ? edgeIn.clip : c.clip;
    return edgeIn
      ? { clip: edgeIn.clip, fade: f.fades.fly, loop: false, reason: 'flyIn', atSeam: true, at: this.clock }
      : { clip: c.clip, fade: f.fades.fly, loop: true, reason: 'fly', atSeam: true, at: this.clock };
  }

  /** One step of a navigator flight, at a hover seam once the last step's climb, turn or drift is done. */
  /**
   * The flight degrade (the ruling §1): with room to hover but none for a fly leg, a flight of the life is a glide.
   * It drifts a leg's distance (`flight.legDistance`) in the hover clip to the side with room in the landing area, at a drawn
   * hover height, and lands there. With no room either side it rises and settles on the spot (null).
   */
  private drawGlide(): { x: number; z: number; cruise: number; land: number; phase: 'up' } | null {
    const f = this.flight!, { x, z } = this.placement, [lo, hi] = this.legRange; // the flight's own leg distance, not a walk's
    const d = lo + (hi - lo) * this.random(), first = this.random() < 0.5 ? 1 : -1;
    for (const side of [first, -first]) {
      const tx = x + side * d;
      if (!inArea({ x: tx, z }, f.landBounds)) continue;
      const cruise = drawOffset(f, this.random), s = this.solids;
      // Up in place, across at its height, down and land: every part clear, and the landing in view.
      const hit = s && (s.column(x, z, cruise) ?? s.airPath(x, z, cruise, tx, z, cruise) ?? s.column(tx, z, cruise) ?? s.hiddenStanding(tx, z));
      if (hit) { this.noteSolid(`glide: to x ${tx.toFixed(2)} is blocked by '${hit.id}'`); continue; }
      return { x: tx, z, cruise, land: 0, phase: 'up' };
    }
    return null;
  }

  private flyStep(): Play | null {
    const ft = this.flyTarget!, f = this.flight!;
    const { x, z } = this.placement, dx = ft.x - x, dz = ft.z - z, d = Math.hypot(dx, dz);
    const h = Math.atan2(dx, dz);
    if (ft.phase === 'up') {
      // It climbs and turns toward the target at once (head-led), never one hover seam after the other. A big turn is
      // left for the glide (round 9): it banks into the glide instead of pivoting in the climb.
      this.startClimb(ft.cruise);
      ft.phase = 'go';
      if (d > 1e-3 && !this.banks(h)) this.startTurn(h, 'air', 0, f.turnDegPerSecond);
      return null;
    }
    if (ft.phase === 'turn') {
      ft.phase = 'go';
      if (d > 1e-3 && !this.banks(h) && this.startTurn(h, 'air', 0, f.turnDegPerSecond)) return null;
    }
    if (ft.phase === 'go') {
      ft.phase = 'down';
      if (d > 1e-3) {
        const speed = this.driftSpeed;
        // A decelerating approach: the drift slows to the hover over the arrival (the hover fade without one).
        const arrive = f.arriveSeconds ?? f.fades.fly;
        // Its length, so the ramps included it covers d (travelled(): L - fadeIn/2 + fadeOut/2), never shorter than the ramp in.
        let seconds = Math.max(f.fades.fly, d / speed + f.fades.fly / 2 - arrive / 2);
        if (this.banks(h)) {
          // Round 9: a banked curve into the glide; where none fits, it turns first and glides on the seam after.
          if (!this.startBanked({ x: ft.x, z: ft.z }, speed, arrive, [this.altitude()])) { ft.phase = 'go'; this.startTurn(h, 'air', 0, f.turnDegPerSecond); return null; }
          seconds = this.travel!.end - this.clock;
        } else this.startTravel(h, speed, f.fades.fly, seconds, arrive);
        this.noteLeg('glide', d, seconds + this.travel!.fadeOut);
        return null;
      }
    }
    // It hovers here a whole hover cycle at a time (the hover loop, small life, look-at), until released or sent on.
    if (ft.phase === 'hold') {
      // Released on its way there: one hover cycle at the point (a navigator hover is handed to the floor in it), then go.
      if (ft.release && ft.held) { this.letGo(ft.release === 'down'); return this.decideInAir(); }
      ft.held = true;
      this.dwellLeft = this.flight!.hoverCycle;
      return null;
    }
    if (ft.phase === 'down' && ft.hold && !this.jet) { ft.phase = 'hold'; return null; }
    if (ft.phase === 'down') {
      if (this.jet?.phase === 'prepare') { this.flyTarget = null; return null; }
      const descent = climbSeconds(f, this.altitude(), ft.land);
      this.startClimb(ft.land); ft.phase = 'land';
      // Both motions descend within the stage-certified column. Preserve the climb rate and the whole landing clip;
      // overlap only when the altitude reaches its surface no later than the authored paws do.
      if (this.eventLanding && descent <= f.landSeconds) { this.flyTarget = null; return this.startLand(); }
      return null;
    }
    this.flyTarget = null;
    return this.startLand();
  }

  /**
   * A fall (a drop off an edge, a ledge that vanished): at once, the fall clip looping (the base loop when it has none),
   * until `land`. The stage carries it down; it counts as airborne.
   */
  fall(clip: string | null): Play {
    const { x, z } = this.placement; // where it is now stays where it is (a walk's travel ends here)
    this.plan = null;
    this.directed = null;
    this.travel = null;
    this.shift = { x, z };
    this.flyTarget = null;
    this.mode = 'fall';
    this.current = clip && this.durations.has(clip) ? clip : this.data.baseLoop;
    return { clip: this.current, fade: FALL_FADE, loop: true, reason: 'fall', atSeam: false, at: this.clock };
  }

  /** The fall touches down: the landing clip plays once (the base loop follows on its end), or with none, the base loop now. */
  land(clip: string | null): Play {
    if (clip && this.durations.has(clip)) {
      this.mode = 'touchdown';
      this.current = clip;
      this.currentTime = 0;
      this.currentDuration = this.durations.get(clip)!;
      return { clip, fade: FALL_FADE, loop: false, reason: 'touchdown', atSeam: false, at: this.clock };
    }
    this.enterBase();
    return { clip: this.current, fade: FALL_FADE, loop: true, reason: 'return', atSeam: false, at: this.clock };
  }

  /** A landing ended on the base loop's seam: an alert that waited cuts in, or it stands. */
  private afterTouchdown(): Play {
    const cut = this.stopFor;
    this.stopFor = null;
    if (cut) return this.playOnce(cut, 'interrupt', this.data.behaviour.fades.interrupt, true);
    this.enterBase();
    return { clip: this.current, fade: this.data.behaviour.fades.return, loop: true, reason: 'return', atSeam: true, at: this.clock };
  }

  /**
   * The altitude offset it ended at (a navigator flight lands `land` higher), handed to the stage as the new surface's stand
   * height and zeroed here, so nothing moves. Ground modes only.
   */
  takeAltitude(): number {
    if (AIRBORNE.has(this.mode)) return 0;
    const a = this.altitude();
    this.alt0 = 0;
    this.climb = null;
    return a;
  }

  private startLand(): Play {
    const f = this.flight!;
    this.leg = null;
    this.cruiseLeg = null; // a landing ends the flight: a cruise still waiting is void
    this.cruiseFromY = null;
    this.mode = 'land';
    this.current = f.clips.land;
    this.currentTime = 0;
    this.currentDuration = f.landSeconds;
    return { clip: f.clips.land, fade: f.fades.land, loop: false, reason: 'land', atSeam: true, at: this.clock };
  }

  /** land ends on the base loop's seam: the interrupt it was stopped for cuts in there, or it stands and settles. */
  private afterLand(): Play {
    this.eventLanding = false;
    const f = this.flight!;
    const settle = f.settleFacing ? f.turnDegPerSecond : null;
    const cut = this.stopFor;
    this.stopFor = null;
    if (cut) {
      this.settleAfterInterrupt = settle;
      return this.playOnce(cut, 'interrupt', this.data.behaviour.fades.interrupt, true);
    }
    this.enterBase();
    if (settle !== null) this.startTurn(this.restHeading, 'facing', f.fades.stand, settle);
    // A directive that waited out the flight starts here, on the base pose the landing ends in (as an interrupt does),
    // never a whole base loop later; the facing turn eases on under it.
    if (this.directed) { const play = this.startDirected(); if (play) return play; }
    return { clip: this.current, fade: f.fades.stand, loop: true, reason: 'return', atSeam: true, at: this.clock };
  }

  /** An interrupt in the air: no new leg or hover dwell; a cruise stops at its next cycle seam. */
  private stopFlight(clip: string): string {
    if (this.jet) return `'${clip}' plays after the whole maneuver and landing`;
    this.releaseHover(true); // a hover hold never waits for a landing that would never come
    this.leg = null;
    this.driftPlan = null;
    this.dwellLeft = 0;
    if (this.mode === 'fly') this.cutTravel(this.flight!.cruise!.cycle, flightLeg(this.flight!).lead);
    if (this.mode === 'hover') this.descendIfHome();
    return `'${clip}' plays once it has landed (the flight heads home now)`;
  }

  /** Only ordinary flight may break off. Authored maneuvers, a fall and an existing landing keep their ownership. */
  airBrake(seconds: number): AirBrake | null {
    if (this.jet || this.eventLanding || !this.stopFor || !['takeoff', 'hover', 'fly'].includes(this.mode)) return null;
    const from = this.placement, a = travelAt(this.travel, this.clock), b = travelAt(this.travel, this.clock - AIR_VELOCITY_SAMPLE);
    const fade = Math.max(SEAM_EPS, seconds);
    return { from, x: from.x + (a.x - b.x) / AIR_VELOCITY_SAMPLE * fade / 2, z: from.z + (a.z - b.z) / AIR_VELOCITY_SAMPLE * fade / 2, seconds: fade };
  }

  /** The stage proved the brake, approach and landing column before calling this; no position is cut. */
  breakOffFlight(brake: AirBrake, target: AirLanding): Play | null {
    const p = brake.from, dx = brake.x - p.x, dz = brake.z - p.z, d = Math.hypot(dx, dz);
    this.eventLanding = true;
    this.directed = null; this.plan = null; this.leg = null; this.legEntry = null;
    this.cruiseWanted = false; this.cruiseLeg = null; this.cruiseFromY = null;
    this.driftPlan = null; this.drifting = false; this.dwellLeft = 0;
    this.shift = { x: p.x, z: p.z }; this.heading0 = p.heading; this.turn = null;
    this.alt0 = p.y; this.climb = null;
    this.travel = d > SEAM_EPS ? { x0: 0, z0: 0, dx: dx / d, dz: dz / d, speed: 2 * d / brake.seconds, start: this.clock, end: this.clock, fadeIn: 0, fadeOut: brake.seconds, ease: true } : null;
    this.flyTarget = { ...target, cruise: p.y, phase: 'go' };
    if (this.mode === 'takeoff') return null; // the authored lift completes, then the ordinary descent begins
    const play = this.enterHover();
    play.fade = brake.seconds; play.atSeam = false;
    return play;
  }

  /** Homeward over the landing area, no leg planned, not climbing: start the descent now, during the hover (not a seam later). */
  private descendIfHome(): void {
    if (this.flyTarget || this.jet) return;
    const pos = this.airPos();
    if (!this.leg && !this.cruiseLeg && this.homeward() && this.landsHere(pos) && Math.abs(pos.y) > ALT_EPS && easedLeft(this.climb, this.clock) <= 0) this.startClimb(0); // a cruise waiting at its start is not home yet
  }

  /** Time to come down: an interrupt is waiting, or the air time is up and it has gone somewhere. */
  private homeward(): boolean {
    return this.stopFor !== null || (this.clock >= this.airUntil - SEAM_EPS && this.flightTravelled);
  }

  /** On a hover (or take_off's last) seam, homeward, inside the landing area, back at the clip's own height. */
  private landReady(): boolean {
    const pos = this.airPos();
    return this.homeward() && this.landsHere(pos) && Math.abs(pos.y) <= ALT_EPS && easedLeft(this.climb, this.clock) <= SEAM_EPS;
  }

  private airPos(): AirPos {
    const { x, z } = this.placement;
    return { x, z, y: this.altitude() };
  }

  private altitude(): number { return easedAt(this.climb, this.alt0, this.clock); }

  /** An eased climb (or descent) of the engine's altitude offset to `to`, at the flight's climb speed. */
  private startClimb(to: number): void {
    const from = this.altitude();
    const duration = climbSeconds(this.flight!, from, to);
    if (duration < SEAM_EPS) { this.climb = null; this.alt0 = to; return; }
    this.climb = { from, to, start: this.clock, duration };
  }

  /** Hover for `s` wall seconds at the loop's eased rate; a seam crossed on the way draws the next speed. */
  private advanceHover(s: number): void {
    this.advance(s);
    const cycle = this.flight!.hoverCycle;
    let left = s;
    for (let guard = 0; guard < 8 && this.hoverTime + this.hoverRate.clipIn(left) >= cycle - 1e-12; guard++) {
      const w = this.hoverRate.wallFor(cycle - this.hoverTime);
      this.hoverRate.advance(w);
      left -= w;
      this.hoverTime = 0;
      this.hoverRate.retarget(this.varySpeed(this.flight!.clips.hover));
    }
    this.hoverTime = (this.hoverTime + this.hoverRate.advance(Math.max(0, left))) % cycle;
  }

  // ---- turning ----

  /** An eased in-place pivot to `heading` (starting `delay` s from now). False when no turn is needed. */
  private startTurn(heading: number, why: TurnWhy, delay = 0, degPerSecond = this.groundTurnRate): boolean {
    // Round 7 (review item 2): an air turn starts after its lead-in (`turning.air.leadInSeconds`): the planned heading shows it
    // coming, so the head chooses and the chest banks before the hips yaw (turnLayer.ts reads the plan ahead).
    if (why === 'air' && delay === 0) delay = this.data.behaviour.turning?.air?.leadInSeconds ?? 0;
    const from = this.headingAt(this.clock);
    const delta = turnBetween(from, heading);
    if (Math.abs(delta) < 1e-4) return false;
    this.heading0 = from;
    const duration = Math.abs(delta) / (degPerSecond * Math.PI / 180);
    this.turn = { from, to: from + delta, start: this.clock + delay, duration };
    const degrees = (delta * 180) / Math.PI;
    if (Math.abs(degrees) >= TURN_TELEMETRY_DEG - 1e-9) this.turnNotes.push({ degrees: Math.round(degrees * 10) / 10, seconds: Math.round(duration * 100) / 100, why });
    return true;
  }

  /** A pivot on the ground: the energy's rate, else the walk's (90 deg/s without either). */
  private get groundTurnRate(): number { return this.tempo?.turnDegPerSecond ?? this.walk?.turnDegPerSecond ?? 90; }

  /** The pivots announced since the last call (the actor logs them), in order; each is given once. */
  takeTurns(): TurnNote[] { const t = this.turnNotes; this.turnNotes = []; return t; }
  private turnNotes: TurnNote[] = [];
  /** The legs flown since the last call (the actor logs them), in order; each is given once. */
  takeLegs(): LegNote[] { const l = this.legNotes; this.legNotes = []; return l; }
  private legNotes: LegNote[] = [];
  private noteLeg(kind: LegNote['kind'], distance: number, seconds: number, edges?: LegNote['edges']): void {
    this.legNotes.push({ kind, distance: Math.round(distance * 100) / 100, seconds: Math.round(seconds * 100) / 100, ...(edges ? { edges } : {}) });
  }

  /**
   * Turn to face `heading` by an eased, head-led pivot at the ground rate (an arrival's facing, a spot's): where `face`
   * places it at once. Standing on the base loop only; false when it cannot (walking, in the air, in a posture) or
   * already faces it.
   */
  turnTo(heading: number): boolean {
    if (this.mode !== 'base' || this.plan) return false;
    return this.startTurn(heading, 'facing', this.brakeLeft()); // after a walk, once its brake is released (R7-2)
  }

  /** The posture it stands in at home (the base loop's), null without postures. */
  get homePosture(): string | null { return this.postures?.home ?? null; }

  /** Whether the base loop is what plays (a pivot plays on it). */
  get onBaseLoop(): boolean { return this.mode === 'base'; }

  private turnActive(): boolean {
    return !!this.turn && this.clock < this.turn.start + this.turn.duration - SEAM_EPS;
  }

  private turnLeft(): number {
    return this.turnActive() ? this.turn!.start + this.turn!.duration - this.clock : 0;
  }

  private headingAt(t: number): number {
    return easedAt(this.turn, this.heading0, t);
  }
}

/** The world yaw to give an object so its forward axis points along `heading` (radians, 0 = +Z). */
export const yawForHeading = (heading: number, forward: WalkSpec['forward'] = '+z') => heading - FORWARD_ANGLE[forward];
/** The heading an object's forward axis points along at `yaw`. */
export const headingForYaw = (yaw: number, forward: WalkSpec['forward'] = '+z') => yaw + FORWARD_ANGLE[forward];
