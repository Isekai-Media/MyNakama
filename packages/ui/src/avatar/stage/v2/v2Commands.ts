/**
 * The brain's commands to a v2 companion (port S6a): the ONE place a v2 body is told what to do. The renderer's raw
 * `play` / `action` / `locomote` and the move lane's named actions (`hide`, `come_back`, each manifest clip) all start
 * here, so a move has one routing. Everything goes through the CompanionEngine seam and the stage's frame:
 * - a clip plays by its manifest name (`engine.play`); an unknown one answers EnginePlay's reason, logged once, and
 *   never falls back to a v1 path;
 * - a gait runs along the floor toward its far end (the leash's own way), never off it;
 * - a one-shot that would end outside the frame walks home first, then plays (the leash's rule for its tour);
 * - `locomote` goes to a point clamped into the frame's walk region;
 * - `hide` is the frame card's deliberate exit (`leaveStage`) and holds until told; `come_back` calls it back.
 * While it is away on purpose, every other move is refused until it comes back.
 * A one-shot asked here (a reply's move) or played for an alert lasts a window (moveWindow.ts): as long as the voice
 * speaks, at least the minimum; shorter than the window, it is asked again as it hands over to its loop, so the body is
 * never back in that loop mid-sentence, and it settles there when the window ends (the repeat under way finishes).
 */
import type { BodyAbilities, SceneThing } from '@nakama/contracts/body';
import { companionCanFly, type ClipKind, type CompanionManifest } from '@nakama/contracts/companion';
import { clipNamed } from '../../companion/package/manifestV2.ts';
import type { CompanionEngine, EnginePlay } from '../../companion/v2/engine.ts';
import { DEPTH, depthOfStep, depthRadius, depthStep, roamAtDepth } from '../../companion/v2/depth.ts';
import { roamX } from '../../companion/behaviour.ts';
import { LEASH_RUN_SHARE } from '../../companion/v2/body.ts';
import type { StageFrame } from '../space/frame.ts';
import type { MoveHost, MoveOption, MoveStart } from '../moves/moveLane.ts';
import { HIDE_BEAT_S, type Away, type LeaveAnswer, type StagePresence } from './v2Presence.ts';
import { MOVE_WINDOW_CEILING_S, MoveWindow, cutUnderWay, type WindowVariant, type WindowVoice } from '../moves/moveWindow.ts';
import { reactionNames } from '../../companion/v2/celebrations.ts';
import { DEFAULT_ALERT_GENRE, DEFAULT_ALERT_GENRE_BY_KIND, pickFaceEmotion } from '../../face/moodGenres.ts';
import type { PresenterKind } from '../../contracts/stage.ts';
import type { CanvasPx, FacecamRect } from '../space/facecamRect.ts';
import { LEFT_EDGE, LEFT_WALL, RIGHT_EDGE, RIGHT_WALL, WALL_REACH_SHARE, X_PLACES, facecamThing, wallThings, xTarget, xZone, type XPlace } from './v2Places.ts';
import { AIR_REACH_SHARE, coversCam, type MarkedFloor, type MarksRoute } from './v2Marks.ts';
import { segmentAt, topAt } from './obsMarks.ts';
import type { RoamBounds } from '../../companion/behaviour.ts';
import type { DistanceLevel } from '@nakama/contracts/skillBook';
import { closeUpStop, distanceLevel } from './distance.ts';
import { PLACE_IS, SPOT_NO_ROOM, SPOT_PLACE, STEP_IS, STEP_MOVES, STEP_SHARE, spotReason, type PictureSpot, type StepMove } from '@nakama/contracts/places';
import { AIR_WANTS, aboveFacecam, airPlace, placeSpot, regionAt, sameBox, spotOf, zoneThings, type AirPlace, type PictureBody, type PictureTarget, type StagePoint } from './v2Picture.ts';
import { xBlock, type MarkedThing, type PictureRect } from './obsMarks.ts';

type Level = 'debug' | 'info' | 'warn';
export interface V2CommandHost {
  engine(): CompanionEngine | null;
  frame(): StageFrame | null;
  presence(): StagePresence | null;
  away(): Away;
  leave(edge?: 'left' | 'right'): LeaveAnswer;
  comeBack(): boolean;
  energy(): string;
  /** The streamer's energy choice (`any` while the body picks its own, anyEnergy.ts). Absent: no `any` here. */
  energyChoice?(): string;
  setEnergy(name: string): MoveStart;
  /** The companion's own voice is speaking this frame (the VoiceState the stage hands the mouth). */
  speaking(): boolean;
  /** The voice this frame with its timing (its planned end, its say): an alert's dance ends on it. Absent: `speaking` alone. */
  voice?(): WindowVoice;
  /** Who shows the picture (the walls are worded by it). Absent: the stream picture. */
  presenter?(): PresenterKind;
  /** The streamer's face-cam rectangle and their canvas, when the streamer setup told the stage one. */
  facecam?(): { rect: FacecamRect | null; canvasPx: CanvasPx } | null;
  /**
   * The face cam's live box on the picture (v2Picture.ts `facecamPicture`: the streamer's rectangle, else the world's
   * default box), pixels; null with none. The no-movement zone follows it. Absent: the stage knows no face cam box.
   */
  camRect?(): PictureRect | null;
  /** The OBS sources the streamer marked, on this floor (v2Marks.ts); null or absent: none arrived. */
  marks?(): MarkedFloor | null;
  /** The region the body keeps to now: its stretch of floor between the solids, the top it stands on; null in the air. */
  region?(): RoamBounds | null;
  /**
   * Hidden in place (fix round 2, V2Presence): the solid that leaves it no clear spot (null: it is drawn), for how long,
   * and the two moves. Absent: the stage cannot hide it.
   */
  hidden?(): string | null;
  hiddenSeconds?(): number;
  hide?(by: string): void;
  show?(): void;
  log(level: Level, msg: string, ctx?: Record<string, unknown>): void;
}

/** The clip kinds the brain may name: a clip that needs a prop or an obstacle, or a road between two loops, is not a move. */
const V2_MOVE_KINDS: readonly ClipKind[] = ['posture', 'gait', 'move', 'event', 'idle'];
/**
 * Card B2 (a rest order lowers the energy): the energy a told rest lowers a livelier one to, by what the package
 * says the clip is. Its sleep loop (`cycle.sleep.loop`) rests at idle; its rest postures (`cycle.rest`) at calm.
 */
const REST_LOWERS = { sleep: 'idle', rest: 'calm' } as const satisfies Record<string, NonNullable<MoveOption['rests']>>;
/** The package's rest clips and the energy each lowers to (none: a body whose cycle names no sleep and no rest). */
function restEnergies(man: CompanionManifest | undefined): Map<string, NonNullable<MoveOption['rests']>> {
  const out = new Map<string, NonNullable<MoveOption['rests']>>();
  for (const n of man?.cycle.rest ?? []) out.set(n, REST_LOWERS.rest);
  if (man?.cycle.sleep?.loop) out.set(man.cycle.sleep.loop, REST_LOWERS.sleep);
  return out;
}
/** What each named kind is for, in the registry (never a phrase to say). */
const KIND_TEXT: Readonly<Partial<Record<ClipKind, string>>> = {
  posture: 'a posture it settles into and stays in a while',
  gait: 'a gait: it goes along the floor this way',
  move: 'a move it plays once, where it stands',
  event: 'a reaction it plays once',
  idle: 'a small idle it plays once',
};
/**
 * DEPTH (the engine's frozen contract, `companion/v2/depth.ts`): depth is a scale against the default size, and
 * `CompanionEngine.setDepth` is the one method that changes it. Every name below asks it; nothing here scales anything.
 */
const DEPTH_TEXT = {
  closer: 'comes one step closer to the screen (it looks bigger)',
  further: 'goes one step further from the screen (it looks smaller)',
  nearest: 'comes right up to the screen, nose to the lens, as big as it gets',
  farthest: 'goes all the way back, as far and as small as it gets',
  default_depth: 'goes back to its default distance from the screen',
} as const;
type DepthName = keyof typeof DEPTH_TEXT;
const DEPTH_STARTS: Readonly<Record<DepthName, string>> = { closer: 'comes closer', further: 'goes further away', nearest: 'comes right up to the screen', farthest: 'goes all the way back', default_depth: 'goes back to its default distance' };
/**
 * THE DISTANCE AXIS' Close-up (distance.ts): Default is `default_depth`, Far is `farthest`, and this is the third stop,
 * a walk to the front of the floor under the camera's eye while it grows to the highest step that stays in view.
 */
const CLOSE_UP = 'close_up';
const CLOSE_UP_TEXT = 'walks right up to the camera, near and big, to listen in (still wholly in view)';
/** Two scales nearer than this are the same depth (the layer snaps to its target under 1e-4). */
const DEPTH_SAME = 1e-3;
/** Why a body with no depth method offers no depth name (a stand-in engine in a test; every real engine has it). */
export const NO_DEPTH = 'this body has no depth to move in';

/**
 * PATHS: a short way around the picture the stage plays as ONE move (one request, one hold at its end), leg by leg,
 * each leg started when the one before has arrived.
 */
const PATH_TEXT = {
  patrol: 'goes to one wall, then all the way to the other, then back to where it started',
  swoop: 'rushes right up to the screen and back to where it was',
  circle: 'goes around in a loop: back and to one wall, across to the other, and home again',
} as const;
type PathName = keyof typeof PATH_TEXT;
/** A leg not done in this long ends the path (seconds): a goal the body cannot reach never holds it. */
const PATH_LEG_MAX_S = 30;
/**
 * A walk ends within a stride of its goal: this far from a place it was sent to (metres at its default size; a bigger
 * body strides further), it is at that place.
 */
const ARRIVE_REACH_M = 0.15;
/**
 * An ordered place's goal at its run (card B5), braked (body.ts `Goal.brake`): it leaves the run the moment it arrives.
 * Unbraked, a run waits for its next footfall and carried up to a cycle past (measured on the v2 dragon: told a spot
 * 0.03 m away it ran 0.45 m past it, its whole cycle; told the left edge it ended 0.24 m past the wall, out of view).
 * Braked it ends within 0.07 m of the place at every distance, a short hop included, so no hop needs the walk. A walk
 * (a body with no run) goes as it is.
 */
const fast = (run: string | null) => (run ? { gait: run, brake: true } : {});
/**
 * "the floor beside" a solid stands this far in from the free floor's end, never on it.
 * On the end itself the held idle's root drift (0.006 m measured) put it inside the face cam's span and its column, and
 * every way from there (a walk on, a fly up) was decided by a millimetre: "the facecam is in the way up there".
 */
const BESIDE_CLEAR_M = 0.05;
/** The spot beside a solid covering `want`: BESIDE_CLEAR_M in from the free floor's end `edge`, kept on that stretch. */
const clearOf = (marks: MarkedFloor, edge: number, want: number): number => {
  const s = marks.segmentAt(edge);
  return s ? Math.min(s.x[1], Math.max(s.x[0], edge - Math.sign(want - edge) * BESIDE_CLEAR_M)) : edge;
};
/** How many depth steps a circle goes back for its far side. */
const CIRCLE_STEPS_BACK = 2;

