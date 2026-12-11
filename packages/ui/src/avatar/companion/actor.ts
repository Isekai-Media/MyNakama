/**
 * CompanionActor: the three.js side of the companion state machine. It steps the pure core (machine.ts) every frame,
 * hands each `Play` to the Animator (animator.ts, the one mixer), and places the object where the core says: its
 * anchor (the placed spot) plus the walk's or the flight's travel and the engine's altitude, facing its heading. It
 * reads the take-off clip's lift for the core (who owns height: flight.ts).
 * With `behaviour.turning.layer` on, it puts the procedural turn layer (turnLayer.ts, turnRig.ts) on top of the clip
 * every frame: off, no bone is touched and the companion moves exactly as before.
 * The renderer only creates it (loadCompanion), calls update(dt), forwards interrupt(kind) and asks
 * frameBox() when it frames a standalone prop: no companion logic there. On a stage (stage/stageView.ts) the stage
 * reads its measured body (metrics), gives it the stage's bounds and directs its return scripts; frameBox is not used.
 */
import { WalkBlendRig } from './walk/walkBlendRig.ts';
import { blendTimingFor, walkBlendWeights, type WalkBlendTiming } from './walk/walkBlend.ts';
import type { CompanionEnergy } from '../director/directorSpec.ts';
import type { ReactionSelection } from './reactionQueue.ts';
import * as THREE from 'three';
import { bodyAbilities, bodyActions, type CompanionData, type RoamBounds, type TurningSpec, type WalkSpec } from './behaviour.ts';
import type { BodyAbilities } from '@nakama/contracts/body';
import type { EnergyWords } from '@nakama/contracts/companion';
import { packageFromCard, readPackage, type CreaturePackage } from './package/creaturePackage.ts';
import { airCaps, airPitchReach, followThroughFor } from './turning/turnFeel.ts';
import { FollowThrough, type FollowThroughEvent, type FollowThroughPose } from './turning/followThrough.ts';
import { CompanionMachine, headingForYaw, yawForHeading, type AirBrake, type AirLanding, type Directive, type InterruptResult, type LifeRange, type LifeTempo, type Play, type StageBounds } from './machine.ts';
import type { BodyMetrics, StageFrame } from '../stage/space/frame.ts';
import { headingOffset, smooth } from './tracks.ts';
import { isManeuverClip, brakeJet, checkJet, jetCandidates, jetPivotOffset, type JetPlan, type ManeuverResult } from './flight/jetCarrier.ts';
import type { ManeuverClip } from '@nakama/contracts/avatar';
import { measureJet, type MeasuredJet } from './flight/jetMeasure.ts';
import { flightDepthIntersection } from './flight/jetDepth.ts';
import { TurnLayer, ZERO_POSE, type TurnPose } from './turning/turnLayer.ts';
import { CompanionGaze } from '../gaze/gazeRig.ts';
import { BreathLayer } from '../life/breath.ts';
import { JawLayer, type VoiceState } from '../face/jaw.ts';
import { BlinkLayer } from '../face/blink.ts';
import { resourceCache, type LoadSteps } from '../loadTimer.ts';
import { Animator } from './animator.ts';
import { SolidField, type OrientedBox, type SolidWorld } from './solids.ts';
import { TurnRig } from './turning/turnRig.ts';
import { poseShape, sampledPoseShape, verticesBelow, type PoseShape } from './poseShape.ts';

type Log = (level: 'debug' | 'info' | 'warn', msg: string) => void;

/** The object the actor moves, where it was placed, and which axis of the model faces forward. */
export interface CompanionBody { object: THREE.Object3D; forward: WalkSpec['forward']; bounds: RoamBounds | null }

/** The turn layer on a body: its core, the bones it drives, how far ahead the head leads, and the follow-through on the same bones. */
interface CompanionTurning { layer: TurnLayer; rig: TurnRig; headLead: number; followThrough: FollowThrough }
interface ManeuverProvider {
  bounds(): StageBounds | null;
  busy(): boolean;
  landingFloor(x: number, z: number): number;
  reserve(plan: JetPlan, begin: () => ManeuverResult): ManeuverResult;
}

export class CompanionActor {
  private readonly animator: Animator;
  private readonly anchor: THREE.Vector3 | null;
  /**
   * The flight's pose extents around the anchor (measured once). `hover`: the clips' own air body (the stage frame fits
   * it); `leaned`: with the air leans (the solids plan with it); `ground`: lifting off or touching down.
   */
  private readonly air: { hover: Extent; leaned: Extent; ground: Extent } | null;
  /**
   * Heading-aware bodies, measured once in its own frame (along = its heading): the box a straight way sweeps
   * on the ground (the base pose and the walk) and in the air (hover, fly and the edges, with the leans), and the hover
   * pose's own circle with the leans (where it turns in the air). Null: not measured (no body, or it cannot fly).
   */
  private readonly boxes: { ground: OrientedBox | null; travel: OrientedBox | null; turn: Extent | null; travelY: [number, number] | null };
  /** The base loop's first frame, around the anchor (measured once): what the stage sizes the companion by. */
  private readonly standing: Extent | null;
  /** The base pose's longest horizontal side (its footprint on a surface). */
  private readonly standingLength: number | null;
  /** Where the paws meet a surface: the base pose's lowest skinned vertices, in the heading frame around the anchor. */
  private readonly contacts: Array<{ x: number; y: number; z: number }>;
  /** Height the stage stands it at above its anchor (a ledge, a perch, or the lift that puts its paws on a line). */
  private stand = 0;
  /** A few bones, evenly sampled down the skeleton: the governor measures how fast the companion moves on screen by them. */
  private readonly probes: THREE.Object3D[];
  /** The take-off clip's lift as measured at load (kept when a stage later has no room to fly). */
  private readonly airLift: number | null;
  private maneuverFrame: StageFrame | null = null;
  private maneuverProvider: ManeuverProvider | null = null;
  private readonly jets = new Map<ManeuverClip, MeasuredJet | null>();
  private jetMeasured: MeasuredJet | null = null;
  private carrier: THREE.Group | null = null;
  private restoredRoot: { bone: THREE.Object3D; position: THREE.Vector3 } | null = null;
  private jetPaused = false;
  private jetRevision = 0;
  private jetProved = -1;
  private pendingEnergy: { value: CompanionEnergy | null } | null = null;
  /** What the body can do (behaviour.ts `bodyAbilities`: its own blocks and the clips it holds), fixed once card and model are bound. */
  readonly abilities: Readonly<BodyAbilities>;
  /** The authored maneuvers the body holds (`bodyActions`), fixed with the abilities. */
  readonly actions: readonly string[];
  /** What each energy is for on this body (its card's `behaviour.energy`, energyWords.ts); null: it has none. */
  energyWords(): EnergyWords | null { return this.machine.data.behaviour.energy ?? null; }

