/**
 * THE seam (port S3, frozen): one `CompanionEngine` drives a v2 companion. The stage (stageHost.ts) and the brain's door
 * (S6) talk to a v2 body only through it; S4 (face, look, loudness) and S5 (alerts) fill its verbs unchanged.
 * On top of the clip, every frame: sway, look-at, the face (jaw, mouth, blink, emotions) and the springs (port S4).
 * The life is the manifest's tour (`cycle.tour`), on from the start; `play` and `goTo` hold it (as the authoring pipeline's buttons do),
 * `hold(false)` starts it again from its first step (the authoring pipeline's "A day").
 */
import * as THREE from 'three';
import { companionCanFly, type ClipKind, type CompanionManifest, type EnergyWords, type ManifestClip, type ManifestScale } from '@nakama/contracts/companion';
import type { RoamBounds } from '../behaviour.ts';
import { type CompanionEnergy, type CompanionRange, type TaskName } from '@nakama/contracts/avatar';
import { hasTaskSet, isTaskShot, pickTaskClip, taskClips } from '../package/taskLabels.ts';
import { taskPace } from './tasks.ts';
import { Body } from './body.ts';
import { clipNamed } from '../package/manifestV2.ts';
import { energyTour } from './moods.ts';
import { SHOWCASE_S, showcaseTour } from './baseSet.ts';
import { seededRandom } from '../machine.ts';
import { Pose } from './pose.ts';
import { FaceLayer, atlasFrames, buildFacePatches } from './face.ts';
import { LookLayer } from './look.ts';
import { SwayLayer } from './sway.ts';
import { ThinkLayer } from './think.ts';
import { Springs } from './springs.ts';
import { exaggerateClips, toonify } from './shape.ts';
import { DepthLayer, type DepthTarget, type EngineDepth } from './depth.ts';
import { AIR_LIFT_S } from './body.ts';
import { AirRoute, type AirPlan } from './air.ts';
import { LEAP_REACH_JUMPS, LeapRoute } from './leap.ts';
import { IdleLife, LIFE_FACE, LIFE_SETTLE } from './idle/idleLife.ts';
import { idleTableFor } from './idle/table.ts';
import { StepTurn } from './turn/stepTurn.ts';
import { turnSet, turnTableFor } from './turn/table.ts';
import { GroundTravel } from './gait/travel.ts';
import { gaitTableFor } from './gait/table.ts';
export type { AirPlan } from './air.ts';
export type { DepthTarget, EngineDepth } from './depth.ts';

/** The face's and the sway's own random stream on a seeded engine (a test's): their draws never move the body's. */
const LIFE_SEED = 0x5eed4;

/** Above this ground height (metres) the body stands on something, not on the floor. */
export const HEIGHT_EPS_M = 1e-3;

/** Showcase 2 ends by this many seconds whatever happens (its tour is about SHOWCASE_S; a told move between may restart it). */
export const SHOWCASE_MAX_S = SHOWCASE_S * 1.5;

/** The most one frame advances the body, seconds (the authoring pipeline's page caps its frame the same). */
export const MAX_ENGINE_STEP_S = 0.1;

export interface EngineState {
  /** The clip playing now. */
  clip: string;
  /** The loop the body is in, or is on its way to. */
  place: string;
  /** The clips still to come on the road it was asked. */
  queue: readonly string[];
  reacting: boolean;
  x: number; z: number; yaw: number; speed: number;
}
export type EnginePlay = { ok: true } | { ok: false; reason: 'unknown-clip' | 'no-route' | 'reacting' };
/** `no-task-set`: this package has no variations for that task, so the life is left as it was. `reacting`: an alert has the body. */
export type TaskAnswer = { ok: true; task: TaskName | null; clip: string | null } | { ok: false; reason: 'no-task-set' | 'reacting' };
/** `brake`: once it arrives it leaves its gait at once, not on the gait's next footfall, so a run stops on the goal (an ordered place, card B5; body.ts `Goal.brake`). */
/**
 * `clips` (card C2b, ruling c): the clip cards carry it, never the stride lock (a take-off walk; body.ts `Goal.clips`).
 * `exact` (card C2b): it ends ON the spot, the last centimetres settled on at the heading it arrives with (a stance with
 * no turn): the stride lock stops within its stop and half a stride of a spot, and a close-up's spot is the picture's edge.
 * Only a body the lock can carry: the clip cards' own arrival is left as it was.
 */
interface EngineGoal { x: number; z: number; gait?: string; stop?: number; yaw?: number; brake?: boolean; clips?: boolean; exact?: boolean; then?: () => void }
interface EngineAlert {
  outcome: 'playing' | 'queued' | 'dropped' | 'unknown'; clip?: string;
  /** The alert's own identity (playing or queued): `reaction().seq` carries the same number once its reaction is under way. */
  seq?: number;
}