export const HIDE = 'hide';
/** Showcase 2: the stage name the skill book's `showcase` row resolves to. */
export const SHOWCASE = 'showcase';
const SHOWCASE_TEXT = 'shows off its Hyper moves and dances for about a minute, each once, then goes back to its energy';
export const COME_BACK = 'come_back';
const AWAY_REFUSAL = 'it is off screen on purpose (come_back first)';
/** What each place across the floor is, in the registry (never a phrase to say). */
/** The face-cam places (the contract's): its top is the face cam zone's own perch on the marked floor. */
const FACECAM_TOP = 'facecam_top';
const ABOVE_FACECAM = 'above_facecam';
const BESIDE_FACECAM = 'beside_facecam';
const NO_CAM = 'there is no face cam on this picture';
/** What each air place is, in the registry: the contract's words and how it holds. */
const AIR_TEXT = (name: AirPlace) => `${PLACE_IS[name].is}: it flies there and holds in the air`;
const SPOT_TEXT = 'a spot of the picture, given by at (across from the left, up from the bottom, 0 to 1): it goes there, kept in the picture and out of the face cam, and says where it went';
const NO_SPOT_AT = 'a spot takes at: how far across and how far up the picture, each 0 to 1';
const PLACE_TEXT: Readonly<Record<XPlace, string>> = {
  left_edge: 'the floor right against the left wall, as far left as it goes',
  left: 'the middle of the left third of the floor',
  centre: 'the middle of the floor',
  right: 'the middle of the right third of the floor',
  right_edge: 'the floor right against the right wall, as far right as it goes',
};

const words = (name: string) => name.replace(/_/g, ' ');
/** Above this ground height (metres) the body stands on a top, not on the floor (the engine's own HEIGHT_EPS_M). */
const UP_M = 1e-3;
const IN_THE_AIR = 'it is on its way through the air';
const UP_REFUSAL = 'it is up on a top: send it to a place on the floor first';
const HELD_UP = 'it holds in the air: send it to a place';
/**
 * Card B6: how high a told take-off goes, as a share of the picture's height (where its middle is drawn): the middle,
 * as the `middle` air place, so it is plainly off the floor at every picture size and never pressed under the top.
 */
const TAKE_OFF_UP = 0.5;
/** Card B6: a told flight (a lifted gait) goes to the top of the picture (clamped into the air box, as the `top` place). */
const CRUISE_UP = 1;
const NO_AIR = 'there is no air to fly in on this picture';
/** Nowhere to walk (fix round 1, finding 3): every floor move is refused by the solid's name. */
const covers = (name: string) => `the ${words(name)} covers the whole floor`;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
/** A top it stands on is the perch at its height (to 2 cm) whose top's run, widened by this, holds it. */
const ON_TOP_M = 0.02;

/**
 * A flight the commands started, kept with the marked floor it was planned on (fix round 1, finding 2): when the floor
 * changes (another object: the marks, the frame or the depth changed), the rest of the way is checked against the new
 * one. `to` is where it was going (`perch`: on to that top, by name); `life`: the life comes back once it stands.
 */
interface Flight {
  floor: MarkedFloor | null; to: { x: number; z: number; land: number }; perch: string | null; settle: string | null; life: boolean;
  /** What starts once it stands where the flight ends (a clip asked while it was in the air). */
  after?: () => void;
  /** It arrives and hovers there (an air place of the picture, a spot in the air): it never touches down. */
  hover?: boolean;
}

/**
 * The stage's own names (and the body's clips): a marked OBS source is never named like one of them (obsMarks.ts
 * `respellSource` gives it a suffix instead), so a place or a scene thing always means one thing.
 */
export function stageNames(clips: ReadonlyArray<{ name: string }> = []): Set<string> {
  return new Set<string>([HIDE, COME_BACK, ...Object.keys(DEPTH_TEXT), ...Object.keys(PATH_TEXT), ...X_PLACES, ...Object.keys(AIR_WANTS), FACECAM_TOP, ABOVE_FACECAM, BESIDE_FACECAM, SPOT_PLACE, 'floor', LEFT_WALL, RIGHT_WALL, 'facecam', ...clips.map((c) => c.name)]);
}

export class V2Commands {
  /** Unknown names already logged (each once). */
  private readonly told = new Set<string>();
  /**
   * The one-shot being kept up for its window, null with none. `life`: the life was on when an alert started it (it is
   * given back when the window ends); `release`: the lane let go during the window (its release waits for the end).
   */
  private windowed: {
    name: string; window: MoveWindow; playing: boolean; life: boolean; release: boolean;
    /** The engine it was opened on: its face and its life are given back to that one, never to a body attached since. */
    owner: CompanionEngine;
    /** The alert reaction it owns (the engine's `reaction().seq`); absent for a told move. */
    seq?: number;
    /** The window closed while the bar was in the air: the bar named here is cut when it lands (fix round 1, finding 3). */
    stop?: string;
    /** An alert's dance: the one it loops and the short bars that may end it on time (`MoveWindow.next`); absent for a told move. */
    dance?: { loop: WindowVariant[]; ends: WindowVariant[] };
    /** The emotion its mood put on the face for the window (let go when it ends). */
    face?: string;
  } | null = null;
  /**
   * Alerts that wait for the reaction playing (fix round 1, finding 5), by the alert's own `seq` (the engine's answer to
   * `alert`): each keeps its kind and mood until the reaction with that `seq` starts, and then takes the window. Keyed,
   * not in order (fix round 2): reactions that start and end unseen (while it is away) never shift a mood on to the
   * wrong alert.
   */
  private queued = new Map<number, { kind: string; mood?: string }>();
  /** The place across it was last sent to, until another command: where it stands is called by that name once it arrives. */
  private placed: XPlace | null = null;
  /** A place of the picture (an air place, a face-cam place, a spot) it was last sent to and the point it went to; null with none. */
  private placedAt: { name: string; at: StagePoint } | null = null;
  /** The path under way: its legs still to go and how long the one in flight has taken; null with none. */
  private path: { name: PathName | 'take-off'; legs: Array<(e: CompanionEngine) => void>; legS: number } | null = null;
  /** The flight under way or holding, and the floor it was planned on; null with none. */
  private flight: Flight | null = null;
  /** Nowhere to walk and nowhere to hold above: it stands still where it is, its life held, until floor is free again. */
  private pinned = false;
  /**
   * The last command was a depth step alone: it is under way only while the size eases. The
   * life keeps playing through it, and its own steps are never the move (the walk's "come closer" never ended at Hyper).
   */
  private depthOnly = false;
  /** The Close-up stop's scale this stage last laid (distance.ts); null until Close-up is first asked. */
  private closeUpK: number | null = null;
  /** The last reason it was held still where it stands, logged once (a ground body on a top whose way is shut). */
  private stuck: string | null = null;

  constructor(private readonly host: V2CommandHost) {}

  /** A clip by its manifest name or the base-set row it stands for (the raw `play` / `action`, and the lane's clip actions). */
  play(asked: string): MoveStart {
    const name = clipNamed(this.host.engine()?.clips ?? [], asked) ?? asked;
    this.endWindow(false);
    const r = this.start(name);
    const clip = r.ok ? this.host.engine()?.clips.find((c) => c.name === name) : undefined;
    const e = this.host.engine();
    if (clip && !clip.loop && e) this.windowed = { name, window: new MoveWindow(this.host.speaking()), playing: false, life: false, release: false, owner: e };
    return r;
  }

  /**
   * A streamer event (port S5's verb): the companion's own reaction for it (the manifest's `alerts.reactions`), kept up
   * for the same window as a told move; the life it interrupted comes back when the window ends.
   * The body picks ONE of the kind's dances (in turn, one
   * alert to the next) and the window LOOPS it while the voice reads, each repeat chosen by `MoveWindow.next` from that
   * dance and its short end bars; the voice stopping, the bar under way is cut to base. `mood` (the intent's genre)
   * puts one of the face's own emotions on for the window.
   */
  alert(kind: string, mood?: string): MoveStart {
    const e = this.host.engine();
    if (!e) return { ok: false, reason: 'no companion on this stage yet' };
    if (this.isAway()) return { ok: false, reason: AWAY_REFUSAL };
    const life = !e.holding, r = e.alert(kind);
    if (r.outcome === 'unknown') return { ok: false, reason: 'no reaction for that event' };
    if (r.outcome === 'dropped') return { ok: false, reason: 'too many reactions waiting' };
    if (r.outcome === 'queued') {
      if (r.seq !== undefined) this.queued.set(r.seq, mood === undefined ? { kind } : { kind, mood });
      return { ok: true, reason: 'waits for the reaction playing' };
    }
    this.openAlert(e, kind, mood, r.clip!, life);
    return { ok: true, reason: `plays ${words(r.clip!)}` };
  }

  /**
   * An alert's window opens on its reaction (`clip`, just started): the life held for it, its mood's face on, its dance
   * to loop. A window it replaces hands on the life it owed (`life`: the life was on before the first of them).
   */
  private openAlert(e: CompanionEngine, kind: string, mood: string | undefined, clip: string, life: boolean): void {
    const was = this.windowed, owed = life || (!!was && (was.life || was.release));
    this.endWindow(false);
    e.hold(true); // the life waits for the window (the reaction never hands straight back to the tour mid-sentence)
    const face = this.emoteFor(e, kind, mood), seq = e.reaction?.()?.seq;
    this.windowed = {
      name: clip, window: new MoveWindow(this.host.speaking()), playing: true, life: owed, release: false, owner: e,
      dance: this.danceOf(e, clip), ...(seq !== undefined ? { seq } : {}), ...(face ? { face } : {}),
    };
  }

  /**
   * A queued alert's reaction has started: the alert whose `seq` it carries takes the window with its own kind and mood.
   * True when it did. Alerts numbered before it have had their turn (seen or not: away, or cut), so their entries go.
   * With no reaction under way, nothing waits any more.
   */
  private adopt(e: CompanionEngine): boolean {
    const r = e.reaction?.() ?? null;
    if (!r) { this.queued.clear(); return false; }
    for (const k of [...this.queued.keys()]) if (k < r.seq) this.queued.delete(k);
    const q = this.queued.get(r.seq);
    if (!q) return false; // its own window has it already, or it was no queued alert of ours
    this.queued.delete(r.seq);
    this.openAlert(e, q.kind, q.mood, r.name, !e.holding);
    return true;
  }

  /**
   * The dance a window loops: the one the body picked, alone in turn; its end bars are its `variantsOf` that are no
   * event's reaction (the fox's `dance_pop`), so a repeat never becomes another of the kind's dances.
   */
  private danceOf(e: CompanionEngine, name: string): { loop: WindowVariant[]; ends: WindowVariant[] } {
    const bar = (n: string): WindowVariant => ({ name: n, seconds: e.clipSeconds(n) ?? 0 });
    const reactions = (e as { man?: CompanionManifest }).man?.alerts.reactions ?? {};
    const dances = new Set(Object.entries(reactions).flatMap(([k, v]) => (k.endsWith('note') ? [] : reactionNames(v as string | string[]))));
    return { loop: [bar(name)], ends: e.variantsOf(name).filter((n) => n !== name && !dances.has(n)).map(bar) };
  }