  constructor(
    mixer: THREE.AnimationMixer,
    private readonly clips: ReadonlyMap<string, THREE.AnimationClip>,
    private readonly machine: CompanionMachine,
    private readonly log: Log = () => undefined,
    private readonly body: CompanionBody | null = null,
    private readonly turning: CompanionTurning | null = null,
    /** The look-at layer (gaze/gazeRig.ts), on top of the turn layer; null without `behaviour.lookAt`. */
    private readonly gaze: CompanionGaze | null = null,
    /** The breathing additive (life/breath.ts), under the turn layer and the gaze; null without `behaviour.breath`. */
    private readonly breath: BreathLayer | null = null,
    /** The walk's load and brake poses (walkBlend.ts, walkBlendRig.ts), under the turn layer; null without `walk.blend`. */
    private readonly walkBlend: WalkBlendRig | null = null,
    /** The jaw with the voice (face/jaw.ts), beside the breath; null without a jaw bone (no mouth). */
    private readonly jaw: JawLayer | null = null,
    /** The texture blink (face/blink.ts): the base map swapped on its own clock; null without the material (no blink). */
    private readonly blink: BlinkLayer | null = null,
  ) {
    this.animator = new Animator(mixer);
    this.abilities = Object.freeze(bodyAbilities(machine.data, clips));
    this.actions = Object.freeze(bodyActions(machine.data, clips));
    this.anchor = body ? body.object.position.clone() : null;
    this.apply(machine.start());
    this.animator.advance(0); // pose the base loop's first frame now: the renderer frames a standalone prop from it
    const base = this.body ? poseBox(this.body.object) : null;
    this.standing = base && this.anchor ? extent(base, this.anchor) : null;
    this.standingLength = base && !base.isEmpty() ? Math.max(base.max.x - base.min.x, base.max.z - base.min.z) : null;
    this.contacts = this.body && this.anchor && base ? measureContacts(this.body.object, this.anchor, base, headingForYaw(this.body.object.rotation.y, this.body.forward)) : [];
    this.probes = this.body ? sampleBones(this.body.object) : [];
    this.air = this.measureAir();
    this.airLift = this.air ? machine.flightFrame!.lift : null;
    this.boxes = this.measureBoxes();
    // The brake's hold and release reach the machine (a facing pivot after a walk waits for them), no energy yet.
    const blend = machine.data.behaviour.walk?.blend;
    if (blend && walkBlend) { const b = blendTimingFor(blend, null).brake; machine.setBrakeTail(b.holdSeconds + b.releaseSeconds); }
  }

  /** The measured body for the stage (stage/frame.ts), yaw-free around the anchor; null without a placed body. */
  metrics(): BodyMetrics | null {
    const st = this.standing;
    if (!st) return null;
    return {
      standingHeight: st.yMax - st.yMin,
      ...(this.standingLength !== null ? { length: this.standingLength } : {}),
      feetY: st.yMin,
      groundRadius: this.air ? Math.max(st.r, this.air.ground.r) : st.r,
      standRadius: st.r,
      air: this.air && this.airLift !== null ? { radius: this.air.hover.r, yMin: this.air.hover.yMin, yMax: this.air.hover.yMax, lift: this.airLift } : null,
    };
  }

  /**
   * The body as it is now, around the anchor: where it stands, its radius and its height range (the hover pose's in
   * the air, raised by the engine's altitude offset). The stage tells inside from out by it.
   */
  swept(): { x: number; z: number; r: number; yMin: number; yMax: number; airborne: boolean } | null {
    const st = this.standing;
    if (!st) return null;
    const p = this.machine.placement, airborne = this.machine.state.flying;
    const jet = this.machine.maneuverState;
    if (jet && jet.phase !== 'prepare') {
      const b = jet.plan.motion.body, o = headingOffset(b.center, jet.plan.heading), y = this.stand + p.y + b.center.y;
      return { x: p.x + o.x, z: p.z + o.z, r: b.radius, yMin: y - b.radius, yMax: y + b.radius, airborne: true };
    }
    // On the ground the standing body (the walk is bounded by it); in the air the hover pose (take-off and landing are
    // airborne modes, and start only where the wings fit).
    const e = airborne && this.air ? this.air.hover : st;
    const lift = this.stand + (airborne ? p.y : 0);
    return { x: p.x, z: p.z, r: e.r, yMin: e.yMin + lift, yMax: e.yMax + lift, airborne };
  }

  /** Where its probe bones are now, around the anchor (model units, matrices brought up to date first). */
  motionProbes(): Array<{ x: number; y: number; z: number }> {
    if (!this.body || !this.anchor || !this.probes.length) return [];
    this.body.object.updateMatrixWorld(true);
    const v = new THREE.Vector3(), a = this.anchor;
    return this.probes.map((b) => { b.getWorldPosition(v); return { x: v.x - a.x, y: v.y - a.y, z: v.z - a.z }; });
  }

  /** The stand height the stage gives it (units above its anchor). */
  get standHeight(): number { return this.stand; }
  setStandHeight(h: number): void {
    if (h !== this.stand) this.jetRevision++;
    this.stand = h;
    const f = this.machine.solidField;
    if (f) f.floor = h; // the solids are asked from what it stands on
    this.place();
  }

  /**
   * The world's solids on this stage and the camera, in units around the anchor (companion/solids.ts `solidWorld`;
   * null: none, as before). Its own picks ask them with its measured bodies: standing, the hover pose, the wings at take-off.
   */
  setObstacles(world: SolidWorld | null): void {
    this.jetRevision++;
    this.machine.setSolids(this.solidFieldFor(world));
    this.place();
    this.logTurns();
  }

  /** A solid field for these solids with its measured bodies, at its stand height (not installed); null: none, or no body. */
  solidFieldFor(world: SolidWorld | null): SolidField | null {
    const st = this.standing;
    if (!world || !st) return null;
    const a = this.air;
    const { ground: gBox, travel, turn } = this.boxes;
    const field = new SolidField(world, {
      // The circle where it pivots (the base pose), its own box along a walk.
      ground: { r: st.r, yMin: st.yMin, yMax: st.yMax, ...(gBox ? { box: gBox } : {}) },
      // Where it turns in the air, the hover pose's circle with the leans; along a way, the travel box (the wingspan across
      // the heading). Heights: every air pose with the leans. No wing meets a solid either way.
      air: a ? {
        r: turn?.r ?? a.leaned.r,
        yMin: Math.min(a.leaned.yMin, this.boxes.travelY?.[0] ?? Infinity), yMax: Math.max(a.leaned.yMax, this.boxes.travelY?.[1] ?? -Infinity),
        ...(travel ? { box: travel } : {}),
      } : null,
      takeOffRadius: a ? a.ground.r : st.r,
    });
    field.floor = this.stand;
    return field;
  }

  /** The solids its life plans against now (null: none). */
  get solidField(): SolidField | null { return this.machine.solidField; }

  /**
   * Its contact points now, around the anchor (model units): placed where it is and turned with its heading, at their own
   * height (the stand height not added). The stage puts the lowest one on a screen line (stage/contact.ts).
   */
  contactsNow(): Array<{ x: number; y: number; z: number }> {
    const p = this.machine.placement;
    return this.contacts.map((c) => { const o = headingOffset(c, p.heading); return { x: p.x + o.x, y: c.y, z: p.z + o.z }; });
  }

  /** Every clip the model holds, name → seconds. */
  get clipDurations(): Map<string, number> { return new Map([...this.clips].map(([n, c]) => [n, c.duration] as const)); }
  /** The card the companion was built from. */
  get data(): CompanionData { return this.machine.data; }
  /** Where it was placed (the anchor every placement is around), world space. */
  /** The object the actor moves (its model), or null when it was placed without one. */
  get object(): THREE.Object3D | null { return this.body?.object ?? null; }
  get anchorPosition(): THREE.Vector3 { return (this.anchor ?? new THREE.Vector3()).clone(); }
  /** The stage's bounds (stage/frame.ts), recomputed on every resize. */
  setStageBounds(b: StageBounds): void { this.machine.setBounds(b); this.logStageFlight(); }
  /** Exact frustum for maneuver admission; ordinary sizing remains unchanged. Rechecked on every layout. */
  setManeuverFrame(frame: StageFrame): void { this.maneuverFrame = frame; this.jetRevision++; }
  setManeuverProvider(provider: ManeuverProvider | null): void { this.maneuverProvider = provider; }
  private prospectiveManeuverFlight() {
    const bounds = this.maneuverProvider?.bounds();
    return bounds ? this.machine.maneuverFlightFor(bounds) : this.machine.maneuverFlight;
  }
  get maneuverState(): { clip: ManeuverClip; phase: string; time: number; paused: boolean } | null {
    const j = this.machine.maneuverState;
    return j ? { clip: j.plan.motion.clip, phase: j.phase, time: j.time, paused: this.jetPaused } : null;
  }