export interface CompanionEngine {
  readonly manifest: 2;
  readonly id: string;
  readonly object: THREE.Object3D;
  readonly state: EngineState;
  /** Every clip by its own name; `baseRow`: the base-set row it also answers to (`play` resolves it, manifestV2 `clipNamed`). */
  readonly clips: ReadonlyArray<{ name: string; kind: ClipKind; loop: boolean; baseRow?: string }>;
  update(dt: number): void;
  play(name: string): EnginePlay;
  goTo(goal: EngineGoal): void;
  stopGoing(): void;
  alert(kind: string): EngineAlert;
  /** The voice's loudness, 0..1, once a frame: the jaw opens with it and the mouth picks its frame. */
  setLoudness(level: number, round?: boolean): void;
  /** Where the head looks, a world point (null: ahead); the manifest's look-at joints turn toward it within their limits. */
  setLookTarget(target: { x: number; y: number; z: number } | null): void;
  hold(on: boolean): void;
  readonly holding: boolean;
  /**
   * What it does by itself at this energy and range (moods.ts): the base set's draw for a labelled body, the mood pool's
   * tour, or the day at this cadence. The range (absent: everywhere) narrows the picks: under Ground nothing lifted.
   */
  setEnergy(energy: CompanionEnergy, range?: CompanionRange): void;
  readonly energy: CompanionEnergy;
  /**
   * One task over the energy (package/taskLabels.ts). `null` clears it and the energy's life returns.
   * A package with no Tasks set, or no variations for this task, ignores it. Optional: a stand-in engine has none.
   */
  setTask?(state: TaskName | null): TaskAnswer;
  /** The task showing now, or null when the energy's own life is showing. */
  readonly task?: TaskName | null;
  /**
   * Showcase 2 (baseSet.ts `showcaseTour`): about a minute of its Hyper one-shots and dances, each once, then back to the
   * energy it left. False when it has none to show. Optional: a stand-in engine has none.
   */
  showcase?(): boolean;
  /** Showcase 2 is under way. */
  readonly showing?: boolean;
  /** What each energy is for on this body (the manifest's `energy`, energyWords.ts); null: it has none. */
  energyWords(): EnergyWords | null;
  /** On its way to a goal (port S6a: the move lane's "still moving"). */
  readonly going: boolean;
  /** A one-shot that would end outside its roam region (false with no region, or for a loop). */
  wouldLeave(name: string): boolean;
  /**
   * Where to stand and face so the whole move of one-shot `name` lands inside its roam region (card B4: its take-off and
   * landing counted); null when no spot of the region has room. Optional: a body without it is judged by `wouldLeave` only.
   */
  startInside?(name: string): { x: number; z: number; yaw: number } | null;
  /** Its measurements, metres (the manifest's `scale`): the stage lays its frame out from them. */
  readonly scale: ManifestScale;
  /** The region its tour keeps to (the stage frame's walk bounds, metres); null: it roams free (as the authoring pipeline's page does, with its follow camera). */
  setRoam(bounds: RoamBounds | null): void;
  /**
   * The top of its head now, a world point written into `out` (the speech bubble rides it): the look-at chain's head
   * joint, raised by the rig's own rest gap from that joint to the manifest's height. Null when the rig has no head joint.
   */
  crownAt(out: THREE.Vector3): THREE.Vector3 | null;
  /**
   * Depth through scale (finding 5; the contract is frozen on its card, types in depth.ts): a scale against its default
   * size (1), or one step `closer` / `further`, or back to the `default`. It eases there about its feet, its lift held,
   * the walls coming in as it grows; the answer names the end it stands on and whether the ask was held there.
   */
  setDepth(to: DepthTarget): EngineDepth;
  /**
   * The thinking beat (think.ts): on while the brain composes a reply, off at the first sound or the turn's end. On a
   * body idle on its base it may also play one of the manifest's `cycle.think` clips, handed back to base when off.
   */
  setThinking(on: boolean): void;
  /**
   * Speaking ('speaking'), being spoken to ('listening'), or neither: on Idle its life director's
   * clocks stand still and no act starts while it is set, and it looks at the viewer. Optional: a stand-in has no life.
   */
  setAttend?(v: 'speaking' | 'listening' | null): void;
  /** Where the viewer is (world), for the Idle life's look at the viewer; null when unknown. */
  setViewer?(at: { x: number; y: number; z: number } | null): void;
  readonly thinking: boolean;
  /** One play of clip `name`, seconds; null for an unknown clip. */
  clipSeconds(name: string): number | null;
  /** The small variations a reply's move rotates through (the manifest's `variants`); none listed: the clip alone. */
  variantsOf(name: string): readonly string[];
  /**
   * The one-shot under way, an alert's reaction included (`reacting`): its name, seconds still to play, and whether it is
   * off the ground now; null on a loop.
   */
  underWay(): { name: string; left: number; airborne: boolean; reacting?: boolean } | null;
  /**
   * The one-shot under way gives way now (a move window's end): to the base through its fade; a reaction ends as its
   * clip running out would end it (the next waiting reaction, else back where the alert found it). False with none to cut.
   */
  cutToBase(): boolean;
  /** The alert reaction under way: its event, its clip, and which alert it is (`seq`, the number `alert` answered it with); null with none. */
  reaction?(): { kind: string; name: string; seq: number } | null;
  /** Shows one of the face's emotions for `seconds` (0: let it go); false when it has none so named. Optional: a stand-in has no face. */
  emote?(name: string, seconds?: number): boolean;
  /** The emotions the face declares (the manifest's `face.emotions`); none without a face. */
  emotions?(): readonly string[];
  /**
   * Through the air to a point (air.ts): up in the hover to `cruise`, across, down on to `land` (0 the floor, a perch's
   * top otherwise), then the posture named. A body with no flight goes by its package's jump instead (leap.ts: the plan
   * carries `leap`, where it takes off and touches down; never a hold). False with neither. Optional: a stand-in engine has none.
   */
  fly?(plan: AirPlan): boolean;
  /** How high it can jump on to a top, metres at its default size (leap.ts); 0: it has no jump, or it flies instead. */
  readonly leapReach?: number;
  /** The height of the ground under it, metres (0 on the floor; a perch's top while it stands there). */
  readonly height?: number;
  /** An air route is under way (on its way somewhere; a hold in the air is not). */
  readonly flying?: boolean;
  /** It holds in the air where it is (an air route's `hold`), until another plan replaces it. */
  readonly hovering?: boolean;
  /** The air route under way or holding (its plan, as the engine runs it), null with none. */
  readonly airPlan?: Readonly<AirPlan> | null;
  /**
   * Puts the body at a point, standing still, nothing under way (fix round 2: only while it is hidden, to bring it back
   * where its drawn body is clear of every marked solid). Optional: a stand-in engine has none.
   */
  placeAt?(x: number, z: number, y: number): void;
  dispose(): void;
}