  /** The face for an alert's mood genre (the kind's default without one): one of the face's own emotions, shown for the window. */
  private emoteFor(e: CompanionEngine, kind: string, mood: string | undefined): string | null {
    const have = e.emotions?.() ?? [];
    if (!have.length || !e.emote) return null;
    const name = pickFaceEmotion(mood ?? DEFAULT_ALERT_GENRE_BY_KIND[kind] ?? DEFAULT_ALERT_GENRE, have, Math.random); // the face's own words (finding 7)
    return name && e.emote(name, MOVE_WINDOW_CEILING_S) ? name : null;
  }

  /**
   * Once a frame, BEFORE the engine steps (fix round 2, finding 2): the body is reconciled with the marks as they are
   * now (a flight replanned or held, a body with no clear spot hidden) before any motion, so a changed layout never
   * moves it one frame on the old route.
   */
  reconcile(): void { this.keepClear(); }

  /** Once a frame, after the engine stepped: the window's one-shot is asked again as it hands over, until the window ends. */
  update(dt: number): void {
    this.keepClear(); // a route that ended this step (its life, a perch left) is settled in the same frame
    this.stepPath(dt);
    const e = this.host.engine();
    if (!e) { this.dispose(); return; }
    if (this.isAway()) { this.dropWindow(); return; }
    this.adopt(e); // a queued alert whose reaction just started takes the window
    const w = this.windowed;
    if (!w) return;
    if (w.owner !== e) { this.dropWindow(); return; }
    if (w.stop !== undefined) { this.landStop(w.stop, e); return; }
    const s = e.state;
    w.playing ||= s.clip === w.name;
    if (!w.window.step(dt, this.host.voice?.() ?? this.host.speaking(), w.playing)) { this.closeWindow(e); return; }
    // Handed over to its loop (the clip is the loop itself, nothing queued): the next repeat is cut in on the next frame.
    if (s.reacting || e.going || s.queue.length > 0 || s.clip !== s.place) return;
    const bar = w.dance ? w.window.next(w.dance.loop, w.dance.ends, true) : w.name; // nothing fits: it dances on and is cut at the end (finding 4)
    if (bar === null) { this.endWindow(true); return; } // nothing ends by the voice's end: it settles now
    const r = this.start(bar);
    if (!r.ok) { this.host.log('info', `v2: '${bar}' window ended early (${r.reason})`); this.endWindow(true); }
  }

  /**
   * The window's time is up. An alert's dance ends with the voice (fix round 1, finding 3): the bar under way, the
   * alert's first reaction included, is cut unless it ends within a beat; one in the air is held and cut when it lands.
   */
  private closeWindow(e: CompanionEngine): void {
    const w = this.windowed!;
    const under = w.dance ? e.underWay() : null;
    if (under?.airborne && cutUnderWay(under.left, false)) { w.stop = under.name; return; }
    if (under && cutUnderWay(under.left, false) && e.cutToBase() && this.adopt(e)) return; // the cut started a queued alert's reaction
    this.endWindow(true);
  }

  /** A stop held in the air: the bar is cut once it is on the ground (unless it ends within a beat); it ending first ends the window. */
  private landStop(bar: string, e: CompanionEngine): void {
    const under = e.underWay();
    if (under && under.name === bar && under.airborne) return;
    if (under && under.name === bar && cutUnderWay(under.left, false) && e.cutToBase() && this.adopt(e)) return;
    this.endWindow(true);
  }

  /** The window ends (a new command replaced it, or its time is up): with `settle`, the life it owes comes back. */
  private endWindow(settle: boolean): void {
    const w = this.windowed;
    this.windowed = null;
    this.depthOnly = false; // every command starts here (a depth step sets it again after)
    this.path = null; // a new command ends a path where it is
    this.placed = null;
    this.placedAt = null;
    if (w?.face) w.owner.emote?.(w.face, 0); // the alert's face goes with its window, on the engine that raised it
    if (w && settle && (w.life || w.release)) w.owner.hold(false);
  }

  /** The window is let go without a settle (it went away, or its engine did): only the face it raised is let go. */
  private dropWindow(): void {
    const w = this.windowed;
    this.windowed = null;
    if (w?.face) w.owner.emote?.(w.face, 0);
  }

  /** The stage lets this body go (StageHost.detach): every face a window raised is let go on its own engine first. */
  dispose(): void {
    this.dropWindow();
    this.queued.clear();
  }

  /** A clip by its manifest name, no window: a gait runs along the floor, a one-shot that would leave walks home first. */
  private start(name: string): MoveStart {
    const e = this.host.engine();
    if (!e) return { ok: false, reason: 'no companion on this stage yet' };
    if (this.isAway()) return { ok: false, reason: AWAY_REFUSAL };
    const clip = e.clips.find((c) => c.name === name);
    if (!clip) return this.refused(name, { ok: false, reason: 'unknown-clip' });
    const air = this.intoAir(e, name);
    if (air) return air;
    // Card B6: in the hover (a told take-off ends there now) a clip comes down where it is first, as in a flight: refused,
    // `improvise take_off, roll` dropped its roll (the daemon ends a run on a refusal).
    if (e.flying || e.hovering) return this.downThen(e, name);
    const cov = this.covered(e);
    if (cov && (clip.kind === 'gait' || e.wouldLeave(name))) return { ok: false, reason: covers(cov) };
    const w = this.region();
    if (clip.kind === 'gait' && clip.loop && w) {
      const z = (w.z[0] + w.z[1]) / 2, [x0, x1] = roamX(w, z), mid = (x0 + x1) / 2, end = e.state.x > mid ? x0 : x1;
      e.goTo({ x: mid + (end - mid) * LEASH_RUN_SHARE, z, gait: name });
      return { ok: true, reason: `${words(name)}s along the ${this.up(e) ? 'top' : 'floor'}` };
    }
    // Already in its own way in, above rest (a window's repeat as a roll hands over to its forward flight), it plays on
    // from where it is, its travel fitted by the engine: a walk "back into the frame" from mid-air was the B4 overshoot.
    const man = (e as { man?: CompanionManifest }).man, from = man?.clips.find((c) => c.name === name)?.from;
    const midMove = !!from && from !== man?.base && e.state.place === from;
    if (e.wouldLeave(name) && w && !midMove) {
      // Card B4: to the spot and heading along the floor from which the whole move (its take-off and landing too) lands
      // inside, or has the most room (the engine then plays it smaller, never out of view); the middle when it cannot say.
      const at = typeof e.startInside === 'function' ? e.startInside(name) : null;
      const z = (w.z[0] + w.z[1]) / 2, [x0, x1] = roamX(w, z);
      e.goTo({ ...(at ?? { x: (x0 + x1) / 2, z }), then: () => { this.answer(name, e.play(name)); } });
      return { ok: true, reason: `goes back into the frame, then plays ${words(name)}` };
    }
    return this.answer(name, e.play(name));
  }

  /**
   * Card B6 (take_off and fly): an air clip told by name lifts a flier into the air by the one air path (`toPoint`, the
   * way an air place is reached), never played on the floor. Measured on 75d52e28 (stone world, 2560x1440, 1920x1080 and
   * 1280x720, two seeds each): `take_off` (its hover) played the hover loop where it stood, the engine never in the air
   * (height 0, "bottom centre" for 20 s, then "hover to stand"); `fly` (its forward flight, a gait) was answered "fly
   * forwards along the floor", hopped on the clip's own lift and stood again within 6 s, never higher than the bottom.
   * - its hover (`flight.hover`): it takes off straight up where it is, to TAKE_OFF_UP of the picture, and hovers there;
   *   already hovering, it is already there;
   * - a lifted gait (a looping gait whose clip carries `lift`: the forward flight, a glide): it flies up to the top of
   *   the picture and across toward its far side (the floor gait's own way, LEASH_RUN_SHARE of the way out), and hovers.
   * Null: not an air clip, or a body that does not fly (its clip plays as before).
   */
  private intoAir(e: CompanionEngine, name: string): MoveStart | null {
    const man = (e as { man?: CompanionManifest }).man, F = man?.locomotion.flight, clip = man?.clips.find((c) => c.name === name);
    if (!F || !clip || !this.flies(e)) return null;
    const hover = name === F.hover, cruise = clip.kind === 'gait' && clip.loop && (clip.lift ?? 0) > 0;
    if (!hover && !cruise) return null;
    if (hover && e.hovering) return { ok: false, reason: 'already hovering' }; // "already": a step of a run that is simply done
    const f = this.host.frame();
    if (!f) return { ok: false, reason: 'this stage has no frame yet' };
    const here = spotOf(f, { x: e.state.x, y: e.height ?? 0, z: e.state.z }), far = here.across > 1 / 2 ? 0 : 1;
    const spot = hover ? { across: here.across, up: TAKE_OFF_UP } : { across: 1 / 2 + (far - 1 / 2) * LEASH_RUN_SHARE, up: CRUISE_UP };
    const t = placeSpot(f, spot, this.pictureBody(e), e.state.z, true, null, this.zones(f));
    if (!t.ok || !t.air) return { ok: false, reason: NO_AIR };
    const r = this.toPoint(e, t.at, true);
    if (!r.ok) return r;
    return { ok: true, reason: hover ? 'takes off and hovers there' : `flies up and across the top (${words(name)}), then hovers` };
  }

  /**
   * A clip asked while it is on its way through the air (never queued behind the flight). A
   * flier stops going where it was going and comes down to the floor under it (by the marked floor's planner, clear of
   * every solid); a jump under way lands where it was going. The clip plays once it stands, started the way a clip told
   * on the floor starts (card B6: a raw `play` skipped B4's way back into the frame, and a roll from the hover at
   * 1920x1080 ended "at the left edge").
   */
  private downThen(e: CompanionEngine, name: string): MoveStart {
    const play = () => { this.start(name); };
    if (!this.body().fly) {
      if (this.flight) this.flight.after = play;
      else this.flight = { floor: this.host.marks?.() ?? null, to: { x: e.state.x, z: e.state.z, land: e.height ?? 0 }, perch: null, settle: null, life: false, after: play };
      return { ok: true, reason: `lands, then plays ${words(name)}` };
    }
    const marks = this.host.marks?.() ?? null, walk = this.host.frame()?.walk;
    if (!walk) return { ok: false, reason: IN_THE_AIR };
    const z = Math.min(walk.z[1], Math.max(walk.z[0], e.state.z)), [w0, w1] = roamX(walk, z), x = Math.min(w1, Math.max(w0, e.state.x));
    if (!marks) this.startFlight(e, null, { x, z, cruise: e.height ?? 0, land: 0 }, { x, z, land: 0 }, null, null);
    else {
      if (marks.coveredBy) return { ok: false, reason: covers(marks.coveredBy) };
      const r = this.through(e, marks, { x: marks.landNear(marks.freeNear(x)), z, land: 0 }, []);
      if (r.kind === 'refused') return { ok: false, reason: r.reason };
    }
    if (this.flight) this.flight.after = play;
    return { ok: true, reason: `comes down where it is, then plays ${words(name)}` };
  }