  /** Explicit studio command only. Every refusal is side-effect free; all placement is proved before reservation. */
  requestManeuver(clip: string): ManeuverResult {
    if (!isManeuverClip(clip) || !this.clips.has(clip)) return { ok: false, reason: 'unknown-clip' };
    if (this.machine.maneuverBusy || this.maneuverProvider?.busy()) return { ok: false, reason: 'busy' };
    const f = this.prospectiveManeuverFlight(), frame = this.maneuverFrame, body = this.body;
    if (!f?.cruise || !frame || !body || !this.standing || ![body.object.scale.x, body.object.scale.y, body.object.scale.z].every((v) => v === 1)
      || f.fades.fly <= 0 || f.fades.hover <= 0) return { ok: false, reason: 'no-room' };
    const depth = flightDepthIntersection(f.bounds.z, this.flightDepth);
    if (!depth) return { ok: false, reason: 'no-room' };
    if (!this.jets.has(clip)) {
      this.jets.set(clip, measureJet(body.object, this.clips, clip, f.cruise.clip, f.rootBone, body.forward, f.clips.hover, (why) => this.log('warn', `maneuver measurement: ${why}`)));
    }
    const measured = this.jets.get(clip);
    if (!measured) return { ok: false, reason: 'clearance' };
    const p = this.machine.placement, b = measured.motion.body;
    const minimumY = Math.max(0, b.radius - b.center.y + this.standing.yMin + BOX_PAD) - this.stand;
    let refused: ManeuverResult = { ok: false, reason: 'no-room' };
    for (const plan of jetCandidates(measured.motion, f, frame, p, this.stand, depth, minimumY)) {
      const end = plan.points[plan.points.length - 1]!;
      plan.landing = this.maneuverProvider ? this.maneuverProvider.landingFloor(end.x, end.z) - this.stand : 0;
      const checked = this.proveManeuver(plan);
      if (!checked.ok) { if (checked.reason === 'clearance') refused = checked; continue; }
      const begin = () => this.machine.reserveManeuver(plan);
      const admitted = this.maneuverProvider ? this.maneuverProvider.reserve(plan, begin) : begin();
      if (!admitted.ok) return admitted;
      this.jetMeasured = measured;
      this.jetProved = this.jetRevision; this.jetPaused = false;
      if (!this.carrier) {
        this.carrier = new THREE.Group(); this.carrier.name = 'maneuver-carrier';
        const children = [...body.object.children]; body.object.add(this.carrier);
        for (const child of children) this.carrier.add(child);
      }
      this.log('info', `maneuver '${clip}' reserved: radius ${b.radius.toFixed(4)} u, setup ${measured.setupMs.toFixed(1)} ms, exit heading ${plan.exitHeading.toFixed(4)}`);
      return admitted;
    }
    return refused;
  }

  private proveManeuver(plan: JetPlan, fromTime = 0): ManeuverResult {
    const f = this.prospectiveManeuverFlight(), frame = this.maneuverFrame, solids = this.solidField;
    if (!f || !frame) return { ok: false, reason: 'no-room' };
    const depth = flightDepthIntersection(frame.flight?.bounds.z ?? f.bounds.z, this.flightDepth);
    if (!depth) return { ok: false, reason: 'no-room' };
    const checked = checkJet(plan, frame, solids, this.stand, depth, fromTime);
    if (!checked.ok) return checked;
    const a = plan.points[0]!, z = plan.points[plan.points.length - 1]!;
    const land = frame.flight?.landBounds;
    if (!land || [a, z].some((p) => p.x < land.x[0] || p.x > land.x[1] || p.z < land.z[0] || p.z > land.z[1])) return { ok: false, reason: 'no-room' };
    const here = this.machine.placement;
    const approach = Math.max(0, here.y, a.y);
    if (fromTime === 0 && (solids?.column(here.x, here.z, approach) || solids?.airPath(here.x, here.z, approach, a.x, a.z, approach)
      || solids?.airPath(a.x, a.z, approach, a.x, a.z, a.y))) return { ok: false, reason: 'clearance' };
    const landingFloor = this.stand + (plan.landing ?? 0);
    if (solids?.withFloor(landingFloor).column(z.x, z.z, this.stand + z.y - landingFloor)) return { ok: false, reason: 'clearance' };
    return { ok: true };
  }
  /** The hover loop's playback rate now (hover variety; 1 without a tolerances row for it). */
  get hoverRateNow(): number { return this.machine.hoverRateNow; }

  /** One line each time the flight this stage allows changes (bounds applied now, or when it is next on the ground). */
  private logStageFlight(): void {
    const now = this.machine.flightSummary;
    if (now === this.stageFlight || !this.machine.stageBoundsApplied) return;
    this.stageFlight = now;
    this.log('info', `companion '${this.machine.data.id}': flight on this stage: ${now}`);
  }
  private stageFlight: string | null = null;
  /** The life on or off (the showcase switches it off and directs every move). */
  setLife(on: boolean): void { this.machine.setLife(on); }
  /** Ask for a move on the next loop seam (a return script, a tour step); null cancels one not yet started. */
  direct(d: Directive | null): void { this.machine.direct(d); }
  /** The studio's directed flight to a point and a height (units), clamped to the stage and the solids (machine.directFlyTo). */
  flyTo(x: number, height: number, z?: number, opts?: { hold?: boolean }): ReturnType<CompanionMachine['directFlyTo']> { return this.machine.directFlyTo(x, height, z, opts); }
  /** The hover hold: it hovers at a held flight's target until released (machine.hoverHolding). */
  get hoverHolding(): boolean { return this.machine.hoverHolding; }
  /** End a hover hold: the life decides in the air (`down`: it comes down at its target). False when none was asked. */
  releaseHover(down = false): boolean { return this.machine.releaseHover(down); }
  /** The navigator's hand-over of a held hover to the surface below: every altitude offset moves by `by` (machine.rebaseAltitude). */
  rebaseAltitude(by: number): void { this.machine.rebaseAltitude(by); }
  /** A directed move is waiting for its seam (not yet taken). */
  get pendingDirective(): boolean { return this.machine.pendingDirective; }
  /** The energy's depth for a directed flight, [far, near] world z units; null: the landing area's. */
  get flightDepth(): [number, number] | null { return this.machine.flightDepth; }
  /** The wall seconds until the waiting directive is taken (after any pivot it waits for); null when none waits. */
  get secondsToSeam(): number | null { return this.machine.secondsToSeam; }
  /** Why walking is off (null: it walks), and why flying is (null: it flies), on the stage it has now. */
  get walkUnavailable(): string | null { return this.machine.walkUnavailable; }
  get flightUnavailable(): string | null { return this.machine.flightUnavailable; }
  /** Why it flies hover only (no fly legs: its flights glide), or null when it has legs (or cannot fly at all). */
  get flightHoverOnly(): string | null { return this.machine.flightHoverOnly; }
  /** Which way it faces now (radians; 0 faces +Z, the viewer). */
  get heading(): number { return this.machine.placement.heading; }
  /** Face a heading at once (a placement by a clip's contact). */
  face(heading: number): void { this.machine.face(heading); this.place(); }
  /**
   * Turn to face a heading by an eased, head-led pivot at the energy's ground rate (an arrival's facing, a spot's: where
   * `face` places at once). False when it cannot now (walking, flying, in a posture) or already faces it.
   */
  turnTo(heading: number): boolean { const ok = this.machine.turnTo(heading); this.logTurns(); return ok; }