export interface EngineOptions {
  random?: () => number;
  energy?: CompanionEnergy;
  tourHook?: (name: string, tour: Body['tour']) => boolean;
  /** The S9 A/B: springs and face patches start on unless switched off here (each can be switched later). */
  springs?: boolean;
  patches?: boolean;
  warn?: (msg: string) => void;
  /** Anisotropic filtering on the model's colour textures at dress (rendering review L3; the renderer passes 4, within its GPU's max). Absent: as loaded. */
  anisotropy?: number;
  /** The turn set (card C1, the table's `turn.use`): `v6` the stepped turn, `old` the turn clips scaled to the angle. Absent: the table's own. */
  turnUse?: string;
  /**
   * Card C2: what carries the body on the ground. `lock` (the default since C2b): the stride lock (gait/), for a companion
   * with gait data and C1's legs and stepped turn; `clips`: the clip cards, as before C2. A companion without leg data keeps the clips.
   */
  travelUse?: 'lock' | 'clips';
}

/** The engine over the authoring pipeline's body: the manifest, its clips by name, the model it moves. */
export class V2Engine implements CompanionEngine {
  readonly manifest = 2 as const;
  readonly body: Body;
  readonly mixer: THREE.AnimationMixer;
  readonly clips: ReadonlyArray<{ name: string; kind: ClipKind; loop: boolean; baseRow?: string }>;
  /** The rest pose and the turns on top of the clip, shared by every layer below. */
  readonly pose: Pose;
  /** The small life on top of the clip, each null when the manifest has no block for it. */
  readonly face: FaceLayer | null;
  readonly look: LookLayer | null;
  readonly sway: SwayLayer | null;
  readonly springs: Springs | null;
  /** The thinking beat on top of the clip (always built: with no look-at it still breathes). */
  readonly think: ThinkLayer;
  /** This turn's `cycle.think` clip: 'open' until the beat shows, then the clip it asked (null: none, or spent). */
  private thinkClip: string | null | 'open' = null;
  private thinkTurn = 0;
  private loud = { level: 0, round: false };
  private lookAt: { x: number; y: number; z: number } | null = null;
  private energyNow: CompanionEnergy;
  /** The task layer over the energy. Null: the energy's own life. */
  private taskNow: { name: TaskName; clip: string; shot: boolean; seen: boolean } | null = null;
  /** The last variation played for each task, so the next draw is not the same one. */
  private readonly lastTaskClip = new Map<TaskName, string>();
  private patchesWanted: boolean;
  /** L3: the anisotropy dress gives the colour textures (0: none). */
  private readonly anisotropy: number;
  /** The head joint and how far its crown sits above it (metres, world up), measured on the rest pose; null without one. */
  private readonly head: { joint: THREE.Object3D; lift: number } | null;
  /** Idle's three life layers (idle/): null for a companion with no Idle table (it keeps its base-set tour on Idle). */
  readonly idleLife: IdleLife | null;
  private readonly lifeLook = new THREE.Vector3();
  private readonly stageLook = new THREE.Vector3();
  private viewerAt: THREE.Vector3 | null = null;
  /** Depth through scale (depth.ts): eased after the body moves, every frame. */
  readonly depthLayer: DepthLayer;
  /** The stepped turn on the spot and the foot lock (card C1): null for a companion with no turn table, or one set to `old`. */
  readonly turn: StepTurn | null;
  /** The stride lock's ground travel (card C2): null unless `travelUse: 'lock'` and the companion has its gait data and C1's turn. */
  readonly travel: GroundTravel | null;
  private readonly viewerLocal = new THREE.Vector3();
  private readonly was = { x: 0, z: 0 };