  /** The raw `locomote`: to (x, z), metres around the anchor, clamped into the frame's walk region. */
  goTo(x: number, z: number): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), w = this.region();
    if (!e) return { ok: false, reason: 'no companion on this stage yet' };
    if (this.isAway()) return { ok: false, reason: AWAY_REFUSAL };
    if (e.flying) return { ok: false, reason: IN_THE_AIR };
    if (e.hovering) return { ok: false, reason: HELD_UP };
    if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, reason: 'not a point' };
    if (this.up(e)) return this.goFromTop(e, x, z, w);
    const cov = this.covered(e);
    if (cov) return { ok: false, reason: covers(cov) };
    let tx = x, tz = z;
    if (w) { tz = Math.min(w.z[1], Math.max(w.z[0], z)); const [x0, x1] = roamX(w, tz); tx = Math.min(x1, Math.max(x0, x)); }
    e.goTo({ x: tx, z: tz });
    return { ok: true, reason: tx === x && tz === z ? 'walks there' : 'walks to the nearest point inside the frame' };
  }

  /**
   * The raw locomote from up on a top (fix round 1, finding 1): a point on the top is walked to along it (the walk keeps
   * its height); a point off it is left for through the air, by the marked floor's planner (up, across, down on to a
   * free landing column), never straight down through what it stands on.
   */
  private goFromTop(e: CompanionEngine, x: number, z: number, top: RoamBounds | null): MoveStart {
    if (top) {
      const tz = Math.min(top.z[1], Math.max(top.z[0], z)), [x0, x1] = roamX(top, tz);
      if (x >= x0 - 1e-6 && x <= x1 + 1e-6) { e.goTo({ x: Math.min(x1, Math.max(x0, x)), z: tz }); return { ok: true, reason: 'walks along the top' }; }
    }
    const marks = this.host.marks?.() ?? null, walk = this.host.frame()?.walk;
    if (!walk) return { ok: false, reason: 'this stage has no floor to walk on' };
    const tz = Math.min(walk.z[1], Math.max(walk.z[0], z)), [w0, w1] = roamX(walk, tz), wx = Math.min(w1, Math.max(w0, x));
    if (!marks) { this.startFlight(e, null, { x: wx, z: tz, cruise: e.height ?? 0, land: 0 }, { x: wx, z: tz, land: 0 }, null, null); return { ok: true, reason: 'flies down to the floor' }; }
    if (marks.coveredBy) return { ok: false, reason: covers(marks.coveredBy) };
    const on = marks.perchUnder(e.state.x, e.state.z, e.height ?? 0)?.name;
    const r = this.through(e, marks, { x: marks.landNear(marks.freeNear(wx)), z: tz, land: 0 }, on ? [on] : []);
    return r.kind === 'refused' ? { ok: false, reason: r.reason } : { ok: true, reason: 'flies down off the top' };
  }

  /**
   * The names the lane offers for a v2 body. The stage's own names come FIRST (hide and come_back, the depth names, the
   * paths): the daemon keeps a bounded list, and these are what the skill book's fixed rows resolve to. Then the
   * companion's clips: the ones its package offers the brain, in its own words (`brain.clips`), else every clip of a
   * kind the brain may name.
   */
  options(): MoveOption[] {
    const e = this.host.engine();
    if (!e) return [];
    const away = this.isAway(), out: MoveOption[] = [];
    const leave = !this.host.frame() ? 'this stage has no frame yet' : away ? 'it is already off screen' : null;
    out.push({ field: 'action', name: HIDE, text: 'goes off screen on purpose and stays out until told to come back', untilTold: true, start: () => this.hide(), ...(leave ? { refuse: leave } : {}) });
    out.push({ field: 'action', name: COME_BACK, text: 'comes back into the frame after hide', start: () => this.comeBack(), ...(away ? {} : { refuse: 'it is not off screen' }) });
    // Where it can be told to go: five places across the floor, the walls included;
    // depth by the engine's scale; and the paths. A stage with no floor to walk, or a body with no gait, offers no place.
    const cov = this.host.marks?.()?.coveredBy ?? null;
    const noWalk = !this.host.frame()?.walk ? 'this stage has no floor to walk on' : !e.clips.some((c) => c.kind === 'gait') ? 'this body does not walk' : away ? AWAY_REFUSAL : cov ? covers(cov) : null;
    const noDepth = away ? AWAY_REFUSAL : typeof e.setDepth !== 'function' ? NO_DEPTH : null;
    const refuse = (why: string | null) => (why ? { refuse: why } : {});
    for (const name of Object.keys(DEPTH_TEXT) as DepthName[]) out.push({ field: 'action', name, text: DEPTH_TEXT[name], start: () => this.goDepth(name), ...refuse(noDepth) });
    for (const name of Object.keys(PATH_TEXT) as PathName[]) out.push({ field: 'action', name, text: PATH_TEXT[name], start: () => this.startPath(name), ...refuse(name === 'swoop' ? noDepth : name === 'circle' ? noWalk ?? noDepth : noWalk) });
    out.push({ field: 'action', name: SHOWCASE, text: SHOWCASE_TEXT, start: () => this.startShowcase(), ...refuse(away ? AWAY_REFUSAL : typeof e.showcase !== 'function' ? 'this body has no showcase' : null) });
    out.push({ field: 'action', name: CLOSE_UP, text: CLOSE_UP_TEXT, start: () => this.goCloseUp(), ...refuse(noDepth ?? noWalk) });
    const kinds = new Map(e.clips.map((c) => [c.name, c.kind]));
    const offered = (e as { man?: CompanionManifest }).man?.brain?.clips.filter((b) => V2_MOVE_KINDS.includes(kinds.get(b.clip)!));
    const clips = offered?.length ? offered.map((b) => ({ name: b.clip, text: b.does })) : e.clips.filter((c) => V2_MOVE_KINDS.includes(c.kind)).map((c) => ({ name: c.name, text: `${words(c.name)}: ${KIND_TEXT[c.kind]}` }));
    const rests = restEnergies((e as { man?: CompanionManifest }).man);
    for (const c of clips) {
      if (out.some((o) => o.name === c.name)) continue; // a clip named like a stage name: the stage's own wins
      const rest = rests.get(c.name);
      out.push({ field: 'action', name: c.name, text: c.text, start: () => this.play(c.name), ...(rest ? { rests: rest } : {}), ...(away ? { refuse: AWAY_REFUSAL } : {}) });
    }
    for (const name of X_PLACES) out.push({ field: 'place', name, text: PLACE_TEXT[name], holds: 'lands', start: () => this.goPlace(name), ...refuse(noWalk) });
    for (const name of STEP_MOVES) out.push({ field: 'place', name, text: STEP_IS[name], holds: 'lands', start: () => this.goStep(name), ...refuse(noWalk) });
    // The tops of the OBS sources the streamer marked a perch: it flies up and sits.
    // A flier flies up; a ground body with a jump jumps up (leap.ts), on to a top no higher than its jump.
    const reach = this.reach(), marks = this.host.marks?.() ?? null;
    const noReach = away ? AWAY_REFUSAL : !reach ? 'this body does not fly or jump' : null;
    for (const t of marks?.perches ?? []) {
      if (t.zone || out.some((o) => o.name === t.name)) continue; // a zone's top is a face-cam place (below)
      const high = reach === 'leap' && !noWalk && !noReach ? this.tooHigh(e, marks!, t.name) : null;
      const text = reach === 'leap' ? 'the top of that OBS source: it jumps up on to it and sits' : 'the top of that OBS source: it flies up, lands on it and sits';
      out.push({ field: 'place', name: t.name, text, holds: 'lands', start: () => this.goPerch(t.name), ...refuse(noWalk ?? noReach ?? high) });
    }
    this.pictureOptions(e, out, away, noWalk, noReach, refuse);
    return out;
  }

  /**
   * The places of the picture (@nakama/contracts/places): the four air places worked out from the air box now, the
   * three face-cam places from its live box, and the free spot. Each is offered by its contract name; one it cannot
   * reach now carries why (the registry lists only the ones it can).
   */
  private pictureOptions(e: CompanionEngine, out: MoveOption[], away: boolean, noWalk: string | null, noReach: string | null, refuse: (why: string | null) => { refuse?: string }): void {
    const f = this.host.frame(), pb = this.pictureBody(e), z = e.state.z, flies = this.flies(e), zones = f ? this.zones(f) : [];
    const noFrame = away ? AWAY_REFUSAL : !f ? 'this stage has no frame yet' : null;
    const why = (t: PictureTarget | null) => (t && !t.ok ? t.reason : null);
    for (const name of Object.keys(AIR_WANTS) as AirPlace[]) {
      const t = noFrame ? null : airPlace(f!, name, pb, z, flies, zones);
      out.push({ field: 'place', name, text: AIR_TEXT(name), holds: 'hovers', start: () => this.goAir(name), ...refuse(noFrame ?? why(t)) });
    }
    const cam = this.host.camRect?.() ?? null, marks = this.host.marks?.() ?? null, top = this.camTop();
    const noTop = !cam ? NO_CAM : !top ? 'the face cam has no top it can sit on here' : null;
    const high = top && !noWalk && !noReach && this.reach() === 'leap' ? this.tooHigh(e, marks!, top.name) : null;
    out.push({ field: 'place', name: FACECAM_TOP, text: `${PLACE_IS.facecam_top.is}: it ${this.reach() === 'leap' ? 'jumps' : 'flies'} up, lands on it and sits`, holds: 'lands', start: () => this.goFacecamTop(), ...refuse(noFrame ?? noTop ?? noWalk ?? noReach ?? high) });
    const above = noFrame ? null : aboveFacecam(f!, cam, pb, z, flies);
    out.push({ field: 'place', name: ABOVE_FACECAM, text: `${PLACE_IS.above_facecam.is}: it flies there and holds in the air`, holds: 'hovers', start: () => this.goAboveCam(), ...refuse(noFrame ?? why(above)) });
    out.push({ field: 'place', name: BESIDE_FACECAM, text: PLACE_IS.beside_facecam.is, holds: 'lands', start: () => this.goBesideCam(), ...refuse(noFrame ?? (cam ? noWalk : NO_CAM)) });
    const noSpot = noFrame ?? (!f?.walk || (noWalk && !flies) ? SPOT_NO_ROOM : null);
    out.push({ field: 'place', name: SPOT_PLACE, text: SPOT_TEXT, holds: 'lands', start: (at?: PictureSpot) => this.goSpot(at), ...refuse(noSpot) });
  }

  /** The body as the picture needs it, at the size it is drawn at. */
  private pictureBody(e: CompanionEngine): PictureBody {
    const k = this.depth(e).target;
    const lift = Math.max(0, ...((e as { man?: CompanionManifest }).man?.clips ?? []).map((c) => c.lift ?? 0));
    return { r: depthRadius(e.scale) * k, h: e.scale.height * k, rAir: AIR_REACH_SHARE * Math.max(e.scale.length, e.scale.width) * k, lift };
  }
  /** It flies (its package's flight, and an engine that can be sent through the air). */
  private flies(e: CompanionEngine): boolean { return this.body().fly && typeof e.fly === 'function'; }
  /** The no-movement zones on this picture now (NO_MOVE_ZONES on the face cam's live box). */
  private zones(f: StageFrame): MarkedThing[] { return zoneThings(this.host.camRect?.() ?? null, f.sizePx); }

  /** An air place: it flies there and holds in the air. */
  private goAir(name: AirPlace): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), f = this.host.frame();
    if (!e || !f) return { ok: false, reason: 'this stage has no frame yet' };
    if (this.isAway()) return { ok: false, reason: AWAY_REFUSAL };
    return this.goPicture(e, name, airPlace(f, name, this.pictureBody(e), e.state.z, this.flies(e), this.zones(f)), `flies to the ${words(name)} and holds there`);
  }
  /** Just over the face cam, held in the air (above every marked thing under it, the face cam's top first). */
  private goAboveCam(): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), f = this.host.frame();
    if (!e || !f) return { ok: false, reason: 'this stage has no frame yet' };
    const t = aboveFacecam(f, this.host.camRect?.() ?? null, this.pictureBody(e), e.state.z, this.flies(e));
    if (!t.ok) return t;
    const h = this.host.marks?.()?.holdAbove(t.at.x, t.at.z, t.at.y);
    if (h === null) return { ok: false, reason: 'there is no room above the face cam to hover in' };
    return this.goPicture(e, ABOVE_FACECAM, { ...t, at: { ...t.at, y: h ?? t.at.y } }, 'flies up over the face cam and holds there');
  }
  /** The floor beside the face cam, on its open side (the side with more floor to the wall). */
  private goBesideCam(): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), f = this.host.frame(), fl = this.floorAt(), cam = this.host.camRect?.() ?? null;
    if (!e || !f || !fl) return { ok: false, reason: 'this stage has no floor to walk on' };
    if (!cam) return { ok: false, reason: NO_CAM };
    const [a, b] = xBlock(f, cam, [fl.z, fl.z], this.pictureBody(e).r), left = a - fl.x[0] >= fl.x[1] - b;
    if ((left && a <= fl.x[0]) || (!left && b >= fl.x[1])) return { ok: false, reason: 'the face cam leaves no floor beside it' };
    const x = Math.min(fl.x[1], Math.max(fl.x[0], left ? a - 1e-3 : b + 1e-3));
    return this.goPicture(e, BESIDE_FACECAM, { ok: true, at: { x, y: 0, z: fl.z }, air: false }, `goes to the floor beside the face cam, on its ${left ? 'left' : 'right'}`);
  }
  /** The face cam's top on the marked floor: its zone's perch, or the source the streamer marked a perch on its box. */
  private camTop(): MarkedThing | null {
    const cam = this.host.camRect?.() ?? null, marks = this.host.marks?.() ?? null;
    return marks?.perches.find((p) => p.zone || (!!cam && (sameBox(p.rect, cam) || coversCam(p, cam)))) ?? null;
  }
  /** On top of the face cam: the face cam zone's own perch of the marked floor (the same way as any marked top). */
  private goFacecamTop(): MoveStart {
    const top = this.camTop();
    if (!top) { this.endWindow(false); return { ok: false, reason: this.host.camRect?.() ? 'the face cam has no top it can sit on here' : NO_CAM }; }
    const r = this.goPerch(top.name);
    return r.ok ? { ok: true, reason: r.reason.replace(`the top of the ${words(top.name)}`, 'the top of the face cam') } : r;
  }
  /** A spot of the picture: clamped, bent out of every zone, and answered with where it really went (spotReason). */
  private goSpot(at?: PictureSpot): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), f = this.host.frame();
    if (!e || !f) return { ok: false, reason: 'this stage has no frame yet' };
    if (this.isAway()) return { ok: false, reason: AWAY_REFUSAL };
    if (!at) return { ok: false, reason: NO_SPOT_AT };
    const pb = this.pictureBody(e), t = placeSpot(f, at, pb, e.state.z, this.flies(e), this.floorAt(), this.zones(f));
    if (!t.ok) return { ok: false, reason: SPOT_NO_ROOM };
    const r = this.toPoint(e, t.at, t.air);
    if (!r.ok) return r;
    this.placedAt = { name: SPOT_PLACE, at: r.at };
    return { ok: true, reason: spotReason(t.bend, regionAt(f, r.at, pb).words) };
  }
  /** A place of the picture, worked out: refused with its reason, already there, or on its way (and named once it arrives). */
  private goPicture(e: CompanionEngine, name: string, t: PictureTarget, how: string): MoveStart {
    if (!t.ok) return t;
    if (!e.going && !e.flying && this.at(e, t.at)) return { ok: false, reason: 'already there' };
    const r = this.toPoint(e, t.at, t.air);
    if (!r.ok) return r;
    this.placedAt = { name, at: r.at };
    return { ok: true, reason: how };
  }
  /** It stands (or holds) at a point, to a stride. */
  private at(e: CompanionEngine, p: StagePoint): boolean {
    return Math.hypot(e.state.x - p.x, e.state.z - p.z, (e.height ?? 0) - p.y) <= ARRIVE_REACH_M * Math.max(1, this.depth(e).target);
  }
  /**
   * The way to a point of the picture, started: on the floor the way a floor place is reached (over a solid through
   * the air); in the air a flight that crosses above every marked thing it passes and holds there, never landing.
   * Answers the point it really goes to (a covered stretch of floor moves it to the free floor beside it).
   */
  private toPoint(e: CompanionEngine, p: StagePoint, air: boolean): { ok: true; at: StagePoint } | { ok: false; reason: string } {
    const marks = this.host.marks?.() ?? null, up = this.up(e), on = up ? marks?.perchUnder(e.state.x, e.state.z, e.height ?? 0)?.name : undefined, skip = on ? [on] : [];
    if (!air) {
      if (!marks) {
        const run = this.hurry(e); // an ordered place: at its run (B5)
        if (up) this.startFlight(e, null, { x: p.x, z: p.z, cruise: e.height ?? 0, land: 0 }, { x: p.x, z: p.z, land: 0 }, null, null);
        else e.goTo({ x: p.x, z: p.z, ...fast(run) });
        return { ok: true, at: p };
      }
      if (marks.coveredBy) return { ok: false, reason: covers(marks.coveredBy) };
      const free = marks.freeNear(p.x), x = up || marks.between(e.state.x, free) ? marks.landNear(free) : free;
      const run = this.hurry(e); // an ordered place: at its run (B5)
      const r = this.through(e, marks, { x, z: p.z, land: 0 }, skip, null, null, run);
      return r.kind === 'refused' ? { ok: false, reason: r.reason } : { ok: true, at: { x, y: 0, z: p.z } };
    }
    if (!this.flies(e)) return { ok: false, reason: 'this body does not fly' };
    const from = { x: e.state.x, z: e.state.z, y: Math.max(e.height ?? 0, 2 * UP_M) }, to = { x: p.x, z: p.z, land: p.y };
    const r: MarksRoute = marks ? marks.route(from, to, skip) : { kind: 'fly', x: p.x, z: p.z, cruise: Math.max(p.y, e.height ?? 0), land: p.y };
    if (r.kind === 'refused') return { ok: false, reason: r.reason };
    if (r.kind === 'walk') return { ok: false, reason: IN_THE_AIR };
    this.startFlight(e, marks, r, to, null, null, false, true);
    return { ok: true, at: p };
  }

  /** The move lane's host for a v2 body. */
  moveHost(): MoveHost {
    return {
      options: () => this.options(),
      body: () => this.body(),
      scene: () => this.scene(),
      energy: () => this.host.energy(),
      energyWords: () => this.host.engine()?.energyWords() ?? null, // the body's own words for the four energies (E1)
      ...(this.host.energyChoice ? { energyChoice: () => this.host.energyChoice!() } : {}),
      setEnergy: (name) => this.host.setEnergy(name),
      alertBusy: () => !!this.host.engine()?.state.reacting,
      moving: () => this.moving(),
      // A timed hold ends: the life comes back (never while it is out on purpose: hide holds until told; a window's
      // one-shot first plays out its window).
      release: () => { if (this.windowed) this.windowed.release = true; else if (!this.isAway()) this.host.engine()?.hold(false); },
      // A flight is never dropped mid-air (it would hang there): it ends where it was going, and the next move starts from there.
      abandon: () => { this.path = null; const e = this.host.engine(); if (!e?.flying && !e?.hovering) e?.stopGoing(); },
      routing: () => false,
      where: () => this.where(),
      log: (level, msg, ctx) => this.host.log(level, msg, ctx),
    };
  }

  /** The depth as it stands, asking nothing: the contract's answer to a non-depth carries the target, the step and the drawn scale. */
  private depth(e: CompanionEngine): { target: number; step: number; now: number } {
    if (typeof e.setDepth !== 'function') return { target: 1, step: 0, now: 1 };
    const d = e.setDepth(Number.NaN);
    return { target: d.target, step: d.step, now: d.now };
  }

  /**
   * The floor's x range for the size it is drawn at (the walls come in as it grows, `roamAtDepth`: the engine's own
   * rule), and where it stands in the band; null with no floor.
   */
  private floorAt(): { x: [number, number]; z: number } | null {
    const e = this.host.engine(), w = this.host.frame()?.walk;
    if (!e || !w) return null;
    const k = this.depth(e).target, region = Math.abs(k - 1) < DEPTH_SAME ? w : roamAtDepth(w, k, depthRadius(e.scale));
    const z = Math.min(region.z[1], Math.max(region.z[0], e.state.z)), [x0, x1] = roamX(region, z);
    return { x: x1 > x0 ? [x0, x1] : [(x0 + x1) / 2, (x0 + x1) / 2], z };
  }

  /**
   * How far past the walk's end an edge place stops: the walk keeps a whole
   * body length off each wall for every move of its life (a roll, a run's stop), but a body told to the wall stands
   * there, and its drawn body reaches only WALL_REACH_SHARE of that length. Signed: negative at the left wall, 0 elsewhere.
   */
  private wallStop(e: CompanionEngine, name: XPlace): number {
    const out = name === LEFT_EDGE ? -1 : name === RIGHT_EDGE ? 1 : 0;
    return out * (1 - WALL_REACH_SHARE) * depthRadius(e.scale) * this.depth(e).target;
  }

  /**
   * A named place across the floor: it walks there at the depth it stands at, and the lane holds it until told. With
   * marked OBS sources, a place past a solid (or one asked from up on a top) is reached through the air over it, a place
   * a solid covers is the nearest free floor beside it, and a way it cannot take is refused by the solid's name.
   */
  private goPlace(name: XPlace): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), f = this.floorAt();
    if (!e || !f) return { ok: false, reason: 'this stage has no floor to walk on' };
    const marks = this.host.marks?.() ?? null, up = this.up(e);
    if (!e.going && !up && xZone(e.state.x, f.x) === name) return { ok: false, reason: 'already there' };
    const want = xTarget(name, f.x), wall = this.wallStop(e, name);
    if (!marks) {
      const run = this.hurry(e), on = run ? 'runs' : 'walks';
      if (up) this.startFlight(e, null, { x: want, z: f.z, cruise: e.height ?? 0, land: 0 }, { x: want, z: f.z, land: 0 }, null, null); // no solids: straight down
      else e.goTo({ x: want + wall, z: f.z, ...fast(run) });
      this.placed = name;
      return { ok: true, reason: `${up ? 'flies' : on} to the ${words(name)}` };
    }
    if (marks.coveredBy) return { ok: false, reason: covers(marks.coveredBy) };
    const edge = marks.freeNear(want), beside = Math.abs(edge - want) > 1e-6 ? marks.blocked.find((b) => b.span[0] < want && want < b.span[1])?.name ?? null : null;
    const free = beside ? clearOf(marks, edge, want) : edge;
    const x = (up || marks.between(e.state.x, free) ? marks.landNear(free) : free) + (!beside && Math.abs(edge - want) < 1e-6 ? wall : 0); // coming down, its wings keep clear too
    const top = up ? marks.perchUnder(e.state.x, e.state.z, e.height ?? 0)?.name : undefined;
    const run = this.hurry(e), on = run ? 'runs' : 'walks';
    const r = this.through(e, marks, { x, z: f.z, land: 0 }, top ? [top] : [], null, null, run);
    if (r.kind === 'refused') return { ok: false, reason: r.reason };
    this.placed = beside ? null : name;
    const how = r.kind === 'walk' ? on : 'flies', where = beside ? `the floor beside the ${words(beside)} and stops there: it cannot reach the ${words(name)}, the ${words(beside)} covers it` : `the ${words(name)}`;
    return { ok: true, reason: `${how} to ${where}${r.kind === 'fly' && !up ? ', over what is in the way' : ''}` };
  }

  /**
   * A little to the side (@nakama/contracts/places STEP_MOVES): a walk of STEP_SHARE of
   * the floor's width from where it stands, kept on its own free stretch of floor, so it stops short of a wall or a
   * marked solid and says so. Only on the floor: up on a top or in the air it is refused with why.
   */
  private goStep(name: StepMove): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), f = this.floorAt();
    if (!e || !f) return { ok: false, reason: 'this stage has no floor to walk on' };
    if (this.up(e)) return { ok: false, reason: 'it takes steps only on the floor, and it is up off it' };
    const side = name === 'step_right' ? 'right' : 'left', sign = side === 'right' ? 1 : -1, from = e.state.x;
    const want = from + sign * STEP_SHARE * (f.x[1] - f.x[0]), seg = this.host.marks?.()?.segments ?? null;
    const run = seg ? segmentAt(seg, from)?.x ?? f.x : f.x, lo = Math.min(from, Math.max(f.x[0], run[0])), hi = Math.max(from, Math.min(f.x[1], run[1])); // past the walk's end (an edge place's stop) it never steps back the other way
    const x = Math.min(hi, Math.max(lo, want)), short = Math.abs(x - want) > 1e-6;
    if (Math.abs(x - from) < 1e-3) return { ok: false, reason: `there is no room to step to the ${side}: it is already as far as it can go` };
    this.placed = null;
    e.goTo({ x, z: f.z });
    return { ok: true, reason: `takes a few steps to the ${side}${short ? ' and stops where the floor ends' : ''}` };
  }

  /**
   * The way there, started: a walk when the floor between is clear; else through the air (marks.route). From the floor,
   * a body standing too near a solid for its spread wings first walks to the nearest point they clear (a take-off leg,
   * on the path runner), then flies from there. A way it cannot take is returned refused and nothing starts.
   */
  private through(e: CompanionEngine, marks: MarkedFloor, to: { x: number; z: number; land: number }, skip: readonly string[], settle: string | null = null, perch: string | null = null, gait: string | null = null, exact = false): MarksRoute {
    const from = { x: e.state.x, z: e.state.z, y: e.height ?? 0 }, direct = marks.route(from, to, skip), on = exact ? { exact: true } : {};
    if (direct.kind === 'walk') { e.goTo({ x: direct.x, z: direct.z, ...fast(gait), ...on }); return direct; }
    // A flier first walks to where its spread wings clear; a jump walks to its own take-off (leap.ts).
    const tx = from.y > UP_M || !this.body().fly ? from.x : marks.landNear(from.x), r = Math.abs(tx - from.x) > 1e-6 ? marks.route({ ...from, x: tx }, to, skip) : direct;
    // Standing inside a solid's floor span (a run's stop carried it past the free floor's
    // end, beside the face cam), the way from its take-off spot is a walk: it walks out and on, never answered and left.
    if (r.kind === 'walk') { e.goTo({ x: r.x, z: r.z, ...fast(gait), ...on }); return r; }
    if (r.kind !== 'fly') return r;
    const fly = (en: CompanionEngine) => { this.startFlight(en, marks, r, to, perch, settle); };
    if (tx === from.x) fly(e);
    // the take-off walk stays on the clip cards (card C2b, ruling c): the stride lock hands no walk on to a flight
    else { this.path = { name: 'take-off', legs: [(en) => en.goTo({ x: tx, z: from.z, yaw: en.state.yaw, ...fast(gait), clips: true }), fly], legS: 0 }; this.nextLeg(e); }
    return r;
  }

  /** A perch by its name: it flies up over what is in the way, lands on the top, sits; the lane holds it until told. */
  private goPerch(name: string): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), marks = this.host.marks?.() ?? null, t = marks?.perches.find((p) => p.name === name);
    if (!e || !marks || !t) return { ok: false, reason: 'no such perch on this stage now' };
    const reach = this.reach();
    if (!reach) return { ok: false, reason: 'this body does not fly or jump' };
    const z = Math.min(marks.band[1], Math.max(marks.band[0], e.state.z)), stand = marks.perchStand(t, z);
    if (!stand) return { ok: false, reason: `the top of the ${words(name)} has no room for it here` };
    const on = this.up(e) ? marks.perchUnder(e.state.x, e.state.z, e.height ?? 0)?.name : undefined;
    if (on === name && !e.going) return { ok: false, reason: 'already there' };
    const r = this.through(e, marks, { x: stand.x, z, land: stand.y }, on ? [name, on] : [name], this.restPosture(e), name);
    if (r.kind === 'refused') return { ok: false, reason: r.reason };
    return { ok: true, reason: `${reach === 'leap' ? 'jumps' : 'flies'} up to the top of the ${words(name)} and sits on it` };
  }

  /** How it gets up on to a top: it flies, it jumps (its package's jump, a ground body), or neither (null). */
  private reach(): 'fly' | 'leap' | null {
    const e = this.host.engine();
    if (!e || typeof e.fly !== 'function') return null;
    return this.body().fly ? 'fly' : (e.leapReach ?? 0) > 0 ? 'leap' : null;
  }
  /** A perch's top higher than this ground body jumps from where it stands now, by name; else null. */
  private tooHigh(e: CompanionEngine, marks: MarkedFloor, name: string): string | null {
    const t = marks.perches.find((p) => p.name === name), z = Math.min(marks.band[1], Math.max(marks.band[0], e.state.z)), s = t ? marks.perchStand(t, z) : null;
    return s && s.y - (e.height ?? 0) > (marks.body.leap ?? 0) + 1e-6 ? `the top of the ${words(name)} is too high for it to jump on to` : null;
  }

  /** The posture it settles into on a top: its package's first rest loop (a sit), else it stands. */
  private restPosture(e: CompanionEngine): string | null {
    const rest = (e as { man?: CompanionManifest }).man?.cycle.rest ?? [];
    return rest.find((n) => e.clips.some((c) => c.name === n && c.loop)) ?? null;
  }
  /**
   * Cards B4 and B5 ("a place the streamer names is reached by run or fly, never a walk"): every place it is told goes
   * at its run, its package's `locomotion.run`, in view or out of it (B4 had it out of view only); null for a body with
   * no run (it walks: the only gait it has). THE ONE PATH for an ordered place's gait: the life's own wander never comes
   * here, so the idle keeps its walk. The goal is braked (`fast`), so the run stops on the place at any distance.
   */
  private hurry(e: CompanionEngine): string | null {
    const run = (e as { man?: CompanionManifest }).man?.locomotion.run?.clip;
    return run && e.clips.some((c) => c.name === run) ? run : null;
  }
  /** It stands on a top (not the floor). */
  private up(e: CompanionEngine): boolean { return (e.height ?? 0) > UP_M; }
  /** The region it keeps to now (the stage's: its stretch of floor or its top), else the frame's whole walk. */
  private region(): RoamBounds | null { return this.host.region ? this.host.region() : this.host.frame()?.walk ?? null; }

  /**
   * Depth: one step, an end of the range, or back to the default. THE ONE CALL SITE for depth: the engine is asked
   * (`setDepth`) and its answer is said as it is; an ask that changes nothing is refused with why.
   */
  private goDepth(name: DepthName): MoveStart {
    this.endWindow(false);
    const e = this.host.engine();
    if (!e || typeof e.setDepth !== 'function') return { ok: false, reason: NO_DEPTH };
    const before = this.depth(e).target;
    const d = e.setDepth(name === 'nearest' ? DEPTH.near : name === 'farthest' ? DEPTH.far : name === 'default_depth' ? 'default' : name);
    if (!d.ok) return { ok: false, reason: 'not a depth' };
    if (Math.abs(d.target - before) >= DEPTH_SAME) { this.depthOnly = true; return { ok: true, reason: DEPTH_STARTS[name] }; }
    return { ok: false, reason: name === 'default_depth' ? 'already at its default distance' : d.limit === 'far' ? 'already as far as it goes' : d.by === 'walls' ? 'already as near as this stage has room for' : 'already as near as it goes' };
  }

  /**
   * Close-up (the distance axis): the stop is laid on this stage now (distance.ts), and the body walks to the front of
   * the floor under the camera's eye (over a solid the way any place is reached) while it grows to that step. A move
   * like any other: it takes over the one under way, and an alert still cuts in.
   */
  private goCloseUp(): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), f = this.host.frame();
    if (!e) return { ok: false, reason: 'no companion on this stage yet' };
    if (typeof e.setDepth !== 'function') return { ok: false, reason: NO_DEPTH };
    if (this.isAway()) return { ok: false, reason: AWAY_REFUSAL };
    if (!f?.walk) return { ok: false, reason: 'this stage has no floor to walk on' };
    if (this.up(e) || e.flying || e.hovering) return { ok: false, reason: UP_REFUSAL };
    const marks = this.host.marks?.() ?? null;
    if (marks?.coveredBy) return { ok: false, reason: covers(marks.coveredBy) };
    const stop = closeUpStop({ frame: f, walk: marks?.walk ?? f.walk, scale: e.scale, ...(marks ? { things: marks.things, stretchAt: (x: number) => marks.segmentAt(x) } : {}) });
    if (!stop) return { ok: false, reason: 'this stage has no room for it close up and still in view' };
    this.closeUpK = stop.k;
    const d = this.depth(e), reach = ARRIVE_REACH_M * stop.k;
    if (Math.abs(d.target - stop.k) < DEPTH_SAME && !e.going && Math.hypot(e.state.x - stop.x, e.state.z - stop.z) <= reach) return { ok: false, reason: 'already close up' };
    // Exact (card C2b): the stop is laid against the picture's edge, so it is ended ON (the stride lock stopped 0.09 m
    // short of it, and the near foot went 5.3 px off the 2560x1440 canvas).
    if (marks) {
      const r = this.through(e, marks, { x: stop.x, z: stop.z, land: 0 }, [], null, null, null, true);
      if (r.kind === 'refused') return { ok: false, reason: r.reason };
    } else e.goTo({ x: stop.x, z: stop.z, exact: true });
    e.setDepth(stop.k);
    return { ok: true, reason: 'walks right up to the camera' };
  }

  /** The distance level it is at now (distance.ts): a stop arrived on, else null (between two, or on its way). */
  distance(): DistanceLevel | null {
    const e = this.host.engine();
    if (!e || typeof e.setDepth !== 'function' || this.isAway()) return null;
    return distanceLevel(this.depth(e), this.closeUpK);
  }

  /** A path: its legs are laid from where it stands now, and the first one starts. */
  /** Showcase 2: the engine plays it as its life, so an alert still cuts in and a told move ends it. */
  private startShowcase(): MoveStart {
    this.path = null;
    this.depthOnly = false;
    return this.host.engine()?.showcase?.() ? { ok: true, reason: 'shows off for about a minute, then goes back to its energy' } : { ok: false, reason: 'it has no Hyper moves to show' };
  }

  private startPath(name: PathName): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), f = this.floorAt();
    if (!e) return { ok: false, reason: 'no companion on this stage yet' };
    const d0 = this.depth(e).target, x0 = e.state.x;
    let legs: Array<(en: CompanionEngine) => void>;
    if (name === 'swoop') {
      if (typeof e.setDepth !== 'function') return { ok: false, reason: NO_DEPTH };
      const near = e.setDepth(DEPTH.near);
      if (near.ok && Math.abs(near.target - d0) < DEPTH_SAME) return { ok: false, reason: 'already as near as it goes' };
      legs = [(en) => { en.setDepth(d0); }];
    } else {
      if (!f) return { ok: false, reason: 'this stage has no floor to walk on' };
      if (this.up(e) || e.flying) return { ok: false, reason: UP_REFUSAL };
      const cov = this.covered(e);
      if (cov) return { ok: false, reason: covers(cov) };
      // Between marked solids, the path keeps to the stretch of floor it stands on (they are never crossed on foot).
      const own = this.host.marks?.() ? this.region() : null;
      const [l, r] = own ? roamX(own, f.z) : f.x, first = Math.abs(x0 - l) >= Math.abs(x0 - r) ? l : r, second = first === l ? r : l, home = Math.min(r, Math.max(l, x0));
      const go = (x: number) => (en: CompanionEngine) => en.goTo({ x, z: f.z });
      legs = name === 'patrol' ? [go(first), go(second), go(home)] : [
        (en) => { en.setDepth(depthOfStep(Math.round(depthStep(d0)) - CIRCLE_STEPS_BACK)); en.goTo({ x: first, z: f.z }); },
        go(second),
        (en) => { en.setDepth(d0); en.goTo({ x: home, z: f.z }); },
      ];
    }
    this.path = { name, legs, legS: 0 };
    if (name !== 'swoop') this.nextLeg(e);
    return { ok: true, reason: `starts its ${name}` };
  }

  /** Once a frame: the leg in flight has arrived (or took too long), so the next one starts, or the path is over. */
  private stepPath(dt: number): void {
    const p = this.path, e = this.host.engine();
    if (!p) return;
    if (!e || this.isAway()) { this.path = null; return; }
    p.legS += dt;
    if (p.legS >= PATH_LEG_MAX_S) { this.host.log('info', `v2: the ${p.name} ended early (a leg took over ${PATH_LEG_MAX_S} s)`); this.path = null; return; }
    if (this.arrived(e)) this.nextLeg(e);
  }
  private nextLeg(e: CompanionEngine): void {
    const p = this.path, leg = p?.legs.shift();
    if (!p || !leg) { this.path = null; return; }
    p.legS = 0;
    leg(e);
  }
  /** It is where it was sent and drawn at the size it was sent to. */
  private arrived(e: CompanionEngine): boolean {
    const d = this.depth(e);
    return !e.going && Math.abs(d.now - d.target) < DEPTH_SAME;
  }

  /**
   * What is in the scene, by name: the floor, the two walls, then the OBS sources the streamer marked (obstacles and
   * perches) or, while no marks arrive, the streamer's hand-drawn camera when the setup placed one (never both: the
   * marks replace it, so the face cam is never counted twice).
   */
  private scene(): SceneThing[] {
    if (!this.host.frame()?.walk) return [];
    const marked = this.host.marks?.()?.scene() ?? [];
    // The face cam is a no-movement zone, never an OBS source of the marks: named from its live box (the streamer's
    // rectangle, else the world's own adjustable box); a stage that knows no box names the told rectangle as before.
    const box = this.host.camRect ? this.host.camRect() : undefined, f = this.host.frame()!;
    const cam = box === undefined ? (marked.length ? null : this.host.facecam?.() ?? null) : null;
    const markedCam = !!box && !!this.host.marks?.()?.things.some((t) => !t.zone && (sameBox(t.rect, box) || coversCam(t, box))); // the marks name it already
    const facecam = box && !markedCam ? facecamThing({ x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0 }, { w: f.sizePx.widthPx, h: f.sizePx.heightPx }) : cam ? facecamThing(cam.rect, cam.canvasPx) : null;
    // Its top, a perch of its own name (the go_perch row reaches it, as go_facecam on does), unless a marked source is the face cam.
    const top = facecam && this.camTop()?.zone ? [{ name: FACECAM_TOP, kind: 'perch' as const, lands: true, is: PLACE_IS.facecam_top.is }] : [];
    return [{ name: 'floor', kind: 'floor', lands: true }, ...wallThings(this.host.presenter?.() ?? 'obs'), ...marked, ...(facecam ? [facecam] : []), ...top];
  }

  /** Off screen by a side whose way out no marked solid stands in (the nearer one first); refused by the solid's name. */
  private hide(): MoveStart {
    this.endWindow(false);
    const e = this.host.engine(), marks = this.host.marks?.() ?? null;
    if (e && (this.up(e) || e.flying || e.hovering)) return { ok: false, reason: UP_REFUSAL };
    const cov = e ? this.covered(e) : null;
    if (cov) return { ok: false, reason: covers(cov) };
    let edge: 'left' | 'right' | undefined;
    if (e && marks?.blocked.length) {
      const x = e.state.x, near: 'left' | 'right' = x >= 0 ? 'right' : 'left', far = near === 'right' ? 'left' : 'right';
      const inWay = (side: 'left' | 'right') => marks.blocked.find((b) => (side === 'right' ? b.span[1] > x : b.span[0] < x))?.name ?? null;
      const blockNear = inWay(near), blockFar = inWay(far);
      if (blockNear && blockFar) return { ok: false, reason: `the ${words(blockNear)} is in the way out` };
      edge = blockNear ? far : near;
    }
    const r = this.host.leave(edge);
    return r.ok ? { ok: true, reason: `goes off screen by the ${r.edge} edge` } : { ok: false, reason: r.reason === 'away' ? 'it is already off screen' : `it cannot leave here (${r.reason})` };
  }
  private comeBack(): MoveStart {
    this.depthOnly = false;
    return this.host.comeBack() ? { ok: true, reason: 'comes back into the frame' } : { ok: false, reason: 'it is not off screen' };
  }

  /**
   * A move under way: a goal, a road still to play, a one-shot still playing, or walking out or back in. A window's
   * one-shot is not (the lane holds while it plays): a new ask starts at once and replaces it.
   */
  private moving(): boolean {
    const e = this.host.engine(), away = this.host.away();
    if (!e) return false;
    if (this.path) return true;
    const d = this.depth(e);
    if (Math.abs(d.now - d.target) >= DEPTH_SAME) return true; // still growing or shrinking to where it was sent
    if (this.depthOnly) return false; // a depth step is done once its size is: the life's own steps are not the move
    if (this.windowed && !e.going) return false;
    const s = e.state;
    return e.going || s.queue.length > 0 || s.clip !== s.place || away === 'leaving' || away === 'returning';
  }

  private where(): { zone: string; activity: string; screen?: string; distance?: DistanceLevel } {
    const e = this.host.engine(), p = this.host.presence(), away = this.host.away();
    if (!e) return { zone: 'nowhere', activity: 'waiting' };
    // On the floor it is at a named place across (a wall, or a third); on its way out or back in (or wholly outside)
    // it is at the edge. How deep it stands rides the activity's words (the lane's line is `<zone>, <activity>`).
    const f = this.floorAt(), d = this.depth(e), steps = Math.round(d.step);
    // Arrived where it was sent, it is at that place by name (a big body's last stride can end short of a wall's reach).
    const sent = this.placed && f && !e.going && Math.abs(e.state.x - xTarget(this.placed, f.x)) <= ARRIVE_REACH_M * Math.max(1, d.target) ? this.placed : null;
    // Up on a marked top, it is at that perch by its name; in the air between, it is on its way.
    const top = this.up(e) && !e.flying && !e.hovering ? this.host.marks?.()?.perchUnder(e.state.x, e.state.z, e.height ?? 0) ?? null : null, perch = top ? (top.zone ? FACECAM_TOP : top.name) : null; // a marked source on the face cam keeps its own name
    // Arrived at a place of the picture it was sent to, it is there by that name (a spot is `spot`).
    const pic = this.placedAt && !e.going && !e.flying && this.at(e, this.placedAt.at) ? this.placedAt.name : null;
    // Wholly outside the picture without having left on purpose, it is out of view (a body that has run out of
    // the picture says so); its region of the screen rides the line as words.
    const zone = away === 'out' ? 'off_screen' : away ? 'at_the_edge' : p?.where === 'outside' ? 'out_of_view' : e.flying || e.hovering ? pic ?? 'in_the_air' : perch ?? pic ?? (f ? sent ?? xZone(e.state.x, f.x) : 'on_stage');
    const doing = `${words(e.state.clip)}${steps && away === null ? ` (${Math.abs(steps)} ${Math.abs(steps) === 1 ? 'step' : 'steps'} ${steps > 0 ? 'closer' : 'further'} than its default distance)` : ''}`;
    const activity = away === 'leaving' ? 'leaving the frame' : away === 'returning' ? 'coming back' : away === 'out' ? 'waiting off screen' : doing;
    const distance = this.distance(); // the distance axis' level, its own last part of the line (absent between stops)
    return { zone, activity, ...(p?.region ? { screen: p.region.words } : {}), ...(distance ? { distance } : {}) };
  }

  /** The solid that leaves it no floor, while it stands on the floor (null: some floor is free, or it is up). */
  private covered(e: CompanionEngine): string | null { return this.up(e) ? null : this.host.marks?.()?.coveredBy ?? null; }

  /** A flight started through the engine, kept with the floor it was planned on. */
  private startFlight(e: CompanionEngine, floor: MarkedFloor | null, r: { x: number; z: number; cruise: number; land: number; leap?: { from: number; to: number } }, to: Flight['to'], perch: string | null, settle: string | null, life = false, hover = false): void {
    e.fly!({ x: r.x, z: r.z, cruise: r.cruise, land: r.land, settle, ...(r.land > UP_M ? { yaw: 0 } : {}), ...(r.leap ? { leap: r.leap } : {}), ...(hover ? { hover: true } : {}) });
    this.flight = { floor, to, perch, settle, life, ...(hover ? { hover: true } : {}) };
  }
  /** It holds in the air where it is (above every marked thing over it, when there is sky for that), the way kept. */
  private holdUp(e: CompanionEngine, floor: MarkedFloor | null, to: Flight['to'], perch: string | null, settle: string | null, life: boolean, why: string): void {
    if (!this.body().fly) { // a ground body never holds in the air: it stands still where it is, its life held
      this.flight = null;
      if (e.going) e.stopGoing();
      e.hold(true);
      if (this.stuck !== why) { this.stuck = why; this.host.log('warn', `v2: it stands still where it is (${why})`); }
      return;
    }
    const y = e.height ?? 0, h = floor?.holdAbove(e.state.x, e.state.z, y) ?? y;
    e.fly!({ x: e.state.x, z: e.state.z, cruise: h, land: h, hold: true });
    this.flight = { floor, to, perch, settle, life };
    this.host.log('warn', `v2: it holds in the air (${why})`);
  }

  /**
   * Once a frame (fix round 1, findings 2 to 4): the body is kept clear of what the marks are NOW.
   * - A flight planned on another floor (the marks, the frame or the depth changed) is checked against this one: still
   *   clear, it goes on; else it is planned again from where the body is, or it holds in the air, refused by name.
   * - Up on a top that is no longer a marked perch (the mark cleared, the source hidden or gone, OBS gone, another
   *   scene), it flies down to the nearest free floor by the same air route; the lane lets the stale place go itself.
   * - On the floor with nowhere to walk: a flier holds in the air above what covers it; a ground body stands still.
   */
  private keepClear(): void {
    const e = this.host.engine();
    if (!e || typeof e.fly !== 'function' || this.isAway()) return;
    const marks = this.host.marks?.() ?? null;
    if (this.outOfSight(e, marks)) return;
    const fl = this.flight;
    if (fl && !e.flying && !e.hovering) {
      this.flight = null; this.stuck = null;
      if (fl.life) e.hold(false);
      // Card B6: the clip asked in the air starts on the floor it stands on now, not the air's region (none) that the stage
      // lays only on the next frame: with none, B4's check let a roll from the hover run 2.4 m toward the lens, "at the left edge".
      if (fl.after) { e.setRoam(this.region()); fl.after(); }
    }
    else if (fl) { if (fl.floor !== marks) this.replan(e, marks, fl); return; }
    else if (e.flying || e.hovering) return;
    if (this.up(e)) { if (!this.onAPerch(e, marks)) this.comeDown(e, marks); return; }
    this.noFloor(e, marks);
  }
  /**
   * No clear spot where it is (fix round 2, finding 3; and finding 2's solid marked inside its reach): its drawn body
   * overlaps a marked solid, so it is hidden on this frame, before it moves, and nothing it does moves it while hidden.
   * After the hidden beat it comes back at the nearest clear spot (MarkedFloor.clearSpot), where it was going still
   * planned from there; with none (the solid over the whole picture, a strip with no sky for it, a covered floor for a
   * body that does not fly) it stays hidden until one is left. True: it is hidden (the rest of the frame's check waits).
   */
  private outOfSight(e: CompanionEngine, marks: MarkedFloor | null): boolean {
    const h = this.host;
    if (!h.hidden || !h.hide || !h.show) return false;
    const at = { x: e.state.x, z: e.state.z, y: e.height ?? 0 }, by = h.hidden();
    if (!by) {
      const hit = marks?.blockedAt(at.x, at.z, at.y) ?? null;
      if (!hit) return false;
      h.hide(hit);
      this.still(e, at.y);
      h.log('warn', `v2: it hides (the ${words(hit)} leaves it no clear spot where it is)`);
      return true;
    }
    if (e.going) this.still(e, at.y); // nothing it is told moves it while hidden
    if ((h.hiddenSeconds?.() ?? HIDE_BEAT_S) < HIDE_BEAT_S) return true;
    const spot = marks ? marks.clearSpot(at.x, at.z, at.y) : at;
    if (!spot || typeof e.placeAt !== 'function') return true;
    e.placeAt(spot.x, spot.z, spot.y);
    h.show();
    h.log('info', 'v2: it comes back where it is clear');
    const fl = this.flight;
    this.flight = null;
    this.pinned = false;
    if (spot.y > UP_M) {
      this.holdUp(e, marks, fl?.to ?? { x: spot.x, z: spot.z, land: 0 }, fl?.perch ?? null, fl?.settle ?? null, true, 'it came back in the air');
      this.flight!.floor = null; // where it was going is planned again from here on the next check
    } else e.hold(false);
    return false;
  }
  /** It keeps still where it is: in the air it holds there, on the floor it stops and its life waits. */
  private still(e: CompanionEngine, y: number): void {
    if (y > UP_M && e.fly) { e.fly({ x: e.state.x, z: e.state.z, cruise: y, land: y, hold: true }); return; }
    if (e.going) e.stopGoing();
    e.hold(true);
  }

  /** It stands on a marked perch's top: one at its height, its top's run (a little wider) under it. */
  private onAPerch(e: CompanionEngine, marks: MarkedFloor | null): boolean {
    const f = this.host.frame(), y = e.height ?? 0, { x, z } = e.state;
    if (!marks || !f) return false;
    return marks.perches.some((t) => { const top = topAt(f, t.rect, z); return Math.abs(top.y - y) < ON_TOP_M && x >= top.x[0] - ON_TOP_M && x <= top.x[1] + ON_TOP_M; });
  }
  private comeDown(e: CompanionEngine, marks: MarkedFloor | null): void {
    const from = { x: e.state.x, z: e.state.z, y: e.height ?? 0 };
    this.host.log('info', 'v2: the top it stood on is no longer marked: it flies down to the floor');
    if (!marks) { this.startFlight(e, null, { x: from.x, z: from.z, cruise: from.y, land: 0 }, { x: from.x, z: from.z, land: 0 }, null, null, true); return; }
    const z = Math.min(marks.band[1], Math.max(marks.band[0], from.z));
    this.replan(e, marks, { floor: marks, to: { x: from.x, z, land: 0 }, perch: null, settle: null, life: true });
  }
  /** The rest of a flight's way on this floor (the floor it was planned on is gone): kept, planned again, or held. */
  private replan(e: CompanionEngine, marks: MarkedFloor | null, fl: Flight): void {
    const from = { x: e.state.x, z: e.state.z, y: e.height ?? 0 };
    let to = fl.to, perch = fl.perch, settle = fl.settle;
    if (perch) {
      const t = marks?.perches.find((p) => p.name === perch), s = t ? marks!.perchStand(t, to.z) : null;
      if (s) to = { x: s.x, z: s.z, land: s.y };
      else { this.host.log('info', `v2: the ${words(perch)} is no longer marked: it comes down on the floor`); perch = null; settle = null; to = { x: from.x, z: to.z, land: 0 }; }
    }
    if (to.land <= UP_M && marks && !fl.hover) {
      if (marks.coveredBy) { this.holdUp(e, marks, to, null, null, true, covers(marks.coveredBy)); return; }
      to = { ...to, x: marks.landNear(marks.freeNear(to.x)) };
    }
    const r: MarksRoute = marks ? marks.route(from, to, perch ? [perch] : []) : { kind: 'fly', x: to.x, z: to.z, cruise: from.y, land: to.land };
    if (r.kind === 'walk') { this.flight = null; e.goTo({ x: r.x, z: r.z }); return; } // it had not left the floor
    if (r.kind === 'refused') { this.holdUp(e, marks, to, perch, settle, fl.life, `the way is shut: ${r.reason}`); return; }
    const p = e.airPlan;
    if (p && !p.hold && near(p.x, r.x) && near(p.z, r.z) && near(p.land, r.land) && r.cruise <= p.cruise + 1e-6) { fl.floor = marks; return; } // still clear
    this.startFlight(e, marks, r, to, perch, settle, fl.life, fl.hover);
  }
  /** Nowhere to walk on the floor (no free stretch): a flier holds above what covers it; a ground body stands still. */
  private noFloor(e: CompanionEngine, marks: MarkedFloor | null): void {
    const cov = marks?.coveredBy ?? null;
    if (!cov) { if (this.pinned) { this.pinned = false; e.hold(false); this.host.log('info', 'v2: there is floor to walk on again'); } return; }
    const h = this.body().fly ? marks!.holdAbove(e.state.x, e.state.z) : null;
    if (h !== null && h > UP_M) { this.pinned = false; this.holdUp(e, marks, { x: e.state.x, z: e.state.z, land: 0 }, null, null, true, covers(cov)); return; }
    if (!this.pinned) { this.pinned = true; if (e.going) e.stopGoing(); this.host.log('warn', `v2: ${covers(cov)}: it stands still where it is`); }
    e.hold(true); // its life waits (a release given meanwhile is taken back here) until floor is free again
  }

  private body(): BodyAbilities {
    // What the package says of itself: a gait means it walks, and a flight block (`locomotion.flight`) means its air
    // clips play (the engine finds its own way up and down through the package's transitions).
    const e = this.host.engine(), walk = !!e?.clips.some((c) => c.kind === 'gait');
    const fly = companionCanFly((e as { man?: CompanionManifest } | null)?.man);
    return { walk, fly, hover: fly, land: fly };
  }

  private isAway(): boolean { const a = this.host.away(); return a === 'leaving' || a === 'out'; }

  private answer(name: string, r: EnginePlay): MoveStart {
    return r.ok ? { ok: true, reason: `plays ${words(name)}` } : this.refused(name, r);
  }
  /** A refusal answers EnginePlay's reason; an unknown name is logged once (a brain repeating it does not flood the log). */
  private refused(name: string, r: Extract<EnginePlay, { ok: false }>): MoveStart {
    const key = `${name}:${r.reason}`;
    if (!this.told.has(key)) { this.told.add(key); this.host.log('warn', `v2: '${name.slice(0, 40)}' refused (${r.reason})`); }
    return { ok: false, reason: r.reason };
  }
}