  /** The pivot and leg telemetry: one line per pivot of TURN_TELEMETRY_DEG or more, one per leg flown (the film's timeline reads them). */
  private logTurns(): void {
    for (const t of this.machine.takeTurns()) this.log('debug', `companion turn: ${t.degrees > 0 ? '+' : ''}${t.degrees.toFixed(1)} deg in ${t.seconds.toFixed(2)} s (${t.why})`);
    // A cruise says whether its authored edges played (a full cruise is not a crossfaded leg).
    for (const l of this.machine.takeLegs()) this.log('debug', `companion leg: ${l.kind} ${l.distance.toFixed(2)} u in ${l.seconds.toFixed(2)} s${l.edges ? ` (edges ${l.edges})` : ''}`);
    for (const n of this.machine.takeSolidNotes()) this.log('info', `companion ${n}`); // 'solid: …', 'flight: …' or 'walk: …'
  }
  /** Keep the life from drawing this posture by itself (the director, while someone is there). */
  avoidPosture(posture: string | null): void { this.machine.avoidPosture(posture); }
  /** The life's tempo (an energy; null: the card's own numbers) and where it may move (the streamer's range). */
  setTempo(t: LifeTempo | null): void { this.machine.setTempo(t); }
  /** Start in a posture's rest loop (a world's spawn posture), placed, no edge played; false when it cannot (see machine.startIn). */
  startIn(posture: string): boolean {
    const play = this.machine.startIn(posture);
    if (!play) return false;
    this.apply(play);
    this.animator.advance(0);
    return true;
  }
  /** Milliseconds to a script's next step (null: none); the life starts no leg whose whole cost would overrun it. */
  setStepAhead(ms: number | null): void { this.machine.setStepAhead(ms); }
  /** The streamer's energy for the body's feel: the turn layer's per-energy spine and tail, the walk blend's weights. */
  setMotionEnergy(energy: CompanionEnergy | null): void {
    if (this.machine.maneuverState) { this.pendingEnergy = { value: energy }; return; }
    this.turning?.layer.setEnergy(energy);
    const spec = this.machine.data.behaviour.walk?.blend;
    if (spec) { this.blendTiming = blendTimingFor(spec, energy); if (this.walkBlend) this.machine.setBrakeTail(this.blendTiming.brake.holdSeconds + this.blendTiming.brake.releaseSeconds); }
  }
  /** The walk blend's timing in force (its energy's), and its weights this frame (both 0 off a walk's ends). */
  private blendTiming: WalkBlendTiming | null = null;
  private blendNow = { load: 0, brake: 0 };
  get walkBlendWeights(): { load: number; brake: number } { return { ...this.blendNow }; }
  get lifeTempo(): LifeTempo | null { return this.machine.lifeTempo; }
  setRange(r: LifeRange): void { this.machine.setRange(r); }
  /** The range in effect (air only with no room to fly lives on the ground). */
  get rangeInEffect(): LifeRange { return this.machine.rangeInEffect; }
  /** Whether the life draws its own moves. */
  get lifeOn(): boolean { return this.machine.lifeOn; }
  /** The posture it stands in at home (null without postures). */
  get homePosture(): string | null { return this.machine.homePosture; }
  /** A fall, at once (a drop off an edge, a ledge that vanished): the fall clip loops until `land`. */
  fall(clip: string | null): void { this.apply(this.machine.fall(clip)); }
  /** The fall touches down: the landing clip, then the base loop. */
  land(clip: string | null): void { this.apply(this.machine.land(clip)); }
  /** The altitude a flight ended at, handed over (the stage adds it to the stand height) and zeroed. */
  takeAltitude(): number { const a = this.machine.takeAltitude(); this.place(); return a; }
  /** Nothing under way and nothing asked for. */
  get idle(): boolean { return this.machine.idle; }
  get state(): CompanionMachine['state'] { return this.machine.state; }
  /** Put it at (x, z) around the anchor, out of sight (a return script starts off stage). */
  relocate(x: number, z: number): void { this.machine.relocate(x, z); this.place(); }
  /** Appear in the air off stage and fly home; false when it has no fly legs (walk in instead). */
  flyIn(x: number, z: number, offset = 0): boolean {
    const play = this.machine.flyIn(x, z, offset);
    if (!play) return false;
    this.apply({ ...play, fade: 0 }); // out of sight: a cut
    this.place();
    return true;
  }
  /** In the air: head home now (`now`: without the leg a flight flies first). */
  headHome(now = false): void { this.machine.headHome(now); }

  /**
   * Step the decisions, then the mixer, by the same dt so the core's seams stay in phase with the clips. The step is
   * capped at MAX_STEP_SECONDS: a stalled frame (the model load, a hidden OBS source, a GPU hitch) costs time, never
   * state, so no clip is skipped and no lift snaps.
   */
  update(dt: number): void {
    let step = Math.min(Math.max(0, dt), MAX_STEP_SECONDS);
    const beforeJet = this.machine.maneuverState;
    if (beforeJet && (this.jetProved !== this.jetRevision || this.jetPaused)) {
      const proof = this.proveManeuver(beforeJet.plan, beforeJet.time);
      if (!proof.ok && beforeJet.phase === 'prepare') {
        if (!this.machine.state.flying) { this.machine.cancelManeuverPreparation(); this.jetPaused = false; }
        else { step = 0; this.jetPaused = true; }
      }
      else if (!proof.ok) {
        const recovery = brakeJet(beforeJet.plan, beforeJet.time);
        if (this.proveManeuver(recovery, beforeJet.time).ok) {
          this.machine.recoverManeuver(recovery); this.jetPaused = false; this.jetProved = this.jetRevision;
          this.log('info', 'maneuver clearance changed: braking inside a newly proved envelope, then finishing and landing');
        } else {
          // No full-body envelope fits here after the external change. Keep the exact pose and clock until room returns.
          if (!this.jetPaused) this.log('warn', `maneuver holds for ${proof.reason}: no proved brake and landing fit`);
          step = 0; this.jetPaused = true;
        }
      } else { this.jetPaused = false; this.jetProved = this.jetRevision; }
    }
    this.gaze?.restore(); // the layers come off in reverse: the gaze, then the turn layer
    this.turning?.rig.restore(); // the clip's own pose back before the mixer writes the next frame
    this.walkBlend?.restore();
    this.breath?.restore();
    this.jaw?.restore();
    if (this.restoredRoot) { this.restoredRoot.bone.position.copy(this.restoredRoot.position); this.restoredRoot = null; }
    this.carrier?.position.set(0, 0, 0);
    const before = this.machine.elapsed, plays = this.machine.step(step);
    // A maneuver's seam must be at the actual mixer instant (including a frame crossing the seam).
    if (beforeJet) {
      let at = before;
      for (const play of plays) { this.animator.advance(Math.max(0, play.at - at)); at = play.at; this.apply(play); }
      this.animator.advance(Math.max(0, this.machine.elapsed - at));
    } else for (const play of plays) this.apply(play);
    this.logTurns();
    // The base loop's speed eases between its seams' draws: the mixer plays it at the machine's rate.
    const playing = this.animator.clipName;
    if (playing !== null && this.machine.onBaseLoop && playing === this.machine.data.baseLoop) this.animator.setRate(this.machine.baseRateNow);
    // The hover loop too (hover variety): the machine draws its speed at each seam and eases to it.
    else if (playing !== null && this.machine.state.mode === 'hover' && playing === this.machine.state.clip) this.animator.setRate(this.machine.hoverRateNow);
    this.logStageFlight();
    if (!beforeJet) this.animator.advance(step);
    const jet = this.machine.maneuverState, activeJet = jet && jet.phase !== 'prepare';
    let attitudeWeight = 1;
    if (activeJet) {
      const { plan, time, phase } = jet;
      attitudeWeight = phase === 'entry' ? 1 - smooth(time / plan.entry) : phase === 'clip' ? 0 : smooth(Math.max(0, Math.min(1, (time - plan.entry - plan.motion.duration) / plan.exit)));
      this.applyCarrier(jet);
    } else this.breath?.update(step, this.machine.state.clip);
    if (activeJet || beforeJet) this.holdAttitude(!!activeJet && (jet.phase === 'entry' || jet.phase === 'clip'));
    if (!jet && this.pendingEnergy) { const energy = this.pendingEnergy.value; this.pendingEnergy = null; this.setMotionEnergy(energy); }
    this.jaw?.update(step, this.voice, this.machine.owns); // the mouth with the voice; a clip owning the jaw has it
    this.blink?.update(step, { suppressed: BlinkLayer.suppresses(this.machine.data, this.machine.state), spokenTo: this.spokenTo, asleep: BlinkLayer.asleep(this.machine.data, this.machine.state) }); // the eyes: a map swap, no bone; closed asleep
    this.place();
    const spec = this.machine.data.behaviour.walk?.blend, walk = this.machine.lastWalk;
    if (this.walkBlend && spec) this.walkBlend.apply(this.blendNow = walkBlendWeights(this.blendTiming ??= blendTimingFor(spec, null), walk, walk?.now ?? 0));
    if (this.turning) {
      const p = this.machine.placement, m = this.machine;
      const fc = m.data.behaviour.flight?.clips, cruise = !!fc && (m.state.clip === fc.fly || m.state.clip === fc.hoverToFly);
      const layer = this.turning.layer;
      this.pose = layer.update({ dt: step, x: p.x, z: p.z, y: p.y, heading: p.heading, headingAhead: m.headingAhead(this.turning.headLead), airborne: m.state.flying, cruise });
      // The follow-through (followThrough.ts) reads the motion the layer measured; it fades while a maneuver holds the attitude.
      this.ftPose = this.turning.followThrough.update({ dt: step, omega: layer.measured.omega, speed: layer.measured.v, airborne: m.state.flying, owns: m.owns, held: layer.skipped, attitudeOwned: layer.attitudeIsHeld || layer.rolling });
      if (activeJet) {
        this.pose = { ...this.pose, roll: attitudeWeight === 0 ? 0 : this.pose.roll * attitudeWeight, pitch: attitudeWeight === 0 ? 0 : this.pose.pitch * attitudeWeight };
        this.ftPose = { ...this.ftPose };
        for (const key of Object.keys(this.ftPose) as Array<keyof FollowThroughPose>) this.ftPose[key] *= attitudeWeight;
      }
      this.turning.rig.apply(this.pose, this.ftPose);
    }
    if (this.gaze) {
      const t = this.turning, pose = this.pose, ft = this.ftPose ?? undefined;
      this.gaze.update(step, this.machine.owns, t && pose ? (bone) => t.rig.yawOn(bone, pose, ft) : () => 0);
    }
  }