  constructor(readonly man: CompanionManifest, clips: ReadonlyMap<string, THREE.AnimationClip>, readonly object: THREE.Object3D, opts: EngineOptions = {}) {
    this.mixer = new THREE.AnimationMixer(object);
    const meta = new Map<string, ManifestClip>(man.clips.map((c) => [c.name, c]));
    this.clips = man.clips.map((c) => ({ name: c.name, kind: c.kind, loop: c.loop, ...(c.baseRow ? { baseRow: c.baseRow } : {}) }));
    this.pose = new Pose(object); // the rest pose, read before any clip plays
    this.head = restCrown(man, this.pose, object);
    const life = opts.random ? seededRandom(LIFE_SEED) : Math.random;
    const restOf = (j: string) => this.pose.bones[j]?.quaternion.clone() ?? null;
    const played = man.exaggerate ? exaggerateClips(clips, man.clips, man.exaggerate, restOf) : clips;
    this.face = man.face ? new FaceLayer(man.face, this.pose, life) : null;
    this.look = man.lookAt ? new LookLayer(man.lookAt, this.pose) : null;
    this.sway = man.sway ? new SwayLayer(man.sway, this.pose, life) : null;
    this.think = new ThinkLayer(man.lookAt ?? null, this.pose, life);
    this.springs = man.springs ? new Springs(man.springs, this.pose.bones, object, opts.warn) : null;
    if (opts.springs === false) this.springs?.setOn(false);
    this.patchesWanted = opts.patches !== false;
    this.anisotropy = opts.anisotropy ?? 0;
    // The tour's special steps: Idle life's own settle, the rest the stage's (none given: each is done at once).
    const hook = opts.tourHook, tourHook = (name: string, tour: Body['tour']) => (name === LIFE_SETTLE ? this.idleLife?.settling() ?? false : name === LIFE_FACE ? this.idleLife?.facing() ?? false : hook ? hook(name, tour) : false);
    this.body = new Body(man, played, meta, this.mixer, { node: object, root: object.getObjectByName(man.skeleton.root) ?? null, ...(opts.random ? { random: opts.random } : {}), tourHook });
    const table = idleTableFor(man.id), look = this.look;
    this.idleLife = table ? new IdleLife(table, man, this.body, {
      bones: this.pose.bones, addTurn: (j, a, d) => this.pose.addTurn(j, a, d), node: object, height: man.scale.height,
      // the life's look lets go to the stage's own target, if it gives one
      look: look ? (t) => { look.target = t ? this.lifeLook.copy(t) : this.lookAt ? this.stageLook.set(this.lookAt.x, this.lookAt.y, this.lookAt.z) : null; } : null,
    }, !!opts.random) : null;
    // Card C1: the legs and the stepped turn as data, per companion; a companion without them (or set to `old`) keeps the old turn.
    const tt = turnTableFor(man.id), ts = tt ? turnSet(tt, opts.turnUse) : null;
    const legs = tt ? [...tt.contacts, ...tt.legs.flatMap((l) => [l.upper, l.lower, l.end])] : [], missing = legs.filter((n) => !this.pose.bones[n]);
    if (tt && ts && missing.length) opts.warn?.(`turn: ${man.id} has no ${missing.join(', ')}; it keeps the old turn`);
    this.turn = tt && ts && !missing.length ? new StepTurn(tt, ts, man, played, this.mixer, this.pose.bones, object, this.body) : null;
    this.body.spot = this.turn;
    if (this.idleLife && this.turn) this.idleLife.spot = this.turn;
    // Card C2b: the stride lock carries it on the ground unless the clips are asked for, when the companion has its gait data and legs
    const gt = opts.travelUse !== 'clips' && this.turn && tt && ts && man.locomotion.walk && played.has(man.locomotion.walk.clip) ? gaitTableFor(man.id) : null;
    this.travel = gt ? new GroundTravel(gt, tt!, ts!, this.turn!, man, played, this.mixer, this.pose.bones, object, this.body) : null;
    if (this.travel) { this.body.travel = this.travel; this.turn!.driver = this.travel; }
    this.energyNow = opts.energy ?? 'calm';
    this.body.playClip(man.base);
    this.body.tour.on = true;
    this.body.refill = () => this.nextDay();
    this.depthLayer = new DepthLayer(man.scale, object, object.getObjectByName(man.skeleton.root) ?? null, AIR_LIFT_S * this.body.S);
  }

  get id(): string { return this.man.id; }
  get state(): EngineState {
    const b = this.body, a = b.actor;
    // under the stride lock: the gait its legs carry it in (card C2b)
    return { clip: b.gaitNow, place: b.placeOrGait(), queue: [...b.director.queue], reacting: !!b.director.react, x: a.x, z: a.z, yaw: a.yaw, speed: a.speed };
  }
  get holding(): boolean { return !this.body.tour.on; }
  get energy(): CompanionEnergy { return this.energyNow; }
  get task(): TaskName | null { return this.taskNow?.name ?? null; }
  energyWords(): EnergyWords | null { return this.man.energy ?? null; }
  /** The inputs as last given. */
  get loudness(): { level: number; round: boolean } { return this.loud; }
  get lookTarget(): { x: number; y: number; z: number } | null { return this.lookAt; }

  /** One frame, in the authoring pipeline's order: the body (director, mixer, travel), then on top of the clip the sway, the look, the face, the springs last. */
  update(dt: number): void {
    const d = Math.min(MAX_ENGINE_STEP_S, Math.max(0, dt)), b = this.body;
    if (this.show && !b.director.react && (this.show.t += d) >= SHOWCASE_MAX_S) this.endShowcase(); // an alert's time is not the show's
    const IL = this.idleLife, T = this.turn, lc = IL ? IL.ctx(b.tour.on && !this.air && !b.goal && !b.director.react && !this.show && !T?.busy, this.viewerAt, !!this.lookAt) : null;
    if (IL) IL.viewerYaw = T && this.viewerAt ? this.viewerYaw : null;
    b.viewer = this.viewerAt ? (T ? this.viewerYaw : this.viewerBearing) : null; // a rest turns to the screen
    IL?.frame(d, this.face);
    T?.restore(); // the foot lock's bend and the turn's lead let go: the joints as the clips leave them
    if (IL && lc) { IL.layer.restore(); IL.layer.before(d, lc); } // the joints as the clips left them, and where it looks
    const air = this.air;
    if (air && !air.step(d) && this.air === air) { // a route's own end may have started the next one
      this.air = null;
      if (this.lifeAfterAir) { this.lifeAfterAir = false; this.hold(false); }
    }
    b.step(d);
    this.taskStep();
    this.depthLayer.step(d, b);
    const m = b.meta.get(b.clipName);
    this.sway?.step(d, m?.kind, b.actor.speed, b.S);
    this.look?.step(d, b.clipName, m?.eyes);
    this.thinkClipStep();
    this.think.step(d, b.clipName, m?.eyes);
    if (this.thinkClip !== null && !this.think.thinking) this.handBackThink(); // the layer's dead-man stop fired
    this.face?.step(d, m?.eyes);
    this.springs?.step(d);
    if (IL && lc) IL.layer.after(d, lc); // breath, weight, tail: on the finished pose
    if (T) { // card C1: the lead, the foot lock, the drop and the slide meter, on the finished pose
      const a = b.actor, moved = Math.hypot(a.x - this.was.x, a.z - this.was.z); this.was.x = a.x; this.was.z = a.z;
      T.after(d, IL && lc?.on ? IL.layer : null, moved);
    }
  }

  /** The bearing from the middle of the feet to the viewer, in the body's own space (card C1: the turn to camera). */
  private readonly viewerYaw = (): number => {
    const v = this.viewerLocal.copy(this.viewerAt!), m = this.turn!.feetMiddle();
    this.object.parent?.worldToLocal(v);
    return Math.atan2(v.x - m.x, v.z - m.z);
  };
  /** The same bearing from where the body stands, for a companion with no stepped turn (no feet table to measure from). */
  private readonly viewerBearing = (): number => {
    const v = this.viewerLocal.copy(this.viewerAt!), a = this.body.actor;
    this.object.parent?.worldToLocal(v);
    return Math.atan2(v.x - a.x, v.z - a.z);
  };