  private applyCarrier(jet: NonNullable<CompanionMachine['maneuverState']>): void {
    const measured = this.jetMeasured, rootName = this.data.behaviour.flight?.rootBone;
    const root = rootName ? this.body?.object.getObjectByName(rootName) : null;
    if (!measured || !root || !this.carrier) return;
    const weight = jet.phase === 'entry' ? smooth(jet.time / jet.plan.entry) : jet.phase === 'brake' ? 1 - smooth((jet.time - jet.plan.entry - jet.plan.motion.duration - jet.plan.exit) / jet.plan.brake) : 1;
    this.restoredRoot = { bone: root, position: root.position.clone() };
    root.position.lerp(measured.rootPosition, weight);
    const q = root.quaternion.clone().multiply(measured.rootQuaternion.clone().invert());
    q.premultiply(measured.parentQuaternion).multiply(measured.parentQuaternion.clone().invert());
    q.normalize();
    this.carrier.position.copy(jetPivotOffset(measured.pivot, q)).multiplyScalar(weight);
  }

  /** Look at a world point (null: no target; the gaze eases back to rest). `roll`: tilt the head, spoken to. */
  setGaze(point: THREE.Vector3 | null, roll = false): void { this.gaze?.setTarget(point, roll); }
  /** What a clip drew at its last start (variation). */
  drawnFor(clip: string): { speed: number; amplitude: number } { return this.machine.drawnFor(clip); }
  /** The playing clip's rate now (variation: its drawn speed; 1 when not varied). */
  get rate(): number { return this.animator.rate; }
  /** The postures it can take (the usable ones, home first). */
  get postureNames(): string[] { return this.machine.postureNames; }
  /** The breathing additive (null without `behaviour.breath`). */
  get breathLayer(): BreathLayer | null { return this.breath; }
  /** The look-at layer (null without `behaviour.lookAt`). */
  get gazeLayer(): CompanionGaze | null { return this.gaze; }
  /** The jaw (null without a jaw bone: no mouth). */
  get jawLayer(): JawLayer | null { return this.jaw; }
  /** The voice the jaw follows from the next update (the renderer's say and its envelope, once per frame). */
  setVoice(v: VoiceState): void { this.voice = v; }
  /** The blink (null without its material: no blink). */
  get blinkLayer(): BlinkLayer | null { return this.blink; }
  /** Spoken to (a conversation turn): the blink comes a little sooner (its `spokenToScale`). */
  setSpokenTo(on: boolean): void { this.spokenTo = on; }
  private spokenTo = false;
  private voice: VoiceState = { speaking: false, level: 0, live: false };

  /** The turn layer's angles this frame (null when the layer is off). */
  get turnPose(): TurnPose | null { return this.turning ? this.pose : null; }
  private pose: TurnPose | null = null;
  /** The follow-through's angles this frame (null when the turn layer is off). */
  get followThroughPose(): FollowThroughPose | null { return this.turning ? this.ftPose : null; }
  /** How many follow-through events fired (turn ends, stops, landings): the film's count. */
  get followThroughFired(): Readonly<Record<FollowThroughEvent, number>> | null { return this.turning?.followThrough.fired ?? null; }
  private ftPose: FollowThroughPose | null = null;

  /**
   * An authored maneuver's clip owns the body attitude. The maneuver calls this to hold
   * the attitude layers at zero (the turn layer's roll and pitch ease out, the follow-through fades) and again with false
   * to release them. The head, spine and tail still turn. No-op without a turn layer.
   */
  holdAttitude(held: boolean): void { this.turning?.layer.holdAttitude(held); }

  interrupt(kind: string, selection?: ReactionSelection): InterruptResult {
    const result = this.machine.interrupt(kind, selection);
    if (selection?.immediate && result.outcome === 'queued' && this.machine.state.queued === selection.clip) {
      const brake = this.machine.airBrake(selection.fadeSeconds);
      const landing = brake && this.airLandingProvider?.(brake);
      if (brake && landing) {
        const play = this.machine.breakOffFlight(brake, landing);
        if (play) this.apply(play);
      }
    }
    if (result.outcome === 'playing' || result.outcome === 'startled') this.apply(result.play);
    else this.log('debug', `companion interrupt '${kind}' ${result.outcome}: ${result.reason}`);
    return result;
  }
  cancelPendingReaction(clip: string): boolean { return this.machine.cancelPendingReaction(clip); }

  private airLandingProvider: ((brake: AirBrake) => AirLanding | null) | null = null;
  setAirLandingProvider(provider: ((brake: AirBrake) => AirLanding | null) | null): void { this.airLandingProvider = provider; }

  /** A one-shot picked by name (the studio's preview): it cuts in as an interrupt does, never startling. */
  pick(clip: string): InterruptResult {
    const result = this.machine.pick(clip);
    if (result.outcome === 'playing' || result.outcome === 'startled') this.apply(result.play);
    return result;
  }

  /** The head channels the clip playing now owns (the gaze yields to these). */
  get owns(): string[] { return this.machine.owns; }

  /**
   * The world box the companion can occupy: its body (made yaw-free) swept over the walk's roam bounds, and its
   * hover pose swept over the flight bounds (x, z, and the altitude range). The renderer unions it into a
   * standalone prop's framing, so a walk or a flight never leaves the overlay's frame.
   */
  frameBox(): THREE.Box3 | null {
    if (!this.body || !this.anchor) return null;
    const out = new THREE.Box3();
    const b = this.body.bounds;
    const box = b ? poseBox(this.body.object) : null;
    if (b && box && !box.isEmpty()) {
      const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
      const half = Math.max(size.x, size.z) / 2;
      const p = this.machine.placement;
      for (const x of b.x) for (const z of b.z) {
        const cx = center.x + (this.anchor.x + x) - (this.anchor.x + p.x), cz = center.z + (this.anchor.z + z) - (this.anchor.z + p.z);
        out.union(new THREE.Box3(new THREE.Vector3(cx - half, box.min.y, cz - half), new THREE.Vector3(cx + half, box.max.y, cz + half)));
      }
    }
    const f = this.machine.flightFrame;
    if (f && this.air) {
      // In the air the poses ride at the clip's lift, and the engine's offset moves them within bounds.y around that;
      // lifting off and touching down happen inside the landing area, with no engine offset.
      sweep(out, this.anchor, f.bounds, this.air.hover, f.bounds.y[0] - f.lift, f.bounds.y[1] - f.lift);
      sweep(out, this.anchor, f.landBounds, this.air.ground, 0, 0);
    }
    return out.isEmpty() ? null : out; // neither: the renderer frames the prop as before
  }

  /**
   * The flight's pose extents around the anchor, sampled over each clip on a scratch mixer, each pose measured from its
   * vertex sample (`sampledPoseShape`: padded to contain the precise shape) (wings spread wider than
   * the standing pose; the take-off crouch dips below it), made yaw-free: hover and fly in the air; take_off, land
   * and the standing pose on the ground. The base pose is restored after. Null when the companion cannot fly.
   */
  private measureAir(): { hover: Extent; leaned: Extent; ground: Extent } | null {
    const f = this.machine.flightFrame;
    if (!this.body || !this.anchor || !f) return null;
    const object = this.body.object, anchor = this.anchor;
    const standing = poseBox(object);
    const scratch = new THREE.AnimationMixer(object);
    // The hover is also measured banked and pitched to the feel's caps (`turning.air`), so the solids
    // plan with the body the dragon shows (the hover's own upstroke is the body's top: any bank lifts a wing tip above it).
    // The stage frame keeps the clips' own body: the leans would cost a tight frame its hover room (the 720p meadow lost
    // flight to 0.053 u); at the frame's top a banked wing tip may cross its edge by that much, briefly.
    const feel = this.turning ? airCaps(this.turning.layer.numbers) : undefined, rig = this.turning?.rig;
    const leans = rig ? airLeans(this.turning!.layer.numbers, feel) : [];
    let leanedBox: THREE.Box3 | null = null;
    const sample = (names: Array<string | undefined>, start: THREE.Box3, leaned: string | null = null) => {
      const box = start.clone();
      if (leaned) leanedBox = new THREE.Box3();
      for (const clip of names.map((n) => (n ? this.clips.get(n) : undefined))) {
        if (!clip) continue;
        const action = scratch.clipAction(clip).play();
        for (let i = 0; i <= AIR_SAMPLES; i++) {
          scratch.setTime((clip.duration * i) / AIR_SAMPLES);
          box.union(sampledPoseShape(object).box);
          if (clip.name !== leaned) continue;
          for (const pose of leans) { rig!.apply(pose); leanedBox!.union(sampledPoseShape(object).box); rig!.restore(); }
        }
        action.stop(); // restores what the scratch binding touched
      }
      return box;
    };
    try {
      const bare = sample([f.clips.hover, f.clips.fly, f.clips.hoverToFly, f.clips.flyToHover], new THREE.Box3(), f.clips.hover);
      const hover = extent(bare, anchor), leaned = extent(bare.clone().union(leanedBox ?? new THREE.Box3()), anchor);
      const ground = extent(sample([f.clips.takeOff, f.clips.land], standing), anchor);
      return hover && leaned && ground ? { hover, leaned, ground } : null;
    } finally {
      scratch.uncacheRoot(object);
      this.animator.advance(0);
      object.updateMatrixWorld(true);
    }
  }

  /**
   * The heading-aware boxes, in its own frame: the object turned to heading 0 (its forward along +z, the
   * heading's axis) for the measurement and put back after. The ground box is the base pose and the walk clip; the travel
   * box hover, fly and the edges with every lean; the turn circle the hover clip with every lean. Each box carries
   * BOX_PAD past what was measured (the walk's load and brake, the gaze: a few degrees the clips do not hold).
   */
  private measureBoxes(): { ground: OrientedBox | null; travel: OrientedBox | null; turn: Extent | null; travelY: [number, number] | null } {
    if (!this.body || !this.anchor) return { ground: null, travel: null, turn: null, travelY: null };
    const object = this.body.object, anchor = this.anchor, yaw = object.rotation.y;
    object.rotation.y = yawForHeading(0, this.body.forward);
    const scratch = new THREE.AnimationMixer(object);
    const feel = this.turning ? airCaps(this.turning.layer.numbers) : undefined, rig = this.turning?.rig;
    const leans = rig ? airLeans(this.turning!.layer.numbers, feel) : [];
    // Each pose's box and its reach (the farthest vertex from the pivot), from its sample (padded to contain the
    // precise shape: poseShape.ts); `byClip` keeps each clip's own box too (its poses measured once).
    const poses = (names: Array<string | null | undefined>, start: PoseShape | null, lean: boolean): PoseShape & { byClip: Map<string, THREE.Box3> } => {
      const box = start ? start.box.clone() : new THREE.Box3(), byClip = new Map<string, THREE.Box3>();
      let reach = start?.reach ?? 0;
      for (const clip of names.map((n) => (n ? this.clips.get(n) : undefined))) {
        if (!clip) continue;
        const own = byClip.get(clip.name) ?? new THREE.Box3();
        byClip.set(clip.name, own);
        const take = () => { const s = sampledPoseShape(object); box.union(s.box); own.union(s.box); reach = Math.max(reach, s.reach); };
        const action = scratch.clipAction(clip).play();
        for (let i = 0; i <= AIR_SAMPLES; i++) {
          scratch.setTime((clip.duration * i) / AIR_SAMPLES);
          take();
          if (lean) for (const pose of leans) { rig!.apply(pose); take(); rig!.restore(); }
        }
        action.stop();
      }
      return { box, reach, byClip };
    };
    try {
      this.animator.advance(0);
      const ground = orientedBox(poses([this.machine.walkClip], poseShape(object), false), anchor);
      const f = this.machine.flightFrame;
      if (!f) return { ground, travel: null, turn: null, travelY: null };
      const tShape = poses([f.clips.hover, f.clips.fly, f.clips.hoverToFly, f.clips.flyToHover], null, true), tBox = tShape.box;
      const travel = orientedBox(tShape, anchor);
      // The hover clip with every lean, read from the travel pass that already measured it.
      const turn = extent(tShape.byClip.get(f.clips.hover) ?? new THREE.Box3(), anchor);
      // Heights: every travel pose with every lean (the cruise pitched nose-down hangs lower than the hover).
      const travelY: [number, number] | null = tBox.isEmpty() ? null : [tBox.min.y - anchor.y, tBox.max.y - anchor.y];
      return { ground, travel, turn, travelY };
    } finally {
      scratch.uncacheRoot(object);
      object.rotation.y = yaw;
      this.animator.advance(0);
      object.updateMatrixWorld(true);
    }
  }

  private place(): void {
    if (!this.body || !this.anchor) return;
    const p = this.machine.placement;
    this.body.object.position.set(this.anchor.x + p.x, this.anchor.y + this.stand + p.y, this.anchor.z + p.z);
    this.body.object.rotation.y = yawForHeading(p.heading, this.body.forward);
  }

  private apply(play: Play): void {
    const clip = this.jetMeasured?.motion.clip === play.clip && this.machine.maneuverState ? this.jetMeasured.clip : this.clips.get(play.clip);
    if (!clip) return;
    // The speed and amplitude the machine drew for this clip (1 and 1 when not varied).
    this.animator.play(clip, play, this.machine.drawnFor(play.clip));
    // A turn clip handed its yaw to the heading this frame: not a turn the body makes, so the turn layer measures none.
    if (play.turned) this.turning?.layer.skip();
    this.log('debug', `companion ${play.reason} → '${play.clip}' (fade ${play.fade}s${play.atSeam ? ', at seam' : ', cut in'}${play.turned ? `, heading ${play.turned > 0 ? '+' : ''}${(play.turned * 180 / Math.PI).toFixed(1)} deg from the turn clip` : ''})`);
  }
}