  /**
   * Dresses the model once it is placed, still in its rest pose (before the first update): the toon shading when the
   * manifest asks, then the face patches cut from its own skin, each atlas frame a view of `atlas` (null: no patches).
   * Returns how many patches it built.
   */
  dress(atlas: THREE.Texture | null): number {
    let mesh: THREE.SkinnedMesh | null = null;
    this.object.traverse((o) => { if (!mesh && (o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
    if (!mesh) return 0;
    const toon = this.man.shading?.mode === 'toon' ? toonify(mesh, this.man.shading) : null;
    if (this.anisotropy > 1) sharpenColour(this.object, this.anisotropy); // before the face patches: the model's own maps only
    const F = this.man.face;
    if (!this.face || !F || !atlas) return 0;
    this.face.patches = buildFacePatches(mesh, F, this.body.S, atlasFrames(atlas, F.atlas), toon?.gradient ?? null, this.object);
    this.face.setPatches(this.patchesWanted);
    return this.face.patches.length;
  }

  /** The S9 A/B switches: the springs (the authoring pipeline's Physics button) and the face patches (the jaw still moves without them). */
  setPhysics(on: boolean): void { this.springs?.setOn(on); }
  get physics(): boolean { return !!this.springs?.on; }
  setFacePatches(on: boolean): void { this.patchesWanted = on; this.face?.setPatches(on); }
  get facePatches(): boolean { return this.patchesWanted && !!this.face?.patches.length; }

  /** Shows one of the manifest's emotions (its eye and mouth frames) for `seconds`; false when it declares none so named. */
  emote(name: string, seconds?: number): boolean { return this.face?.emote(name, seconds) ?? false; }
  emotions(): readonly string[] { return this.face?.emotions ?? []; }
  reaction(): { kind: string; name: string; seq: number } | null {
    const r = this.body.director.react;
    return r && r.name && r.seq !== undefined ? { kind: r.kind, name: r.name, seq: r.seq } : null;
  }

  play(asked: string): EnginePlay {
    const b = this.body, name = clipNamed(this.clips, asked);
    if (!name) return { ok: false, reason: 'unknown-clip' };
    if (b.director.react) return { ok: false, reason: 'reacting' };
    this.dropAir();
    this.holdLife();
    b.goal = null;
    if (!b.ask(name)) return { ok: false, reason: 'no-route' };
    b.fit(name); // card B4: its whole move stays inside its region, played smaller where it has not the room
    return { ok: true };
  }

  goTo(goal: EngineGoal): void {
    // A walk keeps the height it stands at (up on a top it walks along the top): the stage decides when a goal is off
    // the top and sends it through the air instead (fix round 1, finding 1: never a straight descent through a solid).
    this.dropAir();
    const walk = this.man.locomotion.walk?.clip ?? this.man.base, { yaw } = goal;
    this.holdLife();
    this.body.shrink = null; // a goal of its own: no fitted move carries on
    this.body.goal = {
      x: goal.x, z: goal.z, gait: goal.gait ?? walk, stop: goal.stop ?? 0, ...(goal.brake ? { brake: true } : {}), ...(goal.clips ? { clips: true } : {}),
      ...(yaw !== undefined ? { stance: () => ({ x: goal.x, z: goal.z, yaw }) } : goal.exact && this.travel ? { stance: () => ({ x: goal.x, z: goal.z, yaw: this.body.actor.yaw }) } : {}),
      ...(goal.then ? { then: goal.then } : {}),
    };
  }

  stopGoing(): void { this.dropAir(); const b = this.body; if (!b.goal) return; b.goal = null; b.over = {}; if (b.placeNow() !== this.man.base) b.ask(this.man.base); }

  alert(kind: string): EngineAlert {
    const rec = this.body.alertNow(kind);
    if (!rec) return { outcome: 'unknown' };
    if (rec.dropped) return { outcome: 'dropped' };
    const seq = rec.seq !== undefined ? { seq: rec.seq } : {};
    return rec.queued ? { outcome: 'queued', ...seq } : { outcome: 'playing', clip: rec.name!, ...seq };
  }

  setLoudness(level: number, round = false): void {
    this.loud = { level: Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0)), round };
    this.face?.setLoudness(this.loud.level, round);
  }
  setLookTarget(target: { x: number; y: number; z: number } | null): void {
    this.lookAt = target ? { x: target.x, y: target.y, z: target.z } : null;
    if (this.look) this.look.target = target ? (this.look.target ?? new THREE.Vector3()).set(target.x, target.y, target.z) : null;
  }

  hold(on: boolean): void {
    const t = this.body.tour;
    if (on) { this.holdLife(); return; }
    if (this.air) { this.lifeAfterAir = true; return; } // the life comes back once it stands where the route ends
    if (t.on) return;
    this.body.goal = null; this.body.director.queue = []; this.body.resetLeash(); t.i = -1; t.over = {}; t.on = true;
    if (this.idleLife?.active && !this.show) this.body.steps = this.idleLife.day(); // Idle's life goes on from its next intent (the one it left is not replayed)
  }
  /**
   * The life waits. A goal it had while the life was on is the life's own (its run along the floor, its walk home: a told
   * goTo holds the life first), so it is let go with it, as `hold(false)` would forget it (finding 4: an alert that cut
   * into a walk turned and walked off mid-dance).
   */
  private holdLife(): void {
    if (this.show) this.endShowcase(); // a told move ends the show: when the life comes back, it is the energy's
    const t = this.body.tour, b = this.body;
    this.lifeAfterAir = false;
    if (t.on && b.goal) { b.goal = null; b.over = {}; b.resetLeash(); }
    t.on = false; t.over = {};
  }

  /**
   * The energy changes what it does by itself (port S6a, moods.ts): the authoring pipeline's mood pool for that energy becomes the tour,
   * or, without pools, the authored day at that energy's cadence. The same energy again changes nothing. Until the first
   * call the tour is the authored day (the authoring pipeline's "A day", the golden's).
   */
  setEnergy(energy: CompanionEnergy, range: CompanionRange = this.rangeNow): void {
    this.energyNow = energy;
    this.rangeNow = range;
    // Air only on a flier: the body's goals fly and arrive into the hover (body.ts `airOnly`); any other range lands.
    const F = this.man.locomotion.flight;
    this.body.airOnly = range === 'air' && F && companionCanFly(this.man) ? { hover: F.hover, forward: F.forward } : null;
    this.body.stayAloft(); // a landing under way is cut back into the hover (card B1)
    if (this.show) { this.show = null; this.tourEnergy = null; } // a new energy ends the show: it is the energy to go back to
    if (this.taskNow) { this.applyTaskPace(); return; } // the layer stays; the energy only changes how fast it plays
    const key = `${energy}/${range}`;
    if (this.tourEnergy === key) return;
    this.tourEnergy = key;
    const IL = this.idleLife;
    if (IL && this.lifeWanted() !== IL.active) { if (IL.active) IL.stop(); else IL.start(); }
    this.body.setTour(this.energyDay());
  }

  /**
   * Show one task, or clear it. The clip is a variation of that task (never the same one twice in a row).
   * It starts now, mid-clip included: the road to it when there is one (`Body.ask`), otherwise the alert's cut
   * (`playClip` and the manifest fade). No new blend. A one-shot returns to the energy's life when it ends.
   */
  setTask(state: TaskName | null): TaskAnswer {
    const names = state === null ? [] : taskClips(this.man.clips, state);
    if (!hasTaskSet(this.man.clips) || (state !== null && names.length < 2)) return { ok: false, reason: 'no-task-set' };
    if (this.body.director.react && (state !== null || this.taskNow)) return { ok: false, reason: 'reacting' };
    if (state === null) {
      if (this.taskNow) this.endTask();
      return { ok: true, task: null, clip: null };
    }
    const clip = pickTaskClip(names, this.lastTaskClip.get(state) ?? null, () => this.body.rand());
    this.lastTaskClip.set(state, clip);
    const prev = this.taskNow?.clip;
    this.taskNow = { name: state, clip, shot: isTaskShot(state), seen: false };
    if (prev && prev !== clip) this.forgetRate(prev);
    this.beginTask(clip);
    return { ok: true, task: state, clip };
  }

  /** The task clip's rate follows the energy. Set again each frame: a fade writes its own rate until it ends. */
  private applyTaskPace(): void {
    const t = this.taskNow;
    if (!t) return;
    const rate = taskPace(this.energyNow);
    if (!this.body.rates) this.body.rates = {};
    this.body.rates[t.clip] = rate;
    const a = this.body.animator.action;
    if (a?.getClip().name === t.clip) a.setEffectiveTimeScale(rate);
  }

  private forgetRate(clip: string | undefined): void {
    if (!clip || !this.body.rates || this.body.rates[clip] === undefined) return;
    delete this.body.rates[clip];
    if (Object.keys(this.body.rates).length === 0) this.body.rates = null;
  }

  /** Hold the life and start the task clip through the road, or cut it in when the package has no road. */
  private beginTask(clip: string): void {
    const b = this.body;
    this.dropAir();
    this.holdLife();
    b.shrink = null;
    this.applyTaskPace();
    if (!b.ask(clip)) {
      b.director.queue = [];
      b.playClip(clip);
      return;
    }
    if (b.director.queue.length) b.playClip(b.director.queue.shift()!);
    else if (b.clipName !== clip) b.playClip(clip);
  }

  /** The one-shot has played: the energy's day comes back. A loop stays until it is cleared or replaced. */
  private taskStep(): void {
    const t = this.taskNow;
    if (!t) return;
    this.applyTaskPace();
    const b = this.body;
    if (b.clipName === t.clip || b.director.queue.includes(t.clip)) t.seen = true;
    if (!t.shot || b.director.react) return;
    if (!t.seen) return;
    if (b.clipName === t.clip && b.animator.action?.isRunning()) return;
    if (b.director.queue.includes(t.clip)) return;
    this.endTask();
  }

  private endTask(): void {
    const clip = this.taskNow?.clip;
    this.taskNow = null;
    this.forgetRate(clip);
    this.body.setTour(this.energyDay());
    this.tourEnergy = `${this.energyNow}/${this.rangeNow}`;
    this.hold(false);
  }

  setAttend(v: 'speaking' | 'listening' | null): void { this.idleLife?.attend(v); }
  setViewer(at: { x: number; y: number; z: number } | null): void { this.viewerAt = at ? (this.viewerAt ?? new THREE.Vector3()).set(at.x, at.y, at.z) : null; }
  /** Idle's life is this body's: Idle energy, off the air range, with a table. */
  private lifeWanted(): boolean { return !!this.idleLife && this.energyNow === 'idle' && this.rangeNow !== 'air'; }
  /** The energy and range the tour was last built for (null: the authored day). */
  private tourEnergy: string | null = null;
  private rangeNow: CompanionRange = 'everywhere';
  private energyDay() { return this.idleLife?.active ? this.idleLife.day() : energyTour(this.man, this.energyNow, () => this.body.rand(), this.rangeNow); }
  /** The body's next day when one ends: the show ends into the energy it left; an energy draws a fresh day; the authored day replays. */
  private nextDay() {
    if (this.show) { this.endShowcase(); return null; }
    return this.tourEnergy === null ? null : this.energyDay();
  }
  /** Showcase 2 under way: seconds it has run (an alert's reaction not counted). */
  private show: { t: number } | null = null;
  get showing(): boolean { return this.show !== null; }
  showcase(): boolean {
    const steps = showcaseTour(this.man, () => this.body.rand());
    if (!steps.length) return false;
    this.show = { t: 0 };
    this.hold(false);
    this.body.setTour(steps);
    return true;
  }
  /** The show is over: the energy it left, a fresh day of it (the authored day when no energy was ever set). */
  private endShowcase(): void {
    if (!this.show) return;
    this.show = null;
    this.body.setTour(this.tourEnergy === null ? this.man.cycle.tour : this.energyDay());
  }
  /** It is on its way to a goal (a goTo, or the leash's own walk). */
  get going(): boolean { return (this.air !== null && !this.air.holding) || this.body.going; }
  /** Would this one-shot, played here and now, end outside its roam region (port S6a: a told move goes home first)? */
  wouldLeave(name: string): boolean { return this.clips.some((c) => c.name === name) && this.body.wouldLeave(name); }
  startInside(name: string): { x: number; z: number; yaw: number } | null { return this.clips.some((c) => c.name === name) ? this.body.startInside(name) : null; }
  get scale(): ManifestScale { return this.man.scale; }
  setRoam(bounds: RoamBounds | null): void { this.body.roam = bounds ? { x: [bounds.x[0], bounds.x[1]], z: [bounds.z[0], bounds.z[1]], ...(bounds.taper !== undefined ? { taper: bounds.taper } : {}) } : null; }

  crownAt(out: THREE.Vector3): THREE.Vector3 | null {
    if (!this.head) return null;
    this.head.joint.getWorldPosition(out);
    out.y += this.head.lift * this.depthLayer.now;
    return out;
  }

  setDepth(to: DepthTarget): EngineDepth { return this.depthLayer.set(to); }

  /** The air route under way (air.ts), null with none. */
  private air: AirRoute | LeapRoute | null = null;
  /** The life was given back during a route: it starts when the route ends. */
  private lifeAfterAir = false;
  fly(plan: AirPlan): boolean {
    const F = this.man.locomotion.flight;
    if (![plan.x, plan.z, plan.cruise, plan.land].every(Number.isFinite)) return false;
    const jump = F ? null : this.jumpClip();
    if (!F && (!jump || plan.hold || !plan.leap || ![plan.leap.from, plan.leap.to].every(Number.isFinite))) return false;
    this.dropAir();
    this.holdLife();
    const b = this.body;
    b.goal = null; b.over = {}; b.settle = null;
    this.air = F ? new AirRoute({ ...plan, cruise: Math.max(plan.cruise, plan.land, b.actor.y) }, b, F.hover, F.forward) : new LeapRoute(plan, b, jump!, this.man.locomotion.walk?.clip ?? this.man.base, plan.leap!);
    return true;
  }
  /** Its package's jump clip (`locomotion.jump`), a one-shot it has; null without one, or for a flier (it flies). */
  private jumpClip(): string | null {
    const J = this.man.locomotion.jump, m = J ? this.body.meta.get(J.clip) : undefined;
    return !this.man.locomotion.flight && m && !m.loop ? m.name : null;
  }
  get leapReach(): number { return this.jumpClip() ? LEAP_REACH_JUMPS * (this.man.locomotion.jump?.height ?? 0) : 0; }
  /** The route under way ends here: a leap in the air is put down where it was going first (never left hanging). */
  private dropAir(): void {
    if (this.air instanceof LeapRoute) this.air.finish();
    this.air = null;
  }
  get height(): number { return this.body.actor.y; }
  placeAt(x: number, z: number, y: number): void {
    if (![x, z, y].every(Number.isFinite)) return;
    const b = this.body, a = b.actor;
    this.air = null;
    this.travel?.release(); // card C2b: a body set down is not walked there; the stride lock lets go (its own place is stale)
    b.goal = null; b.over = {}; b.settle = null;
    a.x = x; a.z = z; a.y = Math.max(0, y);
    a.speed = a.wantSpeed = 0; a.turn = a.wantTurn = 0;
  }
  get flying(): boolean { return this.air !== null && !this.air.holding; }
  get hovering(): boolean { return this.air?.holding ?? false; }
  get airPlan(): Readonly<AirPlan> | null { return this.air?.plan ?? null; }

  setThinking(on: boolean): void {
    if (on === this.think.thinking) return;
    this.think.set(on);
    if (on) this.thinkClip = 'open';
    else this.handBackThink();
  }
  /** The beat is off: this turn's `cycle.think` clip, if it is still playing or queued, is handed back to base. */
  private handBackThink(): void {
    const asked = this.thinkClip, b = this.body;
    this.thinkClip = null;
    if (!asked || asked === 'open') return;
    if (!b.director.react && (b.clipName === asked || b.director.queue.includes(asked))) b.ask(this.man.base); // handed back at the first sound
  }
  get thinking(): boolean { return this.think.thinking; }
  /**
   * Once the beat shows, a body idle on its base (no goal, nothing queued, no reaction, standing in its base loop) plays
   * one `cycle.think` clip, once a turn; a walking or airborne body, or one busy with anything else, is left alone.
   */
  private thinkClipStep(): void {
    if (this.thinkClip !== 'open' || !this.think.showing) return;
    this.thinkClip = null; // one chance a turn
    const list = this.man.cycle.think, b = this.body;
    if (!list?.length || b.goal || b.director.react || b.director.queue.length || b.clipName !== this.man.base) return;
    const name = list[this.thinkTurn++ % list.length]!;
    if (b.meta.has(name) && b.ask(name)) this.thinkClip = name;
  }

  clipSeconds(name: string): number | null { const m = this.body.meta.get(name); return m && m.fps > 0 ? m.frames / m.fps : null; }
  variantsOf(name: string): readonly string[] { const m = this.body.meta.get(name); return m ? (m.variants?.length ? m.variants : [name]) : []; }
  underWay(): { name: string; left: number; airborne: boolean; reacting?: boolean } | null {
    const b = this.body, m = b.meta.get(b.clipName), a = b.animator.action;
    if (!m || m.loop || !a) return null;
    const left = Math.max(0, a.getClip().duration - a.time), airborne = !!m.air || b.liftNow() > AIR_LIFT_S * b.S;
    return b.director.react ? { name: m.name, left, airborne, reacting: true } : { name: m.name, left, airborne };
  }
  cutToBase(): boolean {
    const b = this.body, w = this.underWay();
    if (w?.reacting) return b.endReaction();
    if (!w || b.meta.get(w.name)!.to !== this.man.base) return false;
    b.director.queue = [];
    b.playClip(this.man.base);
    return true;
  }

  dispose(): void { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.object); }
}

/** The joint a companion's head is: the last of its look-at chain (the joint that turns most toward a target), else its mouth socket's. */
export function headJointName(man: CompanionManifest): string | null {
  return man.lookAt?.joints.at(-1)?.[0] ?? man.sockets.mouth?.joint ?? null;
}

/**
 * The head joint and its crown lift, on the rest pose (before any clip): the manifest's height (the top of the standing
 * body, metres) less the joint's rest height above the model's origin, never below zero. A rig with no such joint: null.
 */
function restCrown(man: CompanionManifest, pose: Pose, object: THREE.Object3D): { joint: THREE.Object3D; lift: number } | null {
  const name = headJointName(man), joint = name ? pose.bones[name] ?? object.getObjectByName(name) ?? null : null;
  if (!joint) return null;
  object.updateMatrixWorld(true);
  const restY = object.worldToLocal(joint.getWorldPosition(new THREE.Vector3())).y;
  return { joint, lift: Math.max(0, man.scale.height - restY) };
}

/**
 * L3: anisotropic filtering on every mesh's colour map under `object` (crisper wings and tail seen edge-on). Only the
 * colour map (`map`): metal-roughness and the face atlas stay as loaded. Returns how many textures it set.
 */
function sharpenColour(object: THREE.Object3D, anisotropy: number): number {
  const seen = new Set<THREE.Texture>();
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const map = (m as THREE.MeshStandardMaterial | undefined)?.map;
      if (!map || seen.has(map)) continue;
      seen.add(map);
      if (map.anisotropy !== anisotropy) { map.anisotropy = anisotropy; map.needsUpdate = true; }
    }
  });
  return seen.size;
}