/** The most one frame may advance a companion, seconds (a stalled frame costs time, never state). */
const MAX_STEP_SECONDS = 0.25;

const AIR_SAMPLES = 8;

/**
 * The hover's extreme leans: each side's bank cap (none without an air feel: no roll), at
 * the full pitch the turn layer can draw either way (airPitchReach: the climb's and the travel's, clamped)
 * and at the feel's forward and brake pitch (the hover's own travel lean).
 */
function airLeans(spec: TurningSpec, a?: NonNullable<TurningSpec['air']>): TurnPose[] {
  const reach = airPitchReach(spec), out: TurnPose[] = [];
  const pitches = [...new Set([-reach, reach, ...(a ? [-a.forwardPitchDeg, a.brakePitchDeg] : [])])];
  for (const side of a ? [1, -1] : [0]) for (const pitch of pitches) {
    out.push({ ...ZERO_POSE, roll: (side * (a?.maxTurnBankDeg ?? 0) * Math.PI) / 180, pitch: (pitch * Math.PI) / 180, air: 1 });
  }
  return out;
}
/** The contact band: skinned vertices within this fraction of the standing height of the base pose's lowest point. */
const CONTACT_BAND = 0.03;
/** At most this many contact points are kept (evenly sampled): the stage projects them every frame. */
const MAX_CONTACTS = 48;
/** At most this many bones probe the companion's motion on screen (evenly sampled down the skeleton). */
const MAX_PROBES = 12;

/** Bones evenly sampled down the skeleton (none: the object itself). */
function sampleBones(object: THREE.Object3D): THREE.Object3D[] {
  const bones: THREE.Object3D[] = [];
  object.traverse((o) => { if ((o as THREE.Bone).isBone) bones.push(o); });
  if (!bones.length) return [object];
  const step = Math.max(1, Math.ceil(bones.length / MAX_PROBES));
  return bones.filter((_, i) => i % step === 0);
}

/**
 * The paws, measured (never named): the base pose's skinned vertices within the contact band of its lowest point, made
 * relative to the anchor and turned into the heading frame (so the stage can turn them with the heading later).
 */
function measureContacts(object: THREE.Object3D, anchor: THREE.Vector3, base: THREE.Box3, heading: number): Array<{ x: number; y: number; z: number }> {
  const band = base.min.y + CONTACT_BAND * (base.max.y - base.min.y);
  const found = verticesBelow(object, band); // exact: only the clusters that reach the band are skinned
  const step = Math.max(1, Math.ceil(found.length / MAX_CONTACTS));
  return found.filter((_, i) => i % step === 0).map((w) => {
    const o = headingOffset({ x: w.x - anchor.x, z: w.z - anchor.z }, -heading);
    return { x: o.x, y: w.y - anchor.y, z: o.z };
  });
}
/** Units the land clip's drop may differ from the take-off's lift before the log warns. */
const LIFT_TOLERANCE = 0.02;

/** A pose extent around the anchor, yaw-free: a horizontal radius and a height range (model units). */
interface Extent { r: number; yMin: number; yMax: number }

/** Past what the clips measure, each heading-aware box keeps this much (units): the walk's load and brake, the gaze. */
const BOX_PAD = 0.01;

/** A box measured with the object at heading 0 (along = +z, across = +x), around the anchor, as its own-frame box. */
function orientedBox({ box, reach }: PoseShape, anchor: THREE.Vector3): OrientedBox | null {
  if (box.isEmpty()) return null;
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  return { along: size.z / 2 + BOX_PAD, across: size.x / 2 + BOX_PAD, offAlong: center.z - anchor.z, offAcross: center.x - anchor.x, reach: reach + BOX_PAD };
}

function extent(box: THREE.Box3, anchor: THREE.Vector3): Extent | null {
  if (box.isEmpty()) return null;
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  return { r: Math.hypot(size.x, size.z) / 2 + Math.hypot(center.x - anchor.x, center.z - anchor.z), yMin: box.min.y - anchor.y, yMax: box.max.y - anchor.y };
}

/** Union into `out` the extent swept over the corners of `area` around the anchor, raised by [lo, hi]. */
function sweep(out: THREE.Box3, anchor: THREE.Vector3, area: { x: [number, number]; z: [number, number] }, e: Extent, lo: number, hi: number): void {
  for (const x of area.x) for (const z of area.z) {
    const cx = anchor.x + x, cz = anchor.z + z;
    out.union(new THREE.Box3(new THREE.Vector3(cx - e.r, anchor.y + e.yMin + lo, cz - e.r), new THREE.Vector3(cx + e.r, anchor.y + e.yMax + hi, cz + e.r)));
  }
}

/** The object's world box in its current pose: matrices and skeletons brought up to date first (no render needed). */
/** The posed body's world box: the precise skinned box, read by cluster (poseShape.ts). */
function poseBox(object: THREE.Object3D): THREE.Box3 {
  object.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) (o as THREE.SkinnedMesh).skeleton.update(); });
  return poseShape(object).box;
}

/** How far a clip carries `bone` up, first key to last (model units); null when the clip has no position track for it. */
export function rootRise(clip: THREE.AnimationClip | undefined, bone: string): number | null {
  const track = clip?.tracks.find((t) => t.name === `${bone}.position`);
  if (!track || track.values.length < 6) return null;
  const v = track.values;
  return v[v.length - 2]! - v[1]!;
}

/** A scene's own roaming area for a companion (overrides the companion's `behaviour.walk.bounds`). */
export interface CompanionScene { bounds?: RoamBounds }

/**
 * Build the actor for a prop from its creature card URL, or null when the card has no usable behaviour or
 * the model lacks its base loop (the prop then plays its defaultClip exactly as before). `object` is the
 * placed prop the actor moves when the companion walks; without it the companion only lives in place.
 * `steps` (the page's load timer) times the card's fetch, the actor's build and the blink atlases.
 */
export async function loadCompanion(
  creatureUrl: string,
  mixer: THREE.AnimationMixer,
  animations: THREE.AnimationClip[],
  log: Log = () => undefined,
  random: () => number = Math.random,
  placement: { object?: THREE.Object3D; scene?: CompanionScene } = {},
  steps?: LoadSteps,
): Promise<CompanionActor | null> {
  const pkg = await readPackage(creatureUrl, log, steps);
  if (!pkg) return null;
  if (pkg.manifest !== 1) { // a v2 companion is the v2 body engine's (port S3); this actor plays v1 cards only
    log('warn', `companion '${pkg.id}': manifest ${pkg.manifest} has no body engine here yet`);
    return null;
  }
  steps?.begin('actor.build');
  const actor = companionFromPackage(pkg, mixer, animations, log, random, placement);
  if (actor) steps?.end('actor.build');
  // The blink's atlases next to the card, preloaded without holding the companion back (it stays open until they are in).
  const blink = actor?.blinkLayer;
  if (blink) {
    const atlases: string[] = [];
    steps?.begin('blink.atlases');
    void blink.load((url) => { atlases.push(url); return new THREE.TextureLoader().loadAsync(url); }, (file) => pkg.file(file) ?? file)
      .then(() => steps?.end('blink.atlases', { cache: resourceCache(atlases) }));
  }
  return actor;
}

/** The actor from a parsed creature card, through an in-memory package (the headless stage tests build their fixture with it). */
export function companionFromCard(
  card: unknown,
  mixer: THREE.AnimationMixer,
  animations: THREE.AnimationClip[],
  log: Log = () => undefined,
  random: () => number = Math.random,
  placement: { object?: THREE.Object3D; scene?: CompanionScene; tolerances?: unknown } = {},
): CompanionActor | null {
  const pkg = packageFromCard(card, placement.tolerances, log);
  return pkg ? companionFromPackage(pkg, mixer, animations, log, random, placement) : null;
}

/**
 * The actor from a creature package and the model's clips: the bind. Null when the model lacks the card's base loop
 * (the prop then plays its defaultClip exactly as before).
 */
function companionFromPackage(
  pkg: CreaturePackage,
  mixer: THREE.AnimationMixer,
  animations: THREE.AnimationClip[],
  log: Log = () => undefined,
  random: () => number = Math.random,
  placement: { object?: THREE.Object3D; scene?: CompanionScene } = {},
): CompanionActor | null {
  const data = pkg.card;
  const clips = new Map(animations.map((c) => [c.name, c] as const));
  if (!clips.has(data.baseLoop)) {
    log('warn', `companion '${data.id}': the model has no base loop '${data.baseLoop}'`);
    return null;
  }
  const walk = data.behaviour.walk;
  const forward = walk?.forward ?? '+z';
  const bounds = placement.scene?.bounds ?? walk?.bounds ?? null;
  const heading = placement.object ? headingForYaw(placement.object.rotation.y, forward) : 0;
  const flight = data.behaviour.flight;
  const lift = flight ? rootRise(clips.get(flight.clips.takeOff), flight.rootBone) : null;
  const drop = flight ? rootRise(clips.get(flight.clips.land), flight.rootBone) : null;
  const pivot = placement.object ? turnPivot(placement.object, clips, data, forward) : null;
  const variation = pkg.variation;
  const machine = new CompanionMachine(data, new Map(animations.map((c) => [c.name, c.duration] as const)), random, { heading, lift, pivot, ...(bounds ? { bounds } : {}), ...(variation ? { variation } : {}) });
  const missing = data.behaviour.fidgets.map((f) => f.clip).filter((c) => !clips.has(c));
  const slip = machine.walkSlipPerCycle;
  log('info', `companion '${data.id}' alive on '${data.baseLoop}' with fidgets [${machine.availableFidgets.join(', ')}]`
    + `${missing.length ? ` (not in the model yet: ${missing.join(', ')})` : ''}`
    + `; walking: ${machine.walkUnavailable ?? `on, slip ${slip === null ? 'unknown' : slip.toFixed(4)} u/cycle`}`
    + `; flight (the card's bounds; the stage re-resolves it): ${machine.flightUnavailable ?? `on${machine.flightHoverOnly ? `, hover only (${machine.flightHoverOnly})` : ''}, '${flight!.clips.takeOff}' lifts ${lift!.toFixed(3)} u`}`
    + `; postures: ${machine.posturesUnavailable ?? `on (${machine.postureNames.join(', ')})`}`);
  if (machine.postureNotes.length) log('info', `companion '${data.id}': ${machine.postureNotes.join('; ')}`);
  const turns = Object.keys(data.turns ?? {}).filter((c) => clips.has(c));
  if (turns.length) log('info', `companion '${data.id}': turn clips [${turns.join(', ')}] hand their yaw to the heading at their end, ${pivot ? `the root kept in place (${pivotBone(data)} at x ${pivot.x.toFixed(4)}, z ${pivot.z.toFixed(4)} u)` : 'about the model origin (no root bone found)'}`);
  if (lift !== null && drop !== null && !machine.flightUnavailable && Math.abs(lift + drop) > LIFT_TOLERANCE) {
    log('warn', `companion '${data.id}': '${flight!.clips.land}' drops ${(-drop).toFixed(3)} u but '${flight!.clips.takeOff}' lifts ${lift.toFixed(3)} u (the land should start at hover height)`);
  }
  const body = placement.object ? { object: placement.object, forward, bounds: machine.walkUnavailable ? null : bounds } : null;
  const turning = placement.object ? turnLayerFor(data, placement.object, forward, log) : null;
  if (machine.demoUnavailable === null) log('info', `companion '${data.id}': the scripted ${data.behaviour.turning!.demo!.path} demo replaces its life (behaviour.turning.demo)`);
  else if (data.behaviour.turning?.demo) log('warn', `companion '${data.id}': demo path refused: ${machine.demoUnavailable}`);
  const gaze = placement.object ? CompanionGaze.for(data, placement.object, forward, log) : null;
  const breathSpec = data.behaviour.breath;
  const breath = placement.object && breathSpec ? new BreathLayer(placement.object, breathSpec, forward, clips, random) : null;
  if (breath?.missing.length) log('warn', `companion '${data.id}': the breath skips bones the model lacks: ${breath.missing.join(', ')}`);
  const blendSpec = walk?.blend;
  const walkBlend = placement.object && blendSpec ? new WalkBlendRig(placement.object, blendSpec.poses) : null;
  if (walkBlend?.missing.length) log('warn', `companion '${data.id}': the walk blend skips bones the model lacks: ${walkBlend.missing.join(', ')}`);
  const jaw = placement.object ? JawLayer.for(data, placement.object, forward, log) : null;
  const blink = placement.object ? BlinkLayer.for(data, placement.object, random, log) : null;
  return new CompanionActor(mixer, clips, machine, log, body, turning, gaze, breath, walkBlend, jaw, blink);
}

/** The bone a turn clip yaws the body about: `behaviour.rootBone`, else the flight's. */
const pivotBone = (data: CompanionData) => data.behaviour.rootBone ?? data.behaviour.flight?.rootBone ?? null;

/**
 * Where the turn pivot (the root bone) sits off the placed object's origin, in the heading frame (+z forward), measured
 * on the base loop's first frame (the seam a turn clip starts and ends on). Null when no held clip is a turn clip, or the
 * model has no such bone. The pose is put back after.
 */
export function turnPivot(object: THREE.Object3D, clips: ReadonlyMap<string, THREE.AnimationClip>, data: CompanionData, forward: WalkSpec['forward']): { x: number; z: number } | null {
  const name = pivotBone(data);
  const bone = name ? object.getObjectByName(name) : undefined;
  if (!bone || !Object.keys(data.turns ?? {}).some((c) => clips.has(c))) return null;
  const scratch = new THREE.AnimationMixer(object);
  const base = clips.get(data.baseLoop);
  const action = base ? scratch.clipAction(base).play() : null;
  try {
    scratch.setTime(0);
    object.updateMatrixWorld(true);
    const w = bone.getWorldPosition(new THREE.Vector3());
    object.parent?.worldToLocal(w);
    return headingOffset({ x: w.x - object.position.x, z: w.z - object.position.z }, -headingForYaw(object.rotation.y, forward));
  } finally {
    action?.stop();
    scratch.uncacheRoot(object);
    object.updateMatrixWorld(true);
  }
}

/** The turn layer for a placed body, or null when it is off (the toggle, no block, or no scale for g), with the reason logged. */
export function turnLayerFor(data: CompanionData, object: THREE.Object3D, forward: WalkSpec['forward'], log: Log = () => undefined): CompanionTurning | null {
  const t = data.behaviour.turning;
  if (!t) return null;
  if (!t.layer) { log('info', `companion '${data.id}': turn layer off (behaviour.turning.layer false)`); return null; }
  if (!data.metresPerUnit) { log('warn', `companion '${data.id}': turn layer off: the card has no size.scaleMPerUnit (its g in model units)`); return null; }
  const rig = new TurnRig(object, t, forward);
  if (rig.missing.length) log('warn', `companion '${data.id}': the turn layer skips bones the model lacks: ${rig.missing.join(', ')}`);
  log('info', `companion '${data.id}': turn layer on (g ${TurnLayer.gravity(data.metresPerUnit).toFixed(2)} u/s², head leads ${t.head.leadSeconds}s)`);
  return { layer: new TurnLayer(t, TurnLayer.gravity(data.metresPerUnit)), rig, headLead: t.head.leadSeconds, followThrough: new FollowThrough(followThroughFor(t)) };
}
