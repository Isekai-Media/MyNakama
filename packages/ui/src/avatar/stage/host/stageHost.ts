/**
 * What the renderer holds for a stage (its only stage wiring): the presenter, the stage view once a companion is placed,
 * and a stage world's geometry (a v2 world.glb in metres, scaled into the companion's units and stood on its ground
 * line) tinted by the time of day. The renderer calls attach / detach / layout / update / takeManifest, nothing else.
 */
import * as THREE from 'three';
import { watchObsScenes } from '../../../api/obsScenes.ts';
import { SceneBehaviour, type SceneGaze } from '../../director/sceneBehaviour.ts';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StageSizePx } from '../../contracts/stage.ts';
import type { CompanionActor } from '../../companion/actor.ts';
import { MAX_ENGINE_STEP_S, type CompanionEngine } from '../../companion/v2/engine.ts';
import { VoiceFeed } from '../../companion/v2/voiceFeed.ts';
import { hasGeometry, presenterForManifest } from '../presenters/fromUrl.ts';
import { obsFloorTrimmed } from '../../contracts/world.ts';
import type { StagePresenter } from '../presenters/presenter.ts';
import { StageView, type StageCamera } from './stageView.ts';
import { tintAt } from '../look/tint.ts';
import { ContactShadow, type ShadowSpot } from '../space/shadow.ts';
import { drawnScale, v2ShadowSpot, V2_SHADOW_LOOK } from '../v2/v2Depth.ts';
import type { CanvasPx, FacecamRect } from '../space/facecamRect.ts';
import { FrameGovernor, isFrameCap, resolveGovernor } from '../../governor/frameGovernor.ts';
import { StageDirector, worldSpots } from '../../director/stageDirector.ts';
import { GazeTargets, stageToDepth, type Profile } from '../../gaze/gazeTargets.ts';
import { glowUniforms, nightAmount, patchGlow, type GlowUniforms } from '../look/glow.ts';
import { growRegion, regionSize, regionStick, unionRect, type Rect, type Region } from '../space/region.ts';
import { project, whereIs } from '../space/frame.ts';
import { v2Layout, V2_FRAME_ORIGIN } from '../v2/v2Frame.ts';
import { V2Presence, type LeaveAnswer } from '../v2/v2Presence.ts';
import { V2Cover } from '../v2/v2Cover.ts';
import { V2Pace, type V2PaceNow } from '../v2/v2Still.ts';
import { V2Commands, stageNames } from '../v2/v2Commands.ts';
import { MarkedFloor, marksBody } from '../v2/v2Marks.ts';
import { facecamPicture, sameBox, zoneThings } from '../v2/v2Picture.ts';
import type { PictureRect } from '../v2/obsMarks.ts';
import { readMarks } from '../v2/obsMarks.ts';
import type { StageMarkedSources } from '@nakama/contracts/settings';
import { companionCanFly, type CompanionManifest } from '@nakama/contracts/companion';
import type { RoamBounds } from '../../companion/behaviour.ts';
import { BUBBLE_MARGIN_PX, bubbleSizePx, placeBubble, readBubbleAnchor, V2_BUBBLE, type BubbleAnchor, type StageBubble } from '../look/bubble.ts';
import { BallBody, type BallWorld } from '../../physics/ball.ts';
import { BallPlay } from '../moves/ballPlay.ts';
import { energyEntry, resolveDirector } from '../../director/directorSpec.ts';
import { ReactionQueue, ReactionHub, eventKey, type EventPreferences, type ReactionNotice } from '../../companion/reactionQueue.ts';
import type { IdlePreferences } from '../../director/idleCycle.ts';
import type { Directive, InterruptResult } from '../../companion/machine.ts';
import type { PickAnswer } from '../moves/clipPick.ts';
import { StudioControls } from '../moves/studioControls.ts';
import type { ShowcaseReadout } from '../moves/showcase.ts';
import type { CompanionEnergy, CompanionRange } from '../../director/directorSpec.ts';
import { IdleGaze } from '../../gaze/idleGaze.ts';
import { seededRandom } from '../../companion/machine.ts';
import { ANY_ENERGY, EnergyPicker } from '../moves/anyEnergy.ts';
import { interestsAround } from '../moves/interests.ts';
import { FlightRange } from '../space/flightRange.ts';
import { BREATH_TEMPO, breathGain } from '../../life/breath.ts';
import type { VoiceState } from '../../face/jaw.ts';
import type { EngineState } from '../../preview/previewHooks.ts';
import { MANEUVER_CLIPS, type ManeuverResult } from '../../companion/flight/jetCarrier.ts';
import { flightDepthIntersection } from '../../companion/flight/jetDepth.ts';
import { MoveLane, type MoveAnswer, type MoveOption, type MoveRegistry, type MoveStart, type MoveStateLine } from '../moves/moveLane.ts';
import { AIR_THIRDS, THIRDS, activityOf, sceneList, thirdCentre, zoneOf } from '../moves/moveWhere.ts';
import { MOVE_ANSWER_KIND, readShownPart, type BodyAbilities, type ShownPart } from '@nakama/contracts/body';
import { shownWalk } from '../v2/v2Places.ts';
import type { NavTarget } from '../../navigator/navigator.ts';
import type { StageFrame } from '../space/frame.ts';

type Log = (level: 'debug' | 'info' | 'warn', msg: string, ctx?: Record<string, unknown>) => void;
/** How often the world's tint follows the clock, seconds. */
const TINT_EVERY_S = 30;
/**
 * The look's frames follow the head: a head turning faster than this is drawn on the cap's beat, its own follow's
 * settle included (so a seated look-at's tail never steps at the resting beat); slower, it has settled and holds nothing at full rate (a look costs the frames where the head moves,
 * not a fixed tail). Degrees per second of the gaze joints' summed yaw and pitch: 0.2 degrees in a resting beat, under
 * half a pixel at the snout at 240 px.
 */
const GAZE_SETTLED_DEG_PER_S = 2;
/** A turning head (or an idle look's easing target) keeps full rate this long past each update: past one resting beat. */
const GAZE_FOLLOW_HOLD_MS = 120;
/** A new target holds full rate this long first: the head starts on the next update, and that start is drawn too. */
const GAZE_START_HOLD_MS = 150;
/** The idle gaze's own seed on a seeded stage (a test's): its draws are its own, never the director's. */
const IDLE_GAZE_SEED = 0x1d1e;
/** The "any" energy's own seed on a seeded stage: its picks never move another stream's draws. */
const ANY_ENERGY_SEED = 0xa11e;
/** A new world cross-fades in over the one on stage over this long, seconds (never a cut). */
const WORLD_SWAP_FADE_S = 1.2;
/** The share of the world's tint the companion takes: lit by the same light, still itself. */
const COMPANION_TINT_SHARE = 0.5;
/** Relative luminance of a tint (Rec. 709). */
export const luminance = ([r, g, b]: [number, number, number]): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** How the companion settles where the preview sends it the two place postures a spot or a ledge gives. */
const SPOT_SETTLES = ['perch', 'edge_sit'] as const;
export type SpotSettle = (typeof SPOT_SETTLES)[number];

/** Where the head is (talkAnchor): the crown in pixels and whether the body is on stage. */
export interface TalkAnchor { x: number; y: number; onStage: boolean }

/** A place flown to along the top cruises at this share of the stage's flight height band (its very top grazes the frame's edge). */
const MOVE_TOP_SHARE = 0.8;
/** Within this of the depth edge it is already as near (or far) as it goes (units). */
const MOVE_DEPTH_EPS = 0.05;
/** A maneuver's refusal in words, for the move lane's answer. */
const MANEUVER_REASONS: Readonly<Record<string, string>> = { busy: 'it is busy', 'no-room': 'no room for it here', clearance: 'it would touch something', 'unknown-clip': 'it has no such maneuver' };

/** A script's id for a log line (it may be refused, so anything goes). */
const scriptId = (raw: unknown): string => (typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'string' ? (raw as { id: string }).id : 'unnamed');

/** A v2 body's ground speed above this is travel, metres a second. */
const V2_MOVING_M_PER_S = 1e-3;
/** The most of a late check a v2 body is played through, seconds (a page that slept a minute does not replay it). */
const V2_CATCH_UP_S = 0.5;
/** A v2 body's contact shadow on screen: its depth as a share of its width (lying on a surface, the deepest it is drawn). */
const V2_SHADOW_PAD = 0.35;
/** A region that would be more than this share of the stage is not worth a canvas of its own. */
const V2_REGION_MOST = 0.5;

export class StageHost {
  private view: StageView | null = null;
  private actor: CompanionActor | null = null;
  /** A v2 companion (port S3): the stage drives it ONLY through the CompanionEngine seam; the v1 actor's paths never see it. */
  private engineV2: CompanionEngine | null = null;
  /** The companion's voice as last handed to the stage (`speech`); a v2 face reads it once a frame, in `update`. */
  private voiceNow: VoiceState = { speaking: false, level: 0, live: false };
  private readonly v2Voice = new VoiceFeed();
  private world: THREE.Object3D | null = null;
  private tintIn = 0;
  private readonly shadow = new ContactShadow();
  /** The stage shadow switch (setStageShadow): on unless told off; kept across world loads and companions. */
  private shadowOn = true;
  /** The streamer's face-cam rectangle (setFacecamRect), kept for every view this host makes; null: never told. */
  private facecam: { rect: FacecamRect | null; canvasPx: CanvasPx } | null = null;
  /** The idle frame cap (governor/frameGovernor.ts), from the companion's `behaviour.governor`; null until one is placed. */
  private governor: FrameGovernor | null = null;
  private dormant = false;
  /** The user's frame cap (setFrameCap), kept for a companion placed later; Infinity: none. */
  private frameCap = Infinity;
  /** A choreographer's script that came before any companion: the latest one, played when the companion arrives. */
  private heldScript: unknown = null;
  /** The gaze target last picked (its telemetry line is written on a change). */
  private gazeKind = 'nothing';
  /** The user's size setting, kept for every view this host makes. */
  private size = 1;
  /** The director (director/): moods, a daily rhythm, scripts and spots; null without `behaviour.director`. */
  private director: StageDirector | null = null;
  private reactions: ReactionQueue | null = null;
  /** A streamer event a body without an `events` block played through the interrupt map (the queue does not track it). */
  private unqueuedAlert = false;
  /** The move lane (stage/moveLane.ts): the brain's named moves, beside the reaction queue. */
  private moves: MoveLane | null = null;
  /** The spot hold the lane's last move took (its release lets go of that one only, never a studio hold). */
  private moveHold: { lifeWas: boolean } | null = null;
  private readonly reactionHub = new ReactionHub();
  private behaviourPrefs: { events?: EventPreferences; idle?: IdlePreferences } = {};
  private readonly clock: () => Date;
  /** What the companion looks at (gaze/gazeTargets.ts): the streamer profile on an OBS stage, the desktop's elsewhere. */
  private readonly targets: GazeTargets;
  private readonly gazePoint = new THREE.Vector3();
  /** The idle gaze (gaze/idleGaze.ts): what it looks at on its own, at the energy's cadence, when nothing else has the gaze. */
  private readonly idleGaze: IdleGaze;

  /** The glow mark's uniforms (glow.ts): every patched world material reads these; the tint sets them. */
  readonly glow: GlowUniforms = glowUniforms();
  /** The world's balls: each a physics body only. Prop models left Nakama (2026-12-09): nothing draws a ball until V2. */
  private ballsNow: Array<{ id: string; ref: string; body: BallBody }> = [];
  private play: BallPlay | null = null;
  /** How many pushes it has played (the director's ball play). */
  ballPlays = 0;
  /** The region's size (grow-only until the next layout). */
  private regionWH: { w: number; h: number } | null = null;
  /** A v2 body's resting region size: the pre-size, grown only on the ground (regionV2); sized again with `regionWH`. */
  private restWH: { w: number; h: number } | null = null;
  /** The last placed region box, kept sticky via regionStick so idle frames never thrash CSS transform / viewOffset. */
  private lastRegion: Region | null = null;
  /** Whether the attached v2 companion can fly (pre-sizes the region with wing room to avoid mid-flight reallocations). */
  private v2CanFly = false;
  /** A v2 body as stage pixels (v2Cover.ts): its box and its joints' motion; null without one. */
  private cover: V2Cover | null = null;
  /** A v2 body's pace (v2Still.ts): what "still" is for a body that always breathes. */
  private readonly pace = new V2Pace();
  private paceNow: V2PaceNow | null = null;
  /** The idle rate (setIdleFps): a v2 body holding a posture is drawn no faster; null: only as often as its motion needs. */
  private idleFps: number | null = null;
  /** Which of a v2 body's clips are gaits (travel, whatever its ground speed reads). */
  private v2Gaits: ReadonlySet<string> = new Set();
  /** The v2 voice's level as last fed (the mouth is still closing above 0). */
  private v2Loud = 0;
  /** Was the v2 body hidden in place on the last drawn frame? */
  private hiddenDrawn = false;
  /** The tint last drawn (null: none yet). */
  private lastTint: [number, number, number] | null = null;
  /** Something not on the companion changed (a tint): draw the next check. */
  private redraw = true;
  /** The studio's preview controls (studioControls.ts: a pick, the showcase): while they hold the companion, the director waits. */
  private readonly studio: StudioControls;
  /** The streamer's energy and range (companionPrefs), kept for a companion placed later. */
  private energyNow: { energy: CompanionEnergy; range: CompanionRange } = { energy: 'calm', range: 'everywhere' };
  private readonly sceneBehaviour = new SceneBehaviour();
  private stopScenes: (() => void) | null = null;
  private sceneGaze: SceneGaze = null;
  /** The air-only fallback last logged (once per reason). */
  private airLogged: string | null = null;
  /** The preview's hour (the studio's lighting choice), or null: the clock. */
  private hourOverride: number | null = null;
  /** The thought bubble's anchor (the species' `anchors.bubble`) and its bone, found once per companion. */
  private bubbleAt: { anchor: BubbleAnchor; bone: THREE.Object3D } | null = null;
  /** The bubble's box on the stage while it shows (the region covers it), or null. */
  private bubbleRect: Rect | null = null;
  private readonly bubbleV = new THREE.Vector3();
  /** A v2 body's frame anchor (the world origin, v2Frame.ts V2_FRAME_ORIGIN), as the shadow places around it. */
  private readonly v2Anchor = new THREE.Vector3(V2_FRAME_ORIGIN.x, V2_FRAME_ORIGIN.y, V2_FRAME_ORIGIN.z);
  /** A preview spot request in force (goToSpot): the director waits and the life is off until the next pick; null: none. */
  private spotHold: { lifeWas: boolean } | null = null;
  /** The directed flight under way, measured to its landing (flightRange.ts). */
  private flightRange: FlightRange | null = null;
  /** Worlds fading: in (dir 1) or out (dir -1), and how far (0..1). */
  private fades: Array<{ object: THREE.Object3D; dir: 1 | -1; k: number }> = [];

  constructor(private presenter: StagePresenter, private readonly root: THREE.Object3D, private readonly opts: { heightPx?: number; log?: Log; clock?: () => Date; random?: () => number; loadWorld?: (url: string) => Promise<THREE.Object3D>; viewer?: () => { x: number; y: number; z: number } | null } = {}) {
    this.basePresenter = presenter;
    this.clock = opts.clock ?? (() => new Date());
    this.studio = new StudioControls(opts.log);
    this.targets = new GazeTargets(profileOf(presenter));
    // Its own stream (seeded when the stage is: tests stay repeatable), so a look never moves the director's draws.
    this.idleGaze = new IdleGaze(opts.random ? seededRandom(IDLE_GAZE_SEED) : Math.random);
    this.anyEnergy = new EnergyPicker(opts.random ? seededRandom(ANY_ENERGY_SEED) : Math.random);
  }

  /**
   * The cursor at a stage pixel (the desktop window's hit-test poll, a pointer move on the canvas): the gaze follows it
   * while it moves. True when it is near enough to the companion to wake the frames (CURSOR_WAKE_RADIUS_PX).
   */
  cursor(px: number, py: number): boolean {
    // Only a cursor that moved near the companion wakes the frames: one parked there (the poll repeating its point)
    // moves nothing, and kept the window at full rate for as long as it rested.
    const moved = this.targets.mouse(px, py, this.clock().getTime());
    // A v2 companion's feedEngine only forwards 'user'/'camera' gaze targets, never the mouse cursor — waking
    // desktop mode to 60 fps whenever the mouse moves near a v2 companion burns frames with zero visual effect.
    if (this.engineV2) return false;
    const r = this.view?.screenRect();
    return moved && !!r && this.targets.near(px, py, r);
  }
  /** Spoken to (a conversation turn): it looks at the user (desktop) or the webcam (streamer), with a head tilt. */
  spokenTo(on: boolean): void { this.spokenNow = on; this.targets.spokenTo(on); this.actor?.setSpokenTo(on); }
  /** Spoken to on the last frame (a v2 body's Idle life attends). */
  private spokenNow = false;
  /**
   * The companion's own voice this frame (face/jaw.ts): its jaw follows it from the next update. While a line plays or
   * the mouth is still closing, the frames stay at full rate (the jaw is no probe of the governor's displacement).
   */
  speech(v: VoiceState): void {
    this.voiceNow = v;
    const a = this.actor, jaw = a?.jawLayer;
    if (!a) return;
    a.setVoice(v);
    if (!jaw) return;
    const now = performance.now();
    if (v.speaking || jaw.open > 0) this.wake(now);
    this.jawLine(v, jaw.angleDeg, jaw.open, now);
  }
  /** The line being spoken, for its telemetry: the jaw's peak, whether it heard the voice, when the voice stopped. */
  private spoke: { peakDeg: number; live: boolean; endedAt: number | null } | null = null;
  /** One line per spoken line, once the jaw is shut (the film and the tests read it: the mouth never stays open after the sound). */
  private jawLine(v: VoiceState, angleDeg: number, open: number, now: number): void {
    if (v.speaking) {
      const s = (this.spoke ??= { peakDeg: 0, live: false, endedAt: null });
      s.peakDeg = Math.max(s.peakDeg, angleDeg);
      s.live ||= v.live;
      s.endedAt = null;
      return;
    }
    const s = this.spoke;
    if (!s) return;
    s.endedAt ??= now;
    if (open > 0) return;
    this.opts.log?.('info', `jaw: a line spoke (${s.live ? 'with the voice' : 'the flap: no audio graph'}), opened up to ${s.peakDeg.toFixed(1)}°, shut ${Math.round(now - s.endedAt)} ms after it`);
    this.spoke = null;
  }
  /** The `lookAt` command: hold the cursor, the camera (the user or the webcam), nothing, or a stage pixel. */
  lookAt(target: 'cursor' | 'camera' | 'none' | [number, number]): void {
    this.sceneBehaviour.look(target);
    this.applySceneGaze(this.sceneBehaviour.resolve().gaze);
  }
  private applySceneGaze(target: SceneGaze): void {
    if (target === null) { this.targets.point(null); this.targets.force(null); return; }
    if (Array.isArray(target)) {
      const f = this.view?.frame, b = this.actor?.swept();
      this.targets.point(f && b ? stageToDepth(f, target[0], target[1], b.z) : null);
      this.targets.force(null);
      return;
    }
    this.targets.point(null);
    this.targets.force(target === 'cursor' ? 'mouse' : target === 'none' ? 'none' : this.targets.profile === 'streamer' ? 'camera' : 'user');
  }

  get kind(): StagePresenter['kind'] { return this.presenter.kind; }
  /** The contact shadow's mesh (in the scene while a companion is placed). */
  get shadowMesh(): THREE.Object3D { return this.shadow.mesh; }
  /** The stage's companion and view (the showcase and the tests read them); null until a companion is placed. */
  get companion(): { actor: CompanionActor; view: StageView } | null { return this.actor && this.view ? { actor: this.actor, view: this.view } : null; }

  /** The v2 companion the stage drives through the seam; null until one is placed. */
  get engine(): CompanionEngine | null { return this.engineV2; }

  /**
   * A v2 companion was placed: the stage steps it every update and hands it the energy, through the seam only (the first
   * companion placed only, v1 or v2). Its places, perches and moves come in S6; its reactions in S5.
   */
  attachEngine(engine: CompanionEngine): void {
    if (this.actor || this.engineV2) return;
    this.engineV2 = engine;
    // The idle canvas (C8): a v2 body is governed as a v1 actor is, on the governor's own numbers (a manifest names none).
    this.governor = new FrameGovernor(resolveGovernor(undefined));
    this.governor.setDormant(this.dormant);
    this.governor.setFrameCap(this.frameCap);
    this.cover = new V2Cover(engine.object); // still in its rest pose: the flesh round its joints is measured here
    this.v2Gaits = new Set(engine.clips.filter((c) => c.kind === 'gait').map((c) => c.name));
    this.v2CanFly = companionCanFly((engine as { man?: CompanionManifest }).man);
    this.pace.reset(); this.paceNow = null; this.lastRegion = null; this.hiddenDrawn = false;
    this.root.add(this.shadow.mesh); // its contact shadow, at the scale it is drawn (v2Depth.ts)
    engine.setEnergy(this.energyNow.energy);
    // Port S6a: the brain's door for the v2 body, the same move lane as a v1 actor's, through the one v2 adapter.
    this.v2Cmd = new V2Commands({
      engine: () => this.engineV2, frame: () => this.engineFrame, presence: () => this.framePresence.state, away: () => this.framePresence.away,
      leave: (edge) => this.leaveStage(edge), comeBack: () => this.comeBack(),
      energy: () => this.energyNow.energy, energyChoice: () => this.energyChoice(), setEnergy: (name) => this.energyMove(name),
      speaking: () => this.voiceNow.speaking, voice: () => this.voiceNow, // a told move lasts as long as the voice; an alert's dance ends on its planned end (moveWindow.ts)
      presenter: () => this.presenter.kind, facecam: () => this.facecam, // the walls' words, and the camera in the scene list
      marks: () => this.markedFloor(), region: () => this.regionNow(), // the marked OBS sources: solids and perches
      camRect: () => this.camRect(), // the face cam's live box: the no-movement zone follows it (v2Picture.ts)
      hidden: () => this.framePresence.hidden, hiddenSeconds: () => this.framePresence.hiddenSeconds, // no clear spot: not drawn (fix round 2)
      hide: (by) => this.framePresence.hide(by), show: () => this.framePresence.show(),
      log: (level, msg, ctx) => this.opts.log?.(level, msg, ctx),
    });
    this.moves = new MoveLane(this.v2Cmd.moveHost());
  }
  /** The one v2 adapter (port S6a): the renderer's raw play / action / locomote for a v2 body go here; null without one. */
  get v2Commands(): V2Commands | null { return this.engineV2 ? this.v2Cmd : null; }
  private v2Cmd: V2Commands | null = null;

  /** A companion was placed: the stage takes it over (the first one only). */
  attach(actor: CompanionActor): void {
    if (this.actor || this.engineV2) return;
    this.actor = actor;
    this.root.add(this.shadow.mesh);
    this.governor = new FrameGovernor(resolveGovernor(actor.data.behaviour.governor));
    this.governor.setDormant(this.dormant);
    this.governor.setFrameCap(this.frameCap);
    this.view = new StageView(this.presenter, actor, { heightPx: this.opts.heightPx, log: this.opts.log });
    actor.setAirLandingProvider((brake) => this.view?.landForReaction(brake) ?? null);
    actor.setManeuverProvider({
      bounds: () => this.view?.frame ? { walk: this.view.frame.walk, flight: this.view.frame.flight } : null,
      busy: () => this.view?.navigating ?? false,
      landingFloor: (x, z) => this.view?.heightOn('ground', x, z) ?? 0,
      reserve: (plan, begin) => this.view?.reserveManeuver(plan, begin) ?? { ok: false, reason: 'no-room' },
    });
    this.view.setSizeMultiplier(this.size);
    if (this.facecam) this.view.setFacecamRect(this.facecam.rect, this.facecam.canvasPx);
    this.director = StageDirector.for(actor, { view: () => this.view, world: () => this.view?.world ?? this.presenter.world, playBall: () => this.playBall(), ballNear: () => this.ballNear(), playing: () => this.ballPlaying }, this.opts.random);
    this.reactions = new ReactionQueue(actor.data.behaviour, actor.clipDurations, actor, this.opts.random, (notice) => this.reactionHub.emit(notice));
    this.moves = new MoveLane(this.moveHost());
    this.setBehaviourPreferences(this.behaviourPrefs);
    this.setupBalls();
    this.director?.world(this.presenter.world?.ground.style);
    this.placeWorld();
    this.tint();
    this.applyEnergy();
    this.findBubbleBone(actor);
    this.playHeldScript();
    // Only an attached OBS companion owns this read-only feed. Reload disposes and snapshots afresh.
    if (this.basePresenter.kind === 'obs' && typeof window !== 'undefined') {
      this.stopScenes = watchObsScenes(state => {
        this.sceneBehaviour.scene(state.state === 'connected' ? state.behaviour : 'default');
        this.applySceneBehaviour();
      });
    }
  }

  /** The script held for this companion, played now (or refused, with the reasons, now). */
  private playHeldScript(): void {
    const raw = this.heldScript;
    if (raw === null) return;
    this.heldScript = null;
    const reasons = this.playScript(raw);
    if (reasons.length) this.opts.log?.('warn', `held behaviour script refused: ${reasons.join('; ')}`);
    else this.opts.log?.('info', `held behaviour script '${scriptId(raw)}' played`);
  }

  /** The bone the species names for the bubble (its head), on this companion's model; logged when it is missing. */
  private findBubbleBone(actor: CompanionActor): void {
    const { anchor, errors } = readBubbleAnchor(actor.data.behaviour.anchors?.bubble);
    if (errors.length) this.opts.log?.('warn', `bubble anchor refused: ${errors.join('; ')}`);
    const bone = anchor ? actor.object?.getObjectByName(anchor.bone) ?? null : null;
    if (anchor && !bone) this.opts.log?.('warn', `bubble anchor: the model has no bone '${anchor.bone}'`);
    this.bubbleAt = anchor && bone ? { anchor, bone } : null;
  }

  detach(): void {
    this.stopScenes?.(); this.stopScenes = null;
    this.sceneBehaviour.scene('default');
    this.applySceneBehaviour();
    this.actor?.setAirLandingProvider(null);
    this.actor?.setManeuverProvider(null);
    this.v2Cmd?.dispose(); // a face an alert raised is let go on the outgoing engine (fix round 1, finding 6)
    this.engineV2 = null;
    this.cover = null;
    this.paceNow = null;
    this.lastRegion = null;
    this.v2CanFly = false;
    this.engineFrame = null;
    this.framePresence.reset();
    this.releaseSpot();
    this.view?.dispose();
    this.root.remove(this.shadow.mesh);
    this.actor = null;
    this.view = null;
    this.governor = null;
    this.director = null;
    this.reactions = null;
    this.unqueuedAlert = false;
    this.moves = null;
    this.v2Cmd = null;
    this.moveHold = null;
    this.lastManeuver = null;
    this.maneuverFrameSent = null;
  }

  /** The director's mind, for the tests: its mood and phase (null without a director). */
  get mind(): { mood: string; phase: string } | null { return this.director ? { mood: this.director.mood, phase: this.director.phase } : null; }
  /** The user is there (a hit on the companion, the app's presence): it keeps the companion awake, and wakes it. */
  noteInput(): void { this.director?.input(this.clock()); }
  /**
   * The app's presence (keys and mouse, the kind of app in front): only an active sample is input (an inactive one is
   * not, so the companion settles when the user has gone); the foreground kind goes to the director.
   */
  presence(p: { active: boolean; foreground?: { kind: string } }): void {
    if (p.active) this.noteInput();
    if (p.foreground) this.foreground(p.foreground.kind);
  }
  /** The kind of app in front (the app's presence): the director's moods read it. */
  foreground(kind: string): void { this.director?.foreground(kind); }
  /**
   * The Companion Studio's preview: play one of the companion's clips through its state machine (clipPick.ts). A
   * one-shot plays then rests; a loop holds until the next pick; the base loop gives the life and the director back.
   * Refused, with the reason, while it has no companion, plays with the ball or is on its way to a spot. A pick is
   * input (someone is there), as a hit on the companion is.
   */
  pick(clip: string): PickAnswer {
    const a = this.actor;
    if (!a) return { ok: false, reason: 'no companion on this stage yet' };
    if (this.play) return { ok: false, reason: 'it is playing with the ball: pick again when it is done' };
    if (this.view?.navigating) return { ok: false, reason: 'it is on its way to a spot: pick again when it settles' };
    this.moves?.yieldToStudio();
    this.noteInput(); // a click in the studio is someone at the screen: the director, given back on rest, finds them there
    this.releaseSpot(); // a pick takes over from a spot request: the life as it was, then the pick's own hold (or rest)
    const r = this.studio.pick(a, clip);
    if (r.ok) this.wake(performance.now());
    return r;
  }
  /** The studio holds the companion (a pick other than rest is in force). */
  get studioHeld(): boolean { return this.studio.picking; }

  /**
   * The studio preview's spot request (the chain film's perch and edge-sit, which the director's own visits
   * bring only every 10-25 minutes): go to a world spot (by id, else the first of that kind) or a surface (by id) and, with
   * a settle, end there perched or edge-sitting. It makes the calls the director's spot action ends in
   * (StageDirector.goToSpot: the view's goTo with the settle; goToward, as near as it can get, without one), then holds
   * the companion there as a pick holds a loop: the director waits and the life is off until the next pick (rest gives
   * both back). A settle the place cannot take is refused with the navigator's reason, never swapped for a stand. Like
   * a pick it is input, and the renderer logs the answer.
   */
  goToSpot(spot: string, settle?: SpotSettle): PickAnswer {
    this.moves?.yieldToStudio();
    return this.goToSpotNow(spot, settle);
  }
  private goToSpotNow(spot: string, settle?: SpotSettle): PickAnswer {
    const a = this.actor, view = this.view;
    if (!a || !view) return { ok: false, reason: 'no companion on this stage yet' };
    if (settle !== undefined && !(SPOT_SETTLES as readonly string[]).includes(settle)) return { ok: false, reason: `settle must be perch or edge_sit, not '${String(settle)}'` };
    if (this.play) return { ok: false, reason: 'it is playing with the ball: ask again when it is done' };
    if (view.navigating) return { ok: false, reason: 'it is on its way to a spot: ask again when it settles' };
    if (this.studio.holding) return { ok: false, reason: 'the studio holds it (a pick or the showcase): pick rest first' };
    const spots = worldSpots(this.view?.world ?? this.presenter.world ?? null);
    const byId = spots.find((s) => s.id === spot), byKind = byId ? undefined : spots.find((s) => s.kind === spot);
    const surface = byId || byKind ? undefined : view.surfaces.find((s) => s.id === spot);
    const target = byId ?? byKind ? { spot: (byId ?? byKind)!.id } : surface ? { surface: surface.id } : null;
    if (!target) return { ok: false, reason: `the world has no spot or surface '${spot}' (spots: ${spots.map((s) => s.id).join(', ') || 'none'})` };
    const where = 'spot' in target ? (byKind ? `spot '${target.spot}' (a ${spot})` : `spot '${target.spot}'`) : `surface '${target.surface}'`;
    // Held before the route starts: the navigator keeps the life as it finds it and gives that back on arrival, so it
    // must find it off (a hold taken after would be undone by the arrival). A refusal gives the hold back.
    const route = this.withHold(() => settle ? view.goTo({ ...target, settle }) : view.goToward(target));
    if (!route.ok) return { ok: false, reason: `${where}: ${route.reason}` };
    this.noteInput();
    this.wake(performance.now());
    const moves = route.moves.map((m) => m.kind).join(', ') || 'already there';
    return { ok: true, reason: `goes to ${where}${settle ? `, to ${settle} there` : ''} (${moves}); held there until the next pick` };
  }

  /**
   * The studio's directed flight (slice C, the preview's fly op): to the stage's world x at `height` above the floor
   * (units), at the world depth `z` when given (else where it is), clamped to the stage and its solids, from the
   * ground (a top has no flight: send it down first, a spot).
   * Held like a spot request: the life is off until the next pick. Refused with the reason, as goToSpot is.
   */
  flyTo(x: number, height: number, z?: number): PickAnswer {
    this.moves?.yieldToStudio();
    return this.flyToNow(x, height, z);
  }
  private flyToNow(x: number, height: number, z?: number, hold = false): PickAnswer {
    const a = this.actor, view = this.view;
    if (!a || !view) return { ok: false, reason: 'no companion on this stage yet' };
    if (!Number.isFinite(x) || !Number.isFinite(height) || height < 0) return { ok: false, reason: 'x and height must be finite numbers, the height at least 0' };
    if (z !== undefined && !Number.isFinite(z)) return { ok: false, reason: 'z must be a finite number when given' };
    if (this.play) return { ok: false, reason: 'it is playing with the ball: ask again when it is done' };
    if (view.navigating) return { ok: false, reason: 'it is on its way to a spot: ask again when it settles' };
    if (this.studio.holding) return { ok: false, reason: 'the studio holds it (a pick or the showcase): pick rest first' };
    if (view.standingOn !== 'ground') return this.flyFromTop(x, height, z, hold);
    const r = this.withHold(() => a.flyTo(x, height, z, { hold }));
    if (!r.ok) return { ok: false, reason: r.reason };
    this.flightRange = new FlightRange();
    this.noteInput();
    this.wake(performance.now());
    const clamped = Math.abs(r.x - x) > 1e-6 || Math.abs(r.height - height) > 1e-6 || (z !== undefined && Math.abs(r.z - z) > 1e-6);
    const depth = z === undefined ? '' : `, z ${r.z.toFixed(2)}`, asked = z === undefined ? '' : `, z ${z.toFixed(2)}`;
    return { ok: true, reason: `flies to x ${r.x.toFixed(2)}, height ${r.height.toFixed(2)}${depth}${clamped ? ` (asked x ${x.toFixed(2)}, height ${height.toFixed(2)}${asked}: clamped to the stage and its solids)` : ''}; held there until the next pick` };
  }

  /**
   * A directed flight asked while it stands (or sleeps) on a top flies from there by the navigator
   * (StageView.flyFromTop): held like a spot, it wakes, takes off from the top and lands on the floor at the asked x and
   * depth, having cruised at the asked height. Refused only where no route exists, with the navigator's reason.
   */
  private flyFromTop(x: number, height: number, z?: number, hover = false): PickAnswer {
    const view = this.view!, top = view.standingOn;
    const r = this.withHold(() => view.flyFromTop(x, height, z, hover));
    if (!r.ok) return { ok: false, reason: `from '${top}': ${r.reason}` };
    this.flightRange = new FlightRange();
    this.noteInput();
    this.wake(performance.now());
    const clamped = Math.abs(r.x - x) > 1e-6 || Math.abs(r.height - height) > 1e-6 || (z !== undefined && Math.abs(r.z - z) > 1e-6);
    const depth = z === undefined ? '' : `, z ${r.z.toFixed(2)}`, asked = z === undefined ? '' : `, z ${z.toFixed(2)}`;
    // Under the top it leaves, a cruise would go down through what holds the top up: it cruises no lower than the top.
    const why = r.height > height + 1e-6 ? `from '${top}' it cruises no lower than ${r.height.toFixed(2)} u, the top's height plus its hover` : 'to the stage and its solids';
    const moves = r.route.ok ? r.route.moves.map((m) => m.kind).join(', ') : '';
    return { ok: true, reason: `flies to x ${r.x.toFixed(2)}, height ${r.height.toFixed(2)}${depth}${clamped ? ` (asked x ${x.toFixed(2)}, height ${height.toFixed(2)}${asked}: clamped: ${why})` : ''}; from '${top}' it takes off from the top first (${moves}); held there until the next pick` };
  }

  /**
   * Every held route's one hold (a spot request, a directed flight, the move lane's moves): the spot hold is taken if none
   * is in force (the life off, the director waiting) before `go` runs, so the route finds the life off and gives it back
   * off on arrival; a refusal gives a hold it took back. A hold already in force is left as it is.
   */
  private withHold<R extends { ok: boolean }>(go: () => R): R {
    const a = this.actor!, fresh = !this.spotHold;
    if (fresh) { this.spotHold = { lifeWas: a.lifeOn }; a.setLife(false); }
    const r = go();
    if (!r.ok && fresh) this.releaseSpot();
    return r;
  }

  /** A spot request is in force: the life back as it was, the director free again. */
  private releaseSpot(): void {
    const h = this.spotHold;
    if (!h) return;
    this.spotHold = null;
    this.actor?.setLife(h.lifeWas);
  }

  /** The surface it stands on (null: not placed), for the preview's answers and the tests. */
  get standingOn(): string | null { return this.view?.standingOn ?? null; }
  /** A route (or its settle) is under way. */
  get travelling(): boolean { return this.view?.navigating ?? false; }

  /**
   * The Showcase (the studio preview only): every clip it holds back to back until off (studioControls.ts). True when the
   * stage is now as asked; false with no companion or nothing to tour.
   */
  showcase(on: boolean): boolean {
    const a = this.actor;
    if (!a) return !on;
    if (on) { this.moves?.yieldToStudio(); this.releaseSpot(); } // the tour takes over from a spot request
    const ok = this.studio.showcase(a, on);
    if (ok) this.wake(performance.now());
    return ok;
  }
  /** The crown the bubble rides, around the anchor (the head bone plus the species' offset in standing heights). */
  private crownLocal(): { x: number; y: number; z: number } | null {
    const b = this.bubbleAt, a = this.actor, m = a?.metrics();
    if (!b || !a || !m) return null;
    const v = b.bone.getWorldPosition(this.bubbleV), o = a.anchorPosition, h = m.standingHeight, [ox, oy, oz] = b.anchor.offset;
    return { x: v.x - o.x + ox * h, y: v.y - o.y + oy * h, z: v.z - o.z + oz * h };
  }

  /** The crown on the stage, pixels (null without a stage companion or an anchor). */
  bubbleCrownPx(): { x: number; y: number } | null {
    const f = this.view?.frame, c = this.crownLocal();
    return f && c ? project(f, c) : null;
  }

  /**
   * Where the head is, for a box that rides it: the crown in stage pixels, the
   * point the bubble rides, and whether the body is on stage. A v2 body's crown is the engine's own (`crownAt`), a v1
   * body's the bubble anchor's (`crownLocal`). Null with no companion, or none with a head to anchor to.
   */
  talkAnchor(): TalkAnchor | null {
    if (this.engineV2) {
      const f = this.engineFrame, c = f && this.engineV2.crownAt(this.bubbleV);
      if (!f || !c) return null;
      const p = project(f, c);
      return { x: p.x, y: p.y, onStage: this.framePresence.state?.where !== 'outside' && !this.framePresence.hidden };
    }
    const p = this.bubbleCrownPx(), f = this.view?.frame, sw = this.actor?.swept();
    if (!p || !f || !sw) return null;
    return { x: p.x, y: p.y, onStage: whereIs(f, sw).where !== 'outside' };
  }

  /**
   * The thought bubble's place now (bubble.ts): its world centre and size at the crown's depth, its tail across the
   * cloud (toward the head), its box on the stage, and whether it shows (hidden off stage). Null without a stage
   * companion whose card names a bubble anchor, or a v2 body with no head joint (the renderer keeps its own placement then).
   */
  bubble(text: string | null): StageBubble | null {
    if (this.engineV2) return this.bubbleV2(text);
    const f = this.view?.frame, a = this.actor, c = this.crownLocal(), m = a?.metrics(), sw = a?.swept();
    if (!f || !a || !c || !m || !sw || !this.bubbleAt) return null;
    const { width, gap } = this.bubbleAt.anchor;
    return this.placeAt(f, c, a.anchorPosition, m.standingHeight, width, gap, text, whereIs(f, sw).where !== 'outside');
  }

  /**
   * A v2 companion's bubble: the crown is the
   * body's own (the engine's `crownAt`: its look-at head joint, raised to the manifest's height), the frame's anchor is
   * the world origin (v2Frame.ts), and it hides while the body is wholly out of the scene (V2Presence).
   */
  private bubbleV2(text: string | null): StageBubble | null {
    const e = this.engineV2!, f = this.engineFrame, c = e.crownAt(this.bubbleV);
    if (!f || !c) return null;
    const onStage = this.framePresence.state?.where !== 'outside' && !this.framePresence.hidden; // no bubble over a hidden body
    // Sized by the height it is drawn at (depth through scale): the gap and the cloud grow and shrink with the body.
    return this.placeAt(f, { x: c.x, y: c.y, z: c.z }, V2_FRAME_ORIGIN, e.scale.height * drawnScale(e), V2_BUBBLE.width, V2_BUBBLE.gap, text, onStage, true);
  }

  /**
   * The contact shadow's spot now and the anchor it is placed around: a v2 body's from its place and the scale it is
   * drawn at (v2Depth.ts; none while hidden in place), a v1 actor's from its view. Null: nothing to shade.
   */
  private shadowNow(): { spot: ShadowSpot; anchor: THREE.Vector3 } | null {
    const e = this.engineV2;
    if (e) {
      const f = this.engineFrame, s = e.state;
      if (!f || this.framePresence.hidden) return null;
      const look = this.presenter.world?.contactShadow ?? V2_SHADOW_LOOK;
      return { spot: v2ShadowSpot(f, e.scale, { x: s.x, y: e.height ?? 0, z: s.z }, drawnScale(e), look), anchor: this.v2Anchor };
    }
    const spot = this.view?.shadowSpot();
    return spot && this.actor ? { spot, anchor: this.actor.anchorPosition } : null;
  }

  /**
   * The bubble at a crown (frame units, around the frame's anchor `o`), sized by the companion's standing height.
   * `fitAbove` (a v2 body, whose drawn height follows its depth): the cloud is no taller than the room above the crown.
   */
  private placeAt(f: StageFrame, c: { x: number; y: number; z: number }, o: { x: number; y: number; z: number }, standingHeight: number, width: number, gap: number, text: string | null, onStage: boolean, fitAbove = false): StageBubble {
    const pxPerUnit = f.pxPerUnit * (f.distance / Math.max(1e-6, f.distance - c.z)); // at the crown's depth
    const heightPx = standingHeight * f.pxPerUnit; // its set on-screen height (the stage plane): the bubble is sized by it
    const crown = project(f, c);
    const room = fitAbove ? crown.y - gap * heightPx - BUBBLE_MARGIN_PX : Infinity;
    const size = bubbleSizePx(heightPx, width, text, f.sizePx.widthPx, room);
    const p = placeBubble({ crown, stage: { w: f.sizePx.widthPx, h: f.sizePx.heightPx }, size, gapPx: gap * heightPx, text: !!text, onStage });
    const at = stageToDepth(f, p.cx, p.cy, c.z);
    return {
      visible: p.visible,
      position: new THREE.Vector3(o.x + at.x, o.y + at.y, o.z + at.z),
      worldW: size.w / pxPerUnit,
      worldH: size.h / pxPerUnit,
      tail: p.tail,
      rectPx: { minX: p.cx - size.w / 2, maxX: p.cx + size.w / 2, minY: p.cy - size.h / 2, maxY: p.cy + size.h / 2 },
    };
  }

  /** The bubble shows in this box (the region canvas covers it), or went (null: the region is sized again without it). */
  showBubble(rect: Rect | null): void {
    if (!rect && this.bubbleRect) { this.regionWH = null; this.lastRegion = null; }
    this.bubbleRect = rect;
  }

  /** Something not on the companion changed (the bubble's dots): draw the next check. */
  requestDraw(): void { this.redraw = true; }

  /** The showcase's readout due now (about 1 Hz while it runs, once more when it stops), or null. */
  readout(): ShowcaseReadout | null { return this.studio.readout(); }
  /** The renderer's own frame work, ms (the showcase's readout counts it). */
  noteWork(ms: number): void { this.studio.work(ms); }

  /**
   * The streamer's energy and range (the `companionPrefs` command): the energy's cadence to the life and the director
   * (calm: today's numbers), the range to the life's picks. Air only with no room to fly lives on the ground (logged).
   */
  setEnergy(energy: CompanionEnergy, range: CompanionRange): void {
    const told = this.toldEnergy;
    this.toldEnergy = energy;
    // Under "any" the same Settings energy again (a range save, a reconnect's prefs) is no new word: it keeps picking.
    if (this.anyEnergy.on && energy === told) { this.applyPrefs(this.prefs.energy, range); return; }
    this.anyEnergy.stop();
    this.applyPrefs(energy, range);
  }
  /** The streamer's energy as the stage plays it (a level: under "any", the one it picked), the range kept. */
  private applyPrefs(energy: CompanionEnergy, range: CompanionRange): void {
    this.prefs = { energy, range };
    this.sceneBehaviour.preferences(energy, range);
    this.applySceneBehaviour(true);
  }
  private applySceneBehaviour(preferenceCommand = false): void {
    const { energy, range, gaze } = this.sceneBehaviour.resolve();
    const changed = energy !== this.energyNow.energy || range !== this.energyNow.range;
    const gazeChanged = JSON.stringify(gaze) !== JSON.stringify(this.sceneGaze);
    this.energyNow = { energy, range };
    this.sceneGaze = gaze;
    // Preserve the director's original preference-command semantics, including its seeded draws.
    // Only duplicate scene snapshots are inert.
    if (changed || preferenceCommand) this.applyEnergy();
    this.applySceneGaze(gaze);
    if (changed || gazeChanged) this.wake(performance.now());
  }
  get energy(): { energy: CompanionEnergy; range: CompanionRange } { return { ...this.energyNow }; }
  /** The streamer's own energy and range (SceneBehaviour's preference, under any scene's override). */
  private prefs: { energy: CompanionEnergy; range: CompanionRange } = { energy: 'calm', range: 'everywhere' };
  /** The energy the Settings command last carried (null: none yet). */
  private toldEnergy: CompanionEnergy | null = null;
  /** The energy "any" (anyEnergy.ts): on, the body picks its own level, and the lane's state line says `any`. */
  private readonly anyEnergy: EnergyPicker;
  /** The lane's energy choice: `any` while the body picks, else the energy in force. */
  private energyChoice(): string { return this.anyEnergy.on ? ANY_ENERGY : this.energyNow.energy; }

  /** The same preference snapshot drives Studio and OBS, including a companion attached later. */
  setBehaviourPreferences(prefs: { events?: EventPreferences; idle?: IdlePreferences }): void {
    this.behaviourPrefs = prefs;
    this.reactions?.setPreferences(prefs.events ?? {});
    this.director?.setIdlePreferences(prefs.idle ?? {});
  }
  onReaction(cb: (notice: ReactionNotice) => void): () => void { return this.reactionHub.on(cb); }

  /**
   * What the engine is doing now, for the studio's readout: the energy, the clip
   * playing, the Idle phase, the reaction queue's snapshot and the last maneuver asked. Null without a companion. Built
   * only while the preview listens (the renderer asks); the OBS source never calls it.
   */
  engineState(): EngineState | null {
    const a = this.actor;
    // A v2 body reports what it knows: the energy and its clip. It has no idle director (no phase) and no reaction queue
    // on the stage until S5 (an empty snapshot), never an invented value.
    if (!a && this.engineV2) return { energy: this.energyNow.energy, clip: this.engineV2.state.clip, idlePhase: null, reactions: { playing: null, pending: [], cooldownLeft: {}, dropped: 0, expired: 0 }, lastManeuver: this.lastManeuver, ...(this.framePresence.state ? { stage: { ...this.framePresence.state, distance: this.v2Cmd?.distance() ?? null } } : {}) };
    if (!a) return null;
    return { energy: this.energyNow.energy, clip: a.state.clip, idlePhase: this.director?.idlePhase() ?? null, reactions: this.reactions?.snapshot() ?? { playing: null, pending: [], cooldownLeft: {}, dropped: 0, expired: 0 }, lastManeuver: this.lastManeuver };
  }
  /** The last maneuver asked and its answer (`engineState().lastManeuver`); null until one is asked on this companion. */
  private lastManeuver: EngineState['lastManeuver'] = null;

  /**
   * A maneuver on command (the studio's Roll and Flip, on every renderer). The companion answers
   * (`actor.requestManeuver`) against this stage's own frame; the answer is kept for `engineState().lastManeuver`. No companion: no room, and nothing is kept.
   */
  maneuver(clip: string): ManeuverResult {
    const a = this.actor;
    if (!a) return { ok: false, reason: 'no-room' };
    this.pushManeuverFrame();
    const r = a.requestManeuver(clip);
    this.lastManeuver = r.ok ? { clip, ok: true } : { clip, ok: false, reason: r.reason };
    this.opts.log?.(r.ok ? 'info' : 'warn', `stage: maneuver '${clip}' ${r.ok ? 'admitted' : `refused (${r.reason})`}`);
    if (r.ok) this.wake(performance.now());
    return r;
  }
  /** The frame the actor proves a maneuver in is this stage's, pushed when the view lays out anew (a resize mid-maneuver re-proves it). */
  private pushManeuverFrame(): void {
    const f = this.view?.frame ?? null;
    if (!f || !this.actor || f === this.maneuverFrameSent) return;
    this.actor.setManeuverFrame(f);
    this.maneuverFrameSent = f;
  }
  private maneuverFrameSent: StageFrame | null = null;
  interrupt(kind: string): InterruptResult {
    if (!this.reactions || !this.actor) return { outcome: 'ignored', reason: 'no companion is attached' };
    // The companion's own reaction never ends a move or a hold: in the air or on its way the machine would land or stop
    // to play it, so a lane move under way or holding in the air passes it by. On the ground in a hold it plays in place.
    if (!eventKey(kind) && this.moves?.engaged && (this.moveUnderWay() || this.actor.hoverHolding || this.actor.state.flying)) {
      const r: InterruptResult = { outcome: 'ignored', reason: 'a move is under way or holds in the air' };
      this.opts.log?.('debug', `stage: own reaction '${kind}' passed by (${r.reason})`);
      return r;
    }
    const result = this.reactions.request(kind);
    if (['playing', 'startled', 'queued'].includes(result.outcome)) {
      // Only a streamer event (EVENT_KEYS, the ReactionHub's admission) is an alert: it ends a hold, except a place the
      // streamer told it to (an alert is not his command: the hold stays, the reaction plays inside it, and the lane goes
      // back to the place after it). The companion's own reaction (the turn's `think`) plays inside any hold.
      if (eventKey(kind)) {
        if (!this.moves?.holdsPlace) this.releaseSpot();
        if (!this.reactions.busy && this.reactions.waiting === 0) this.unqueuedAlert = true;
      }
      // Give the pattern back after a preview pick/tour, without replacing the admitted interrupt.
      if (this.studio.holding) this.studio.pick(this.actor, this.actor.data.baseLoop);
      this.director?.reaction(this.reactions.busy);
      this.wake(performance.now());
    }
    return result;
  }

  /**
   * The brain's move request, `{ cmd: 'move', action | place: <name> }`,
   * through the move lane. Without a companion it is refused (and logged) here.
   */
  move(raw: unknown): MoveAnswer {
    // Not a move: the part of the picture the OBS scene shows, on the same door (contracts/body.ts `ShownPart`).
    const shown = raw && typeof raw === 'object' && 'shown' in raw ? readShownPart((raw as { shown: unknown }).shown) : undefined;
    if (shown !== undefined) {
      this.setShown(shown);
      return { field: null, name: 'shown', outcome: 'accepted', reason: 'the walls follow the scene', state: this.moves?.stateLine()?.line ?? 'nowhere, waiting' };
    }
    if (this.moves) return this.moves.request(raw);
    const a: MoveAnswer = { field: null, name: '', outcome: 'refused', reason: 'no companion on this stage yet', state: 'nowhere, waiting' };
    this.opts.log?.('warn', `move: request refused (${a.reason})`, { kind: MOVE_ANSWER_KIND, ...a });
    return a;
  }
  /** Every name the engine can play on this stage, generated now (empty without a companion). */
  moveRegistry(): MoveRegistry { return this.moves?.registry() ?? { v: 1, actions: [], places: [], words: [], body: { walk: false, fly: false, hover: false, land: false }, scene: [] }; }
  /** The one-line state (null without a companion). */
  moveState(): MoveStateLine | null { return this.moves?.stateLine() ?? null; }

  /** What the move lane reads and calls on this stage. */
  private moveHost(): ConstructorParameters<typeof MoveLane>[0] {
    return {
      options: () => this.moveOptions(),
      energyWords: () => this.actor?.energyWords() ?? null, // the v1 body's own words for the four energies (E2)
      alertBusy: () => this.alerting(),
      moving: () => this.moveUnderWay(),
      release: () => {
        const h = this.moveHold;
        this.moveHold = null;
        if (!h) return;
        this.actor?.releaseHover(); // a hover hold lets go in the air: the life decides from there
        if (this.spotHold === h) this.releaseSpot();
        // An alert released the hold mid-route (StageHost.interrupt), and the route then gave back the off it began with:
        // the life as it was before the move, unless the studio holds it now.
        else if (!this.spotHold && !this.studio.holding && this.actor && this.actor.lifeOn !== h.lifeWas) this.actor.setLife(h.lifeWas);
      },
      abandon: () => { const a = this.actor; if (a?.pendingDirective && !a.maneuverState) a.direct(null); this.view?.cancelRoute(); },
      body: () => this.body() ?? { walk: false, fly: false, hover: false, land: false },
      scene: () => sceneList(this.view?.world ?? null),
      energy: () => this.energyNow.energy,
      energyChoice: () => this.energyChoice(), setEnergy: (name) => this.energyMove(name),
      routing: () => !!this.view?.navigating,
      where: () => this.whereNow(),
      log: (level, msg, ctx) => this.opts.log?.(level, msg, ctx),
    };
  }

  /** A started move is still under way (a hover hold is the hold, not a move: the lane counts its time from there). */
  private moveUnderWay(): boolean {
    const a = this.actor;
    return !!a && (!!this.view?.navigating || a.pendingDirective || (!a.idle && !a.hoverHolding) || !!a.maneuverState);
  }

  /**
   * A streamer event is playing or waiting: the reaction queue's (an event set) or one the interrupt map played for a
   * body without one. The companion's own reaction is never an alert: a move or a hold carries on through it.
   */
  private alerting(): boolean {
    const r = this.reactions, a = this.actor;
    if (!r || !a) return false;
    if (this.unqueuedAlert && a.state.mode !== 'interrupt' && !a.state.queued) this.unqueuedAlert = false;
    return r.busy || r.waiting > 0 || this.unqueuedAlert;
  }

  /** What the body can do (the actor's abilities, fixed at its bind); a fresh copy, null without a companion. */
  private body(): BodyAbilities | null {
    const a = this.actor;
    return a ? { ...a.abilities } : null;
  }

  /**
   * The names, generated from the body's declaration and this stage. The planner reads
   * only the declaration (never which animal it is); the stage says whether there is room, the range whether flight is
   * wanted now. A name the body or the stage cannot do now is kept with its refusal (`refuse`, by name, never exported).
   * Actions: walk, the cruise, a landing, the depth flight (a walk without flight), each authored maneuver. Places: the
   * floor and its thirds (they land), the world's spots (they land), the air over the thirds (it hovers there).
   */
  private moveOptions(): MoveOption[] {
    const a = this.actor, view = this.view, f = view?.frame, body = this.body();
    if (!a || !view || !f || !body) return [];
    const out: MoveOption[] = [];
    const add = (o: MoveOption) => { if (!out.some((q) => q.field === o.field && q.name === o.name)) out.push(o); };
    const opt = (field: MoveOption['field'], name: string, text: string, start: () => MoveStart, refuse: string | null = null, holds?: 'lands' | 'hovers') =>
      add({ field, name, text, start, ...(refuse ? { refuse } : {}), ...(holds ? { holds } : {}) });
    const noFly = !body.fly ? 'this body does not fly' : !f.flight ? 'this stage has no room to fly' : this.energyNow.range === 'ground' ? 'the scene keeps it on the ground' : !a.metrics()?.air ? 'it cannot fly here' : null;
    const noWalk = !body.walk ? 'this body does not walk' : !f.walk ? 'this stage has no floor to walk on' : null;
    const flies = noFly === null, walks = noWalk === null;
    opt('action', 'walk', 'a short walk on the floor', () => this.groundOnly('walk') ?? this.directMove({ kind: 'walk' }, 'walks'), noWalk);
    opt('action', 'fly_around', 'takes off, flies across the stage and lands', () => this.groundOnly('fly_around') ?? this.directMove({ kind: 'cruise' }, 'flies across the stage'), noFly);
    opt('action', 'land', 'comes down to the floor', () => this.landMove());
    const depth = flies || walks ? null : noFly;
    opt('action', 'closer', `${flies ? 'flies' : 'walks'} toward the screen`, () => this.depthMove('closer', flies), depth);
    opt('action', 'further', `${flies ? 'flies' : 'walks'} away from the screen`, () => this.depthMove('further', flies), depth);
    const held = a.actions;
    for (const clip of MANEUVER_CLIPS) {
      const has = held.includes(clip), why = !body.fly ? 'this body does not fly' : !has ? 'it has no such maneuver' : noFly;
      opt('action', clip, `the ${clip.replace(/^fly_/, '')} maneuver, in the air`, () => this.maneuverMove(clip), why);
    }
    const xr = f.walk?.x, y = f.flight?.bounds.y, top = y ? y[0] + MOVE_TOP_SHARE * (y[1] - y[0]) : 0;
    if (xr && (flies || walks)) {
      opt('place', 'floor', 'the floor, where it stands', () => this.floorMove('floor', null, flies, walks, top), null, 'lands');
      THIRDS.forEach((name, i) => opt('place', name, `the ${name} of the floor`, () => this.floorMove(name, thirdCentre(i, xr), flies, walks, top), null, 'lands'));
    }
    for (const s of worldSpots(view.world)) opt('place', s.id, `a ${s.kind ? `${s.kind.replace(/_/g, ' ')} ` : ''}spot in the scene, where it settles`, () => this.placeMove(s.id, () => this.goToSpotNow(s.id)), null, 'lands');
    if (xr) AIR_THIRDS.forEach((name, i) => opt('place', name, `the air high over the ${THIRDS[i]} of the stage, where it hovers`, () => this.placeMove(name, () => this.flyToNow(thirdCentre(i, xr), top, undefined, true), `flies to the ${name.replace('_', ' ')} and hovers there`), !body.hover ? 'this body does not fly' : noFly, 'hovers'));
    return out;
  }

  /**
   * A place on the floor (its thirds, or right below with `x` null): in the air it flies straight on and lands there
   * (never landing first); from a top the navigator brings it down (a drop or a flight); on the floor it walks, or flies
   * when it cannot walk.
   */
  private floorMove(name: string, x: number | null, flies: boolean, walks: boolean, top: number): MoveStart {
    const a = this.actor!, view = this.view!, here = a.swept()!.x, to = x ?? here;
    if (a.state.flying && view.standingOn === 'ground') return this.placeMove(name, () => this.flyToNow(to, top), `goes to the ${name}`);
    // From a top: the top launch (a clear landing, the same search as from the floor); a body that cannot fly walks or drops.
    if (view.standingOn !== 'ground') return this.placeMove(name, () => flies ? this.flyToNow(to, top) : this.heldRoute({ surface: 'ground', x: to }), `comes down to the ${name}`);
    if (x === null) return { ok: false, reason: 'already there' };
    return this.placeMove(name, () => walks ? this.heldRoute({ surface: 'ground', x }) : flies ? this.flyToNow(x, top) : { ok: false, reason: 'it cannot get there' }, `goes to the ${name}`);
  }

  /**
   * The lane's energy request, through the ONE setter (the Settings control's `setEnergy`), the range kept.
   * A scene that holds its own energy (BRB) keeps it in force; the answer says so.
   */
  private energyMove(name: string): MoveStart {
    // "any": the body picks from the level in force; it starts no move, and nothing jumps at the word.
    if (name === ANY_ENERGY) {
      if (this.anyEnergy.on) return { ok: false, reason: 'already doing it' };
      this.anyEnergy.start(this.prefs.energy);
      return { ok: true, reason: `set to any: it picks its own energy (${this.energyNow.energy} now)` };
    }
    const energy = name as CompanionEnergy;
    if (!this.anyEnergy.on && this.prefs.energy === energy) return { ok: false, reason: 'already doing it' };
    this.anyEnergy.stop();
    this.applyPrefs(energy, this.prefs.range);
    const now = this.energyNow.energy;
    return { ok: true, reason: now === energy ? `set to ${energy}` : `set to ${energy}; the scene holds it at ${now} for now` };
  }

  /** Why the lane's move cannot start this moment (null: it can). */
  private moveBusy(): string | null {
    if (this.play) return 'it is playing with the ball';
    if (this.view?.navigating) return 'it is on its way somewhere';
    if (this.studio.holding) return 'the studio holds it';
    if (this.actor?.maneuverState) return 'a maneuver is under way';
    return null;
  }
  private began(r: PickAnswer, says?: string): MoveStart {
    if (!r.ok) return { ok: false, reason: r.reason };
    this.moveHold = this.spotHold;
    return { ok: true, reason: says ?? r.reason.replace(/; held there until the next pick$/, '') };
  }
  private directMove(d: Directive, says: string): MoveStart {
    const why = this.moveBusy();
    if (why) return { ok: false, reason: why };
    this.withHold(() => { this.actor!.direct(d); return { ok: true }; });
    this.moveHold = this.spotHold;
    this.noteInput();
    this.wake(performance.now());
    return { ok: true, reason: says };
  }
  private groundOnly(name: string): MoveStart | null {
    const on = this.view?.standingOn;
    return on && on !== 'ground' ? { ok: false, reason: `it is on '${on}': ${name} starts from the ground (ask land first)` } : null;
  }
  /** A navigator route held as a spot request is (goToSpot's hold), for a target that is not a spot. */
  private heldRoute(target: NavTarget): PickAnswer {
    const why = this.moveBusy();
    if (why) return { ok: false, reason: why };
    const route = this.withHold(() => this.view!.goToward(target));
    if (!route.ok) return { ok: false, reason: route.reason };
    this.noteInput();
    this.wake(performance.now());
    return { ok: true, reason: route.moves.map((m) => m.kind).join(', ') || 'already there' };
  }
  private placeMove(name: string, go: () => PickAnswer, says?: string): MoveStart {
    if (this.whereNow().zone === name || this.view?.standingOn === name) return { ok: false, reason: 'already there' };
    return this.began(go(), says);
  }
  private landMove(): MoveStart {
    const a = this.actor!, on = this.view!.standingOn;
    if (on !== 'ground') {
      // From a top it flies down to the nearest clear landing when it can (the top launch), else the navigator's way down.
      const f = this.view!.frame, y = f?.flight?.bounds.y, flies = !!y && !!a.metrics()?.air && !!this.body()?.fly && this.energyNow.range !== 'ground';
      return this.began(flies ? this.flyToNow(a.swept()!.x, y[0] + MOVE_TOP_SHARE * (y[1] - y[0])) : this.goToSpotNow('ground'), `comes down from ${on} to the floor`);
    }
    if (!a.state.flying) return { ok: false, reason: 'already on the ground' };
    const why = this.moveBusy();
    if (why) return { ok: false, reason: why };
    this.withHold(() => ({ ok: true })); // the life off: this flight ends and no other starts
    a.releaseHover(true); // a hover hold comes down where it holds
    this.moveHold = this.spotHold;
    return { ok: true, reason: 'comes down as this flight ends' };
  }
  /** The depth: to the near (closer) or far edge of where a directed flight may go, or a walk there without flight. */
  private depthMove(dir: 'closer' | 'further', fly: boolean): MoveStart {
    const a = this.actor!, f = this.view!.frame!, b = a.swept();
    if (!b) return { ok: false, reason: 'the companion is not placed' };
    const base = fly ? f.flight?.landBounds.z ?? f.walk?.z : f.walk?.z;
    const zr = base ? (fly ? flightDepthIntersection(base, a.flightDepth) : [base[0], base[1]] as [number, number]) : null;
    if (!zr) return { ok: false, reason: 'this stage has no depth to move in' };
    const z = dir === 'closer' ? zr[1] : zr[0];
    if (Math.abs(b.z - z) < MOVE_DEPTH_EPS) return { ok: false, reason: `already as ${dir === 'closer' ? 'near' : 'far'} as it goes` };
    if (fly) return this.began(this.flyToNow(b.x, 0, z), `flies ${dir === 'closer' ? 'toward' : 'away from'} the screen`);
    if (this.view!.standingOn !== 'ground') return this.groundOnly(dir)!;
    return this.directMove({ kind: 'walkTo', x: b.x, z }, `walks ${dir === 'closer' ? 'toward' : 'away from'} the screen`);
  }
  private maneuverMove(clip: string): MoveStart {
    const why = this.moveBusy();
    if (why) return { ok: false, reason: why };
    // The lane's hold is taken before the reservation (it then saves the life as off and gives it back off on landing).
    const r = this.withHold(() => this.maneuver(clip));
    if (!r.ok) return { ok: false, reason: MANEUVER_REASONS[r.reason] ?? r.reason };
    this.moveHold = this.spotHold;
    return { ok: true, reason: `the ${clip.replace(/^fly_/, '')}` };
  }

  /** The state line's inputs, read off this stage. */
  private whereNow(): { zone: string; activity: string } {
    const a = this.actor, view = this.view, f = view?.frame, b = a?.swept();
    if (!a || !view || !f || !b) return { zone: 'nowhere', activity: 'waiting' };
    const on = view.standingOn, surface = view.surfaces.find((s) => s.id === on);
    const zone = zoneOf({ onstage: view.state !== 'offstage', at: b, travelling: view.navigating, metresPerUnit: a.data.metresPerUnit ?? 1, standingOn: on, surfaceY: surface?.y ?? 0, spots: worldSpots(view.world), walkX: f.walk?.x ?? null, hovering: a.hoverHolding });
    const playing = this.reactions?.snapshot().playing ?? null;
    return { zone, activity: activityOf({ mode: a.state.mode, posture: a.state.posture, reacting: playing?.kind ?? null, maneuver: a.maneuverState?.clip ?? null, travelling: view.navigating }) };
  }

  private applyEnergy(): void {
    this.engineV2?.setEnergy(this.energyNow.energy, this.energyNow.range);
    const a = this.actor;
    if (!a) return;
    a.setRange(this.energyNow.range);
    this.director?.setEnergy(this.energyNow.energy);
    a.setMotionEnergy(this.energyNow.energy);
    const energy = this.energyNow.energy;
    const smallLife = energyEntry(resolveDirector(a.data.behaviour.director), energy)?.smallLifeEnergy ?? (energy === 'idle' ? 'calm' : energy);
    this.idleGaze.setEnergy(smallLife);
    a.breathLayer?.setTempo(BREATH_TEMPO[smallLife]);
    this.logAirFallback();
  }

  /** The breath's size gain for the companion's height on this stage (life/breath.ts: it reads at a stream's size). */
  private applyBreathGain(): void {
    const a = this.actor, f = this.view?.frame, m = a?.metrics();
    if (a?.breathLayer && f && m) a.breathLayer.setGain(breathGain(m.standingHeight * f.pxPerUnit));
  }

  /** Air only on a stage with no room to fly: say so once per reason. */
  private logAirFallback(): void {
    const a = this.actor;
    const why = a && this.energyNow.range === 'air' && a.rangeInEffect !== 'air' ? a.flightUnavailable ?? 'it cannot fly' : null;
    if (why && why !== this.airLogged) this.opts.log?.('warn', `air only: ${why}; it lives on the ground instead`);
    this.airLogged = why;
  }
  /** The preview's hour for the tint (0 to 24; null follows the clock): the glow mark and the companion's share follow it. */
  setPreviewHour(hour: number | null): void {
    this.hourOverride = hour === null || !Number.isFinite(hour) ? null : ((hour % 24) + 24) % 24;
    this.tint();
    this.wake(performance.now());
    // A line of telemetry: the Lighting hour acted on this stage.
    this.opts.log?.('info', `preview hour: ${this.hourOverride === null ? 'the clock' : this.hourOverride}`);
  }
  /** A choreographer's script (BehaviourScript): played by the director. Returns the reasons when refused. */
  playScript(raw: unknown): string[] {
    if (this.director) return this.director.script(raw, this.clock());
    if (this.actor) return ['this companion has no director'];
    // No companion yet (the daemon greets a renderer before its companion loads): hold the latest, never drop it.
    this.heldScript = raw;
    this.opts.log?.('info', `behaviour script '${scriptId(raw)}' held until the companion arrives`);
    return [];
  }

  /** The user's frame cap: every mode is clamped to it, now and for a companion placed later. False when it
   *  is not a positive number (Infinity lifts it). */
  setFrameCap(fps: number): boolean {
    if (!isFrameCap(fps)) return false;
    this.frameCap = fps;
    this.governor?.setFrameCap(fps);
    return true;
  }

  /** Does the governor decide the frame rate (a companion is placed)? */
  get governs(): boolean { return this.governor !== null; }
  /** Is the governor currently at full (capped) rate? */
  fullRate(now: number): boolean { return !this.governor || this.governor.fullRate(now); }
  /** How fast the companion moved on screen at the last update, stage pixels per second. */
  get motionPxPerSecond(): number { return this.view?.motionPxPerSecond ?? this.cover?.motionPxPerSecond ?? 0; }
  /**
   * The idle rate, frames per second: a v2 companion that stays where it is, is drawn no faster
   * while it holds a posture (v2Still.ts, rule 2: it shows, so a stream leaves it unset). Null: only as often as its
   * motion needs. Kept for a companion placed later. False, changing nothing, when it is not a positive, finite number.
   */
  setIdleFps(fps: number | null): boolean {
    if (fps !== null && !(typeof fps === 'number' && Number.isFinite(fps) && fps > 0)) return false;
    this.idleFps = fps;
    return true;
  }
  /** A v2 companion's pace now: the governor's mode it is in and the rate a rest is drawn at (null without one, or before its first update). */
  get v2Pace(): V2PaceNow | null { return this.engineV2 ? this.paceNow : null; }
  /**
   * Does this check need drawing? Always ungoverned, awake, in a full-rate behaviour,
   * while a world fades and after a new tint; otherwise only when something on the companion has moved a whole step
   * (`stepPx`) on screen since the last drawn frame; under a frame cap, when anything moved at all (the even beat: the
   * governor's checks are on whole beats of the cap). A still companion draws nothing.
   */
  needsDraw(now: number): boolean {
    if (this.engineV2 && this.governor && this.cover) {
      // A v2 body (C8): hidden in place (or explicitly sent off-screen) is drawn once to clear and then not at all.
      const hidden = !!this.framePresence.hidden || (this.framePresence.away === 'out' && this.framePresence.state?.where === 'outside');
      if (this.redraw || this.fades.length || hidden !== this.hiddenDrawn) return true;
      if (hidden) return false;
      if (this.governor.fullRate(now)) return true;
      // On desktop mode while resting, draw only once real visible motion (>= stepPx) accumulates rather than
      // burning 12 fps on sub-pixel (0.05 px) breathing deltas.
      const threshold = this.presenter.kind === 'desktop' && this.paceNow?.mode === 'rest'
        ? this.governor.stepPx
        : this.governor.drawThresholdPx;
      return this.cover.displacedPx >= threshold;
    }
    if (!this.governor || !this.view) return true;
    if (this.redraw || this.fades.length || this.governor.fullRate(now)) return true;
    if (this.ballsNow.some((b) => !b.body.asleep)) return true; // a ball in motion; at rest it costs nothing
    if (this.blinkShown() !== this.blinkDrawn) return true; // a blink frame (face/blink.ts): its map changed since the last frame
    return this.view.displacedPx >= this.governor.drawThresholdPx;
  }
  /** The frame was drawn (displacement counts from here; an idle frame counts against the budget). */
  drawn(): void { this.view?.markDrawn(); this.cover?.markDrawn(); this.hiddenDrawn = !!this.framePresence.hidden || (this.framePresence.away === 'out' && this.framePresence.state?.where === 'outside'); this.redraw = false; this.blinkDrawn = this.blinkShown(); this.governor?.drawn(performance.now()); this.studio.drawn(); }
  /** The blink state last drawn, and the one shown now ('open' without a blink). */
  private blinkDrawn = 'open';
  private blinkShown(): string { return this.actor?.blinkLayer?.state ?? 'open'; }
  /** The cherries shed now (the governor's rest): 'gaze', 'breath'… in the order they go. */
  get shed(): string[] { return this.shedNow; }
  private shedNow: string[] = [];

  /** The governor's rest, each update: asleep sheds every cherry; idle draws over the budget shed them in order. */
  private rest(): void {
    const g = this.governor, a = this.actor;
    if (!g || !a) return;
    g.setAsleep(a.state.posture === 'sleep');
    this.shedNow = g.shed(performance.now());
    a.breathLayer?.setEnabled(!this.shedNow.includes('breath'));
  }
  /** Milliseconds until the next frame: 0 = the next display frame; Infinity = not until woken. */
  frameDelayMs(now: number): number {
    if (!this.governor) return 0;
    const g = this.governor.delayMs(now);
    // The blink: a check at its next frame (a governed rest still draws the blink, and only its frames). Never
    // while dormant, never faster than the user's frame cap.
    const s = this.actor?.blinkLayer?.secondsToChange ?? Infinity;
    if (this.dormant || !Number.isFinite(s)) return g;
    return Math.min(g, Math.max(s * 1000, Number.isFinite(this.frameCap) ? 1000 / this.frameCap : 0));
  }
  /** A command, input or a camera change: full rate for a while. */
  wake(now: number): void { this.governor?.wake(now); }
  /** A fullscreen app has the screen: draw nothing until it goes. */
  setDormant(d: boolean): void { this.dormant = d; this.governor?.setDormant(d); }
  /**
   * Is this point (stage pixels) on the companion? A v1 body and the OBS stage answer from the cached screen box; a v2 body
   * on the desktop answers from its own outline (v2Silhouette.ts), so clicks beside it reach the apps behind.
   */
  hitTest(x: number, y: number): boolean { return this.view?.hit(x, y) ?? (!!this.cover && !this.framePresence.hidden && (this.presenter.kind === 'desktop' ? this.cover.hitBody(x, y) : this.cover.hit(x, y))); }

  /** The user's size setting (0.5 to 2): the caller lays out again, which recomputes the bounds as on a resize. */
  /**
   * The stage's contact shadow on or off (a per-world switch in the studio's environment strip). On by
   * default; applied at once (the next frame draws it gone or back); kept across world loads and companions.
   */
  setStageShadow(on: boolean): void {
    if (this.shadowOn === on) return;
    this.shadowOn = on;
    if (!on) this.shadow.hide();
    this.redraw = true;
    this.wake(performance.now());
    this.opts.log?.('info', `stage shadow: ${on ? 'on' : 'off'}`);
  }

  /**
   * The streamer's face-cam rectangle (canvas pixels of their OBS canvas, null: the
   * world's default box): the adjustable box and its top rebuild live on this stage (stageView.ts). Kept for every world
   * this host loads, so a world with no adjustable box only remembers it.
   */
  setFacecamRect(rect: FacecamRect | null, canvasPx: CanvasPx): void {
    this.facecam = { rect: rect ? { ...rect } : null, canvasPx: { ...canvasPx } };
    this.view?.setFacecamRect(rect, canvasPx);
    this.redraw = true;
    this.wake(performance.now());
  }

  setSize(k: number): void { this.size = k; this.view?.setSizeMultiplier(k); }

  /** The camera for this canvas size (null until a companion is placed: the renderer frames as before). */
  layout(size: StageSizePx): StageCamera | null {
    if (this.engineV2) return this.layoutEngine(size);
    if (!this.view) return null;
    this.wake(performance.now()); // the camera changes: draw it at once
    this.regionWH = null; // a new stage size or companion size: the region is sized again
    this.lastRegion = null;
    const cam = this.view.layout(size);
    this.applyBreathGain();
    this.logAirFallback();
    return cam;
  }

  /**
   * A v2 companion's stage: the same pure frame
   * as a v1 stage's, from the manifest's metres (v2Frame.ts); its walk region is the tour's leash, and the camera is the
   * frame's, so the renderer frames a v2 stage as it frames a v1 one. The user's size setting scales it as it does a v1.
   */
  private layoutEngine(size: StageSizePx): StageCamera {
    const e = this.engineV2!;
    this.wake(performance.now());
    const { frame, camera, notes } = v2Layout(this.presenter, size, e.scale, this.opts.heightPx, this.size);
    for (const n of notes) this.opts.log?.('info', `stage (${this.presenter.kind}): ${n}`);
    this.engineFrameFull = frame;
    this.engineFrame = this.shownFrame(frame);
    this.regionWH = null; this.lastRegion = null; // a new stage size or companion size: the region canvas is sized again
    // Measure cover immediately so the very first drawn frame already uses the small region canvas instead of full 4K.
    this.cover?.measure(this.engineFrame, this.v2HeightPx(), 0);
    this.lastRoam = undefined; this.applyRegion(); // the walk region, or the stretch of it the marked solids leave
    this.opts.log?.('info', `stage (${this.presenter.kind}) ${size.widthPx}x${size.heightPx}: v2 companion '${e.id}' ${Math.round(frame.pxPerUnit * e.scale.height)} px; walk x ${frame.walk ? frame.walk.x.map((v) => v.toFixed(2)).join('..') : 'none'} m, z ${frame.walk ? frame.walk.z.map((v) => v.toFixed(2)).join('..') : 'none'} m`);
    return camera;
  }
  /** The v2 companion's frame, as last laid out (null before a layout, or with no v2 companion). */
  private engineFrame: StageFrame | null = null;
  /** The same frame before the OBS scene's part was taken: the picture's own walls. */
  private engineFrameFull: StageFrame | null = null;
  private shown: ShownPart = null;
  /** The frame with its walls moved in to the part of the picture the OBS scene shows (all of it: the frame itself). */
  private shownFrame(frame: StageFrame): StageFrame {
    return this.shown && frame.walk ? { ...frame, walk: shownWalk(frame.walk, frame.visible.width, this.shown) } : frame;
  }
  /**
   * The part of this picture the OBS scene shows, across (the daemon reads it from OBS, obs/overlayPart.ts); null is
   * all of it. The walls move in to it at once: the walk, the five places and both edges follow. A v2 companion's
   * stage only; a v1 stage keeps the picture's own walls.
   */
  setShown(part: ShownPart): void {
    if (JSON.stringify(part) === JSON.stringify(this.shown)) return;
    this.shown = part;
    this.opts.log?.('info', `stage (${this.presenter.kind}): the scene shows ${part ? `${Math.round(part[0] * 100)}% to ${Math.round(part[1] * 100)}% of the picture across` : 'the whole picture'}; the walls follow`);
    if (!this.engineV2 || !this.engineFrameFull) return;
    this.engineFrame = this.shownFrame(this.engineFrameFull);
    this.lastRoam = undefined; this.applyRegion();
    this.wake(performance.now());
  }
  get v2Frame(): StageFrame | null { return this.engineV2 ? this.engineFrame : null; }
  /** Where the v2 companion is on the frame, and whether it is away on purpose (null before its first layout). */
  private readonly framePresence = new V2Presence();
  get v2Presence(): V2Presence['state'] { return this.engineV2 ? this.framePresence.state : null; }
  /**
   * The companion goes off screen on purpose (the streamer: "hide", "out of screen"): a v2 body walks out past a side of the
   * canvas and stays out until `comeBack`; the leash never fights it (the seam's goTo holds the life). A v1 companion
   * is refused here (its own offstage script is the D3's).
   */
  leaveStage(edge?: 'left' | 'right'): LeaveAnswer {
    if (!this.engineV2) return { ok: false, reason: 'no-frame' };
    const r = this.framePresence.leave(this.engineFrame, this.engineV2, edge);
    this.wake(performance.now());
    this.opts.log?.('info', r.ok ? `stage: '${this.engineV2.id}' leaves the frame by the ${r.edge} edge, on purpose` : `stage: leave refused (${r.reason})`);
    return r;
  }
  /** Called back after `leaveStage`: it walks home and its life starts again (false: it was not away). */
  comeBack(): boolean {
    if (!this.engineV2) return false;
    // With marked solids it comes home to the stretch of floor its side opens on (never through one, never into one).
    const marks = this.markedFloor(), side = this.framePresence.exitEdge, segs = marks?.segments ?? [];
    const seg = side && segs.length ? (side === 'right' ? segs.at(-1)! : segs[0]!) : null;
    const home = seg ? { x: (seg.x[0] + seg.x[1]) / 2, z: (seg.z[0] + seg.z[1]) / 2 } : undefined;
    const ok = this.framePresence.comeBack(this.engineFrame, this.engineV2, home);
    if (ok) { this.wake(performance.now()); this.opts.log?.('info', `stage: '${this.engineV2.id}' comes back into the frame`); }
    return ok;
  }

  /**
   * The OBS sources the streamer marked, for the LIVE scene (slice B delivers the
   * hand-off, `StageMarkedSources`, rect in OBS canvas pixels). A v2 body's stage maps them on to its picture: an
   * obstacle is a solid it goes around, a perch a top it can be sent to. An empty `marked` (OBS unreachable, nothing
   * marked) or a canvas of no size clears them, and the hand-drawn face cam is the scene's camera again.
   */
  setMarkedSources(marked: StageMarkedSources | null): void {
    const key = marked ? JSON.stringify(marked) : '';
    if (key === this.marksKey) return;
    this.marksKey = key;
    this.marked = marked ? structuredClone(marked) : null;
    this.marksAt = null;
    const n = this.marked?.canvas?.w && this.marked.canvas.h ? this.marked.marked.length : 0;
    this.opts.log?.('info', `stage: ${n} marked OBS source${n === 1 ? '' : 's'}${n ? ` on '${String(this.marked!.scene).slice(0, 40).replace(/[^\x20-\x7e]/g, '?')}'` : ''}`);
    this.applyRegion();
    this.wake(performance.now());
  }
  private marked: StageMarkedSources | null = null;
  private marksKey = '';
  /** The marks on this frame, built once per marks, frame and depth (null: none, or no v2 body). */
  private marksAt: { frame: StageFrame; k: number; cam: string; floor: MarkedFloor | null } | null = null;

  /** The face cam's live box on the v2 picture (the streamer's rectangle, else the world's default box), pixels; null with none. */
  camRect(): PictureRect | null {
    const f = this.engineFrame;
    return f ? facecamPicture(this.facecam, this.view?.world ?? this.presenter.world ?? null, f.sizePx) : null;
  }

  /**
   * The marked floor a v2 body stands on (v2Marks.ts): the marked OBS sources and the picture's no-movement zones (the
   * face cam's live box, v2Picture.ts); null without either, a frame or a walk.
   */
  markedFloor(): MarkedFloor | null {
    const e = this.engineV2, f = this.engineFrame;
    if (!e || !f?.walk) return null;
    // Fast path for bare desktop/OBS stages with no marks, facecam, or world: avoids per-frame camRect + JSON.stringify.
    if (!this.marked && !this.facecam && !this.presenter.world && !this.view?.world) return null;
    const k = typeof e.setDepth === 'function' ? Math.round(e.setDepth(Number.NaN).target * 100) / 100 : 1;
    const camBox = this.camRect(), cam = camBox ? JSON.stringify(camBox) : '';
    if (this.marksAt?.frame === f && this.marksAt.k === k && this.marksAt.cam === cam) return this.marksAt.floor;
    const marked = readMarks(this.marked, f.sizePx, stageNames(e.clips)), zones = zoneThings(camBox, f.sizePx).filter((z) => !marked.some((m) => sameBox(m.rect, z.rect)));
    const things = [...marked, ...zones]; // a source marked on the face cam's box is the face cam (v2Picture.ts sameBox)
    const man = (e as { man?: CompanionManifest }).man, lift = Math.max(0, ...(man?.clips ?? []).map((c) => (c.lift ?? 0)));
    const floor = things.length ? new MarkedFloor(f, f.walk, things, marksBody(e.scale, k, lift, companionCanFly(man), e.leapReach ?? 0)) : null;
    this.marksAt = { frame: f, k, cam, floor };
    return floor;
  }

  /**
   * The region the v2 body keeps to now: on its way through the air none (the route owns where it is); on a marked top
   * that top; else its stretch of floor. Nowhere to keep to (no free stretch, a top no longer marked, holding in the air)
   * is the point it stands at, never free movement (fix round 1, finding 3).
   */
  private regionNow(): RoamBounds | null {
    const e = this.engineV2, walk = this.engineFrame?.walk ?? null;
    if (!e || !walk) return walk;
    if (e.flying) return null;
    const marks = this.markedFloor(), s = e.state, y = e.height ?? 0, here = { ...walk, x: [s.x, s.x] as [number, number], z: [s.z, s.z] as [number, number] };
    if (y > 1e-3) { const p = marks?.perchUnder(s.x, s.z, y); return (p ? marks!.perchRegion(p, s.z) : null) ?? here; }
    return marks ? marks.segmentAt(s.x) ?? here : walk;
  }
  /** The body's roam follows its region (only when it changed: a new region is a new leash). */
  private applyRegion(): void {
    if (!this.engineV2 || !this.engineFrame) return;
    const r = this.regionNow();
    if (this.lastRoam !== undefined && sameRoam(this.lastRoam, r)) return;
    this.lastRoam = r ? { x: [r.x[0], r.x[1]], z: [r.z[0], r.z[1]], ...(r.taper !== undefined ? { taper: r.taper } : {}) } : null;
    this.engineV2.setRoam(r);
  }
  private lastRoam: RoamBounds | null | undefined = undefined;
  get v2Region(): RoamBounds | null { return this.engineV2 ? this.regionNow() : null; }

  /** The world's balls (read-only: the stage's tests). */
  get balls(): ReadonlyArray<{ id: string; body: BallBody }> { return this.ballsNow; }
  /** A push under way. */
  get ballPlaying(): boolean { return this.play !== null; }

  /** The world's props with physics become balls (asleep where the manifest puts them): physics bodies, never a model. */
  private setupBalls(): void {
    this.ballsNow = [];
    this.play = null;
    for (const p of this.presenter.world?.props ?? []) {
      if (p.physics) this.ballsNow.push({ id: p.id, ref: p.ref, body: new BallBody(p.physics, { x: p.pos[0], y: p.pos[1], z: p.pos[2] }) });
    }
  }

  /** A ball at rest within reach of the companion (the director's ball play). */
  private ballNear(): boolean {
    const a = this.actor?.swept(), mpu = this.actor?.data.metresPerUnit ?? 1;
    if (!a || this.play) return false;
    const near = this.director ? resolveDirector(this.actor!.data.behaviour.director).ballPlay.nearM : 2;
    return this.ballsNow.some((b) => b.body.asleep && Math.hypot(b.body.pos.x - a.x * mpu, b.body.pos.z - a.z * mpu) <= near);
  }

  /** A push: the companion walks to the nearest ball at rest and noses it (ballPlay.ts). False when it cannot. */
  playBall(): boolean {
    const a = this.actor;
    if (!a || this.play || this.view?.navigating) return false;
    const here = a.swept(), mpu = a.data.metresPerUnit ?? 1;
    const ball = this.ballsNow.filter((b) => b.body.asleep).sort((p, q) => Math.abs(p.body.pos.x - (here?.x ?? 0) * mpu) - Math.abs(q.body.pos.x - (here?.x ?? 0) * mpu))[0];
    if (!ball) return false;
    const spec = resolveDirector(a.data.behaviour.director).ballPlay;
    const play = new BallPlay(a, ball.body, mpu, { impulseNs: spec.impulseNs, ...(spec.lookAfter ? { lookAfter: spec.lookAfter } : {}) });
    if (!play.start()) return false;
    this.play = play;
    this.ballPlays++;
    return true;
  }

  /** Each update: the push under way, and every ball's step; a moving ball draws at full rate. */
  private balls_(dt: number): void {
    if (this.play) { this.play.update(dt); if (this.play.done) this.play = null; }
    if (!this.ballsNow.length) return;
    const w = this.ballWorld();
    let moving = false;
    for (const b of this.ballsNow) {
      if (w && b.body.step(dt, w)) moving = true;
    }
    if (moving) this.wake(performance.now()); // smooth while it rolls
  }

  /** Where a ball can be: the world's surfaces (metres) and the frame's sides at the stage plane (it stays in play). */
  private ballWorld(): BallWorld | null {
    const f = this.view?.frame, mpu = this.actor?.data.metresPerUnit ?? 1;
    if (!f) return null;
    const surfaces = this.view!.surfaces, half = (f.visible.width / 2) * mpu;
    const depth = f.walk ? [f.walk.z[0] * mpu, f.walk.z[1] * mpu] as [number, number] : [-0.3, 0.3] as [number, number];
    return {
      supportAt: (x, z, below) => {
        let top = 0;
        for (const s of surfaces) if (s.kind !== 'ground' && s.y <= below + 1e-6 && s.y > top && x >= s.x[0] && x <= s.x[1] && z >= s.z[0] && z <= s.z[1]) top = s.y;
        return top;
      },
      walls: { x: [-half, half], z: [depth[0] - 0.1, depth[1] + 0.1] },
    };
  }

  /**
   * Can the canvas be only a region around the companion (region.ts)? A governed stage with no world geometry on it
   * (the desktop, a bare OBS stage), not while a world fades, and not in the air (a flight runs at full rate on the
   * full canvas: its shadow stays on the ground far below it; the region comes back when it lands).
   */
  get regionable(): boolean { return !!this.governor && !!this.view?.frame && !this.world && !this.fades.length && !this.actor?.state.flying && !this.ballsNow.length; }

  /**
   * The region this frame: a fixed size (pre-sized for the standing body on its shadow; grown only if a pose ever
   * needs more) centred on the companion and its shadow. Null when not regionable.
   */
  region(stage: StageSizePx): Region | null {
    if (this.engineV2) return this.regionV2(stage);
    if (!this.regionable) return null;
    const now = this.coverNow();
    if (!now) return null;
    const need = regionSize([now], stage);
    if (!this.regionWH) this.regionWH = regionSize(this.coverEstimates().concat([now]), stage);
    if (need.w > this.regionWH.w || need.h > this.regionWH.h) this.regionWH = { w: Math.max(need.w, this.regionWH.w), h: Math.max(need.h, this.regionWH.h) };
    return (this.lastRegion = regionStick(now, this.lastRegion, this.regionWH, stage));
  }

  /** Is the v2 body off the ground (an air route, a hold in the air, a jump's flight)? */
  private v2Airborne(): boolean {
    const e = this.engineV2;
    return !!e && (!!e.flying || !!e.hovering || !!e.underWay()?.airborne);
  }

  /** The height a v2 body is drawn at, stage pixels (its manifest's height at the scale its depth gives it). */
  private v2HeightPx(): number {
    const e = this.engineV2, f = this.engineFrame;
    return e && f ? e.scale.height * drawnScale(e) * f.pxPerUnit : 0;
  }

  /**
   * A v2 companion's region: the box round its joints and their flesh (v2Cover.ts), its contact
   * shadow and the bubble while it shows. Unlike a v1 actor's it stays in the air too, on a size of its own: a jump or
   * a flight never reallocates the whole stage's canvas, and never grows the size the body rests in. Each size only
   * grows until the next layout. Null with world geometry on the stage, while a world fades, before its first update,
   * or when the box would be most of the stage anyway.
   */
  private regionV2(stage: StageSizePx): Region | null {
    const f = this.engineFrame;
    if (!this.governor || !this.cover || !f || this.world || this.fades.length || this.ballsNow.length) return null;
    if (!this.cover.rect) this.cover.measure(f, this.v2HeightPx(), 0);
    const body = this.cover.rect;
    if (!body) return null;
    let now: Rect = body;
    const shade = this.shadowOn ? this.shadowNow()?.spot ?? null : null;
    if (shade) {
      const a = project(f, { x: shade.x - shade.width / 2, y: shade.y, z: shade.z }), b = project(f, { x: shade.x + shade.width / 2, y: shade.y, z: shade.z });
      const pad = Math.abs(a.x - b.x) * V2_SHADOW_PAD + 4; // the ellipse's own depth on screen, lying or facing
      now = unionRect(now, { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y) - pad, maxY: Math.max(a.y, b.y) + pad });
    }
    if (this.bubbleRect) now = unionRect(now, this.bubbleRect);
    const need = regionSize([now], stage);
    // One size through a move, ground and flight alike: a takeoff, a landing or the middle of a flight never swaps the
    // canvas size (that reallocated the WebGL swapchain and caused blank-frame flicker mid-flight); the air only grows
    // it. Back on the ground with no move under way, it returns once to the size the body rests in (`restWH`: the
    // pre-size, grown only by what a pose on the ground needs), so a jump never leaves the resting canvas bigger.
    let wh = this.regionWH;
    if (!wh) {
      const h = this.v2HeightPx();
      const roomX = this.v2CanFly ? h * 0.85 : h * 0.55;
      const roomY = this.v2CanFly ? h * 0.65 : h * 0.3;
      wh = this.restWH = regionSize([{ minX: now.minX - roomX / 2, maxX: now.maxX + roomX / 2, minY: now.minY - roomY, maxY: now.maxY }], stage);
    }
    const air = this.v2Airborne(), rest = this.restWH ?? wh;
    if (!air) this.restWH = growRegion(rest, need, stage);
    if (!air && !this.engineV2?.underWay() && this.restWH && (wh.w !== this.restWH.w || wh.h !== this.restWH.h)) wh = this.restWH;
    wh = growRegion(wh, need, stage);
    this.regionWH = wh;
    if (wh.w * wh.h > stage.widthPx * stage.heightPx * V2_REGION_MOST) return null;
    return (this.lastRegion = regionStick(now, this.lastRegion, wh, stage));
  }

  /** A v2 companion's pace, once per update after it stepped (C8): measured, judged (v2Still.ts), and handed to the governor. */
  private paceV2(dt: number): void {
    const e = this.engineV2, c = this.cover, f = this.engineFrame, g = this.governor;
    if (!e || !c || !f || !g) return;
    c.measure(f, this.v2HeightPx(), dt);
    const s = e.state, under = e.underWay();
    this.paceNow = this.pace.step(dt, {
      travelling: this.v2Gaits.has(s.clip) || Math.abs(s.speed) > V2_MOVING_M_PER_S || this.v2Airborne() || this.framePresence.away !== null,
      oneShot: !!under, reacting: s.reacting, speaking: this.voiceNow.speaking || this.v2Loud > 0, thinking: e.thinking, showing: !!e.showing,
      motionPxPerSecond: c.motionPxPerSecond,
    }, { stepPx: g.stepPx, restFps: g.restMaxFps, measuredMaxFps: g.measuredMaxFps, idleFps: this.idleFps });
    g.setRestFps(this.paceNow.restFps); // a v2 rest is drawn at the rate it was judged against (a lying fox's tail tip: 11 px/s)
    g.frame(performance.now(), { mode: this.paceNow.mode, motionPxPerSecond: c.motionPxPerSecond });
  }

  /** What must be covered now: the companion's swept box, its contact shadow and the thought bubble while it shows. */
  private coverNow(): Rect | null {
    const v = this.view, body = v?.screenRect(), f = v?.frame;
    if (!v || !body || !f) return null;
    const s = this.shadowOn ? v.shadowSpot() : null; // a shadow switched off needs no room
    const withBubble = (r: Rect) => (this.bubbleRect ? unionRect(r, this.bubbleRect) : r);
    if (!s) return withBubble(body);
    const a = project(f, { x: s.x - s.width / 2, y: s.y, z: s.z }), b = project(f, { x: s.x + s.width / 2, y: s.y, z: s.z });
    return withBubble(unionRect(body, { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y) - 4, maxY: Math.max(a.y, b.y) + 4 }));
  }

  /** The poses it may take on the ground here, as a screen box at its place (the swept standing body over its feet). */
  private coverEstimates(): Rect[] {
    const f = this.view?.frame, a = this.actor, m = a?.metrics(), b = a?.swept();
    if (!f || !m || !b) return [];
    const box = (r: number, y0: number, y1: number): Rect => {
      const pts = [-r, r].flatMap((dx) => [-r, r].flatMap((dz) => [y0, y1].map((y) => project(f, { x: b.x + dx, y, z: b.z + dz }))));
      return { minX: Math.min(...pts.map((p) => p.x)), maxX: Math.max(...pts.map((p) => p.x)), minY: Math.min(...pts.map((p) => p.y)), maxY: Math.max(...pts.map((p) => p.y)) };
    };
    return [box(m.groundRadius, m.feetY, m.feetY + m.standingHeight)];
  }

  update(dt: number): void {
    const picked = this.anyEnergy.update(dt);
    if (picked) { this.opts.log?.('info', `energy: any picks ${picked}`); this.applyPrefs(picked, this.prefs.range); }
    if (this.engineV2) { this.framePresence.tick(dt); this.feedEngine(dt); this.v2Cmd?.reconcile(); this.applyRegion(); } // the marks as they are now, before any motion
    // The engine takes at most MAX_ENGINE_STEP_S a step: a check that comes later than that (a resting body's, a late
    // timer) is played in as many steps as it is long, so a body drawn at an idle rate keeps its own time (C8).
    if (this.engineV2) for (let left = Math.min(Math.max(0, dt), V2_CATCH_UP_S), first = true; first || left > 1e-6; left -= MAX_ENGINE_STEP_S, first = false) this.engineV2.update(Math.min(left, MAX_ENGINE_STEP_S));
    if (this.engineV2) this.v2Cmd?.update(dt); // a told one-shot kept up for its window
    if (this.engineV2) {
      this.framePresence.update(this.engineFrame, this.engineV2);
      this.engineV2.object.visible = !this.framePresence.hidden && !(this.framePresence.away === 'out' && this.framePresence.state?.where === 'outside');
    }
    this.paceV2(dt);
    this.pushManeuverFrame();
    this.reactions?.update(dt);
    this.moves?.update(dt);
    this.director?.reaction(this.reactions?.busy ?? false);
    if (this.studio.holding) { if (this.actor) this.studio.update(this.actor, dt); } else if (!this.spotHold) this.director?.update(dt, this.clock());
    this.actor?.setStepAhead(this.director?.msUntilNextStep() ?? null); // no life leg overruns a script's next step
    // The life leaves a top it cannot travel on, when nothing holds it there (a pick, a spot, a script).
    if (!this.studio.holding && !this.spotHold && this.director?.phase !== 'script') this.view?.leaveTop(dt, this.opts.random ?? Math.random);
    this.phaseLine();
    if (this.studio.showing) this.wake(performance.now()); // the showcase is a stress test: full rate while it runs
    this.view?.update(dt);
    this.measureFlight();
    this.rest();
    this.gaze(dt);
    this.headFollow(dt);
    this.balls_(dt);
    if (this.governor && this.actor) {
      const now = performance.now();
      this.governor.frame(now, { mode: this.actor.state.mode, motionPxPerSecond: this.motionPxPerSecond });
      // Awake before it moves. While a pick or a spot request holds it, the director is held still and its
      // lead is stale: only the companion's own (a directive waiting for its seam) counts (slice C, the held-rest cost:
      // a director frozen at a 193 ms lead held every frame at the cap, 30.0 fps on a held lie).
      const held = this.studio.holding || !!this.spotHold, seam = this.actor.secondsToSeam;
      this.governor.ahead(now, held ? (typeof seam === 'number' && Number.isFinite(seam) ? seam * 1000 : null) : this.director?.msUntilNextBehaviour() ?? null);
    }
    const shade = this.shadowOn ? this.shadowNow() : null;
    if (shade) this.shadow.update(shade.spot, shade.anchor);
    else this.shadow.hide();
    if ((this.tintIn -= dt) <= 0) { this.tintIn = TINT_EVERY_S; this.tint(); }
    if (this.fades.length) this.fade(dt);
  }

  /**
   * While a directed flight is under way, where the body is each update;
   * once it has flown and stands idle again, one line with the range it reached, for the film's sidecar.
   */
  private measureFlight(): void {
    const r = this.flightRange, a = this.actor, f = this.view?.frame;
    if (!r || !a || !f) return;
    const b = a.swept(), m = a.metrics();
    if (!b || !m) return;
    // The anchor's height above the floor, as flyTo takes it: the body's base (stand height and altitude) plus, in the air,
    // the lift the hover rides at. Every update is offered: the range keeps the airborne ones of the directed flight.
    const height = b.yMin - (b.airborne && m.air ? m.air.yMin : m.feetY) + (b.airborne ? m.air?.lift ?? 0 : 0);
    const top = project(f, { x: b.x, y: b.yMax, z: b.z }).y, bottom = project(f, { x: b.x, y: b.yMin, z: b.z }).y;
    if (!a.pendingDirective) r.arm(); // the directive is taken: the directed flight starts (a flight under way lands first)
    r.add({ height, z: b.z, screenY: (top + bottom) / 2, bodyPx: Math.abs(bottom - top) }, b.airborne);
    if (!b.airborne && r.flown && a.idle) { this.opts.log?.('info', `stage: the directed flight reached ${r.line()}`); this.flightRange = null; }
  }

  /**
   * The director's phase telemetry: one line each time it changes (awake, resting, asleep, script). A measurement film reads
   * the `script` spans to keep its window clear of the daemon's day script (Lively r2 N3).
   */
  private phaseLine(): void {
    const phase = this.director?.phase ?? null;
    if (phase === this.phaseNow) return;
    this.phaseNow = phase;
    if (phase !== null) this.opts.log?.('debug', `director phase: ${phase}`);
  }
  private phaseNow: string | null = null;

  /** The cross-fade: each world's materials eased toward their own opacity (in) or none (out); a faded-out world goes. */
  private fade(dt: number): void {
    this.wake(performance.now()); // it moves on screen: full rate while it fades
    for (const f of this.fades) {
      f.k = Math.min(1, f.k + dt / WORLD_SWAP_FADE_S);
      const k = f.dir === 1 ? f.k : 1 - f.k, eased = k * k * (3 - 2 * k);
      eachMaterial(f.object, (m) => {
        const base = (m.userData.fadeBase ??= { opacity: m.opacity, transparent: m.transparent }) as { opacity: number; transparent: boolean };
        m.transparent = true;
        m.opacity = base.opacity * eased;
      });
    }
    for (const f of this.fades.filter((x) => x.k >= 1)) {
      if (f.dir === -1) this.root.remove(f.object);
      else eachMaterial(f.object, (m) => { const base = m.userData.fadeBase as { opacity: number; transparent: boolean } | undefined; if (base) { m.opacity = base.opacity; m.transparent = base.transparent; delete m.userData.fadeBase; } });
    }
    this.fades = this.fades.filter((x) => x.k < 1);
  }

  /**
   * A world on a `scene` command: a v2 stage world becomes this stage's presenter and geometry (none when its folder has
   * no world.glb, as the OBS world). True when the stage took it; false leaves an avatar world (v1) to the renderer.
   */
  /** The stage world's geometry load: none (no world, or one without geometry), loading, ready or failed (with why). */
  get worldLoad(): { state: 'none' | 'loading' | 'ready' | 'failed'; error?: string } { return this.worldLoadNow; }
  private worldLoadNow: { state: 'none' | 'loading' | 'ready' | 'failed'; error?: string } = { state: 'none' };

  takeManifest(url: string | undefined, scene: unknown): boolean {
    let presenter: StagePresenter | null;
    // A trimmed OBS floor (plane aside, the cloud, grass, snow and wood strips) loads as the OBS environment: its stage,
    // no floor drawn (no geometry, ground none). A saved or linked choice of one never fails.
    if (obsFloorTrimmed(scene)) {
      const s = scene as { ground: Record<string, unknown> };
      this.opts.log?.('info', `stage world: the '${String(s.ground.style).slice(0, 20)}' floor is no longer offered; it loads as the OBS environment (no floor)`);
      scene = { ...s, ground: { ...s.ground, style: 'none' } };
      url = undefined;
    }
    try { presenter = presenterForManifest(scene); } catch (e) { this.opts.log?.('warn', `stage world refused: ${(e as Error).message}`); return true; }
    if (!presenter) return false;
    this.present(presenter, url);
    return true;
  }

  /** The presenter this stage was built with (the page's own: a bare OBS stage, the desktop). */
  private readonly basePresenter: StagePresenter;

  /**
   * One dragon source (the studio's `world` op with null): back to the page's own stage, with no world on it. False
   * when it is already there (nothing to do).
   */
  resetWorld(): boolean {
    if (this.presenter === this.basePresenter) return false;
    this.present(this.basePresenter, undefined);
    return true;
  }

  /** A presenter and its geometry on stage (none without a geometry URL): the companion's view made again for it. */
  private present(presenter: StagePresenter, url: string | undefined): void {
    this.presenter = presenter;
    this.targets.profile = profileOf(presenter);
    if (this.actor) { this.view?.dispose(); this.view = new StageView(presenter, this.actor, { heightPx: this.opts.heightPx, log: this.opts.log }); this.view.setSizeMultiplier(this.size); if (this.facecam) this.view.setFacecamRect(this.facecam.rect, this.facecam.canvasPx); }
    // The world on stage stays until the new one arrives, then cross-fades out under it (a world with no geometry: now).
    if (!hasGeometry(url)) this.setWorld(null);
    this.setupBalls();
    this.placeWorld(); // the new view places the world on stage (it ran inside setupBalls while balls had models)
    this.director?.world(presenter.world?.ground.style);
    this.tint();
    this.worldLoadNow = { state: hasGeometry(url) ? 'loading' : 'none' };
    if (hasGeometry(url)) {
      const load = this.opts.loadWorld ?? ((u: string) => new GLTFLoader().loadAsync(u).then((g) => g.scene));
      load(url!).then((scene) => { if (this.presenter === presenter) { this.setWorld(scene); this.worldLoadNow = { state: 'ready' }; } })
        .catch((e) => {
          this.opts.log?.('warn', `stage world geometry failed: ${(e as Error).message}`);
          if (this.presenter === presenter) this.worldLoadNow = { state: 'failed', error: (e as Error).message };
        });
    }
    this.opts.log?.('info', `stage world: ${presenter.kind}${hasGeometry(url) ? '' : ' (no geometry)'}, ground ${presenter.world?.ground.style ?? 'none'}`);
  }

  /**
   * A v2 companion's small life inputs, once a frame before it steps: its voice (a live envelope as it is, the synthetic
   * flap with no audio graph, 0 at silence: VoiceFeed) and its gaze. It has no stage frame yet (S6), so of the gaze
   * targets only the user and the webcam reach it, as the viewer's camera point; the cursor and a named point wait for the frame.
   */
  private feedEngine(dt: number): void {
    const e = this.engineV2!, kind = this.targets.want();
    e.setLoudness(this.v2Loud = this.v2Voice.level(dt, this.voiceNow));
    e.setLookTarget(kind === 'user' || kind === 'camera' ? this.opts.viewer?.() ?? null : null);
    // Its Idle life: speaking or spoken to, its director waits and it looks at the viewer.
    e.setAttend?.(this.voiceNow.speaking ? 'speaking' : this.spokenNow ? 'listening' : null);
    e.setViewer?.(this.opts.viewer?.() ?? null);
  }
  /** The voice feed's source on the last frame ('voice', 'flap', 'silent'), for a test and the readout. */
  get engineVoiceSource(): VoiceFeed['source'] { return this.v2Voice.source; }

  /** The gaze target this frame, as a world point (the frame is around the anchor). */
  private gaze(dt: number): void {
    const a = this.actor, f = this.view?.frame, b = a?.swept();
    if (!a || !f || !b) return;
    const o = a.anchorPosition, head = a.gazeLayer?.headAt(this.gazePoint);
    const headAt = head ? { x: head.x - o.x, y: head.y - o.y, z: head.z - o.z } : null;
    if (this.shedNow.includes('gaze')) { this.idleLook(dt, headAt, true); this.looks('nothing (shed)'); a.setGaze(null); return; } // shed: it eases back to rest and follows nothing
    // The cursor's plane is at the head's depth (a cursor beside the head is beside it, not behind it).
    const r = this.targets.resolve(this.clock().getTime(), f, { x: b.x, z: headAt ? headAt.z : b.z });
    // Nothing else to look at (and no `lookAt` holding the gaze): it looks at things on its own (the idle gaze).
    const idle = this.idleLook(dt, headAt, r.kind !== 'none' || this.targets.forcing);
    if (idle) { this.looks(`${idle.id} (idle)`); a.setGaze(this.gazePoint.set(o.x + idle.at.x, o.y + idle.at.y, o.z + idle.at.z)); return; }
    this.looks(r.kind === 'none' ? 'nothing' : r.kind);
    if (r.kind === 'none') { a.setGaze(null); return; }
    a.setGaze(this.gazePoint.set(o.x + r.at.x, o.y + r.at.y, o.z + r.at.z), r.roll);
  }

  /**
   * The idle gaze this update (gaze/idleGaze.ts), around the anchor; null when it has no look. Only with a director (the
   * stage's life: a bare companion stays as still as its clip), awake, standing or resting where it is (not travelling,
   * not in the studio's hands) and when nothing else has the gaze (`busy`). Its eased moves hold the frames at full rate.
   */
  private idleLook(dt: number, head: { x: number; y: number; z: number } | null, busy: boolean): { id: string; at: { x: number; y: number; z: number } } | null {
    const a = this.actor, m = a?.metrics(), b = a?.swept();
    const s = a?.state;
    const away = !this.director || !a || !m || !b || !head || !s || s.posture === 'sleep' || s.walking || s.flying || s.mode === 'walk' || this.studio.holding || !!this.view?.navigating;
    const h = a?.heading ?? 0, ahead = { x: Math.sin(h), z: Math.cos(h) }, reach = 2 * (m?.standingHeight ?? 1);
    const rest = head ? { x: head.x + ahead.x * reach, y: head.y, z: head.z + ahead.z * reach } : { x: 0, y: 0, z: 0 };
    const interests = busy || away ? [] : interestsAround({
      world: this.view?.world ?? this.presenter.world,
      balls: this.ballsNow.map((x) => ({ id: x.id, pos: x.body.pos })),
      metresPerUnit: a!.data.metresPerUnit ?? 1,
      body: { x: b!.x, z: b!.z, heading: h, head: head!, standingHeight: m!.standingHeight, feetY: m!.feetY },
    });
    // While its target eases, the head is about to turn (its start is slow, under the settled rate): full rate; the
    // head's own follow keeps it there until it settles (headFollow).
    const look = this.idleGaze.update(dt, interests, rest, busy || away);
    if (look.moving) this.governor?.hold(performance.now(), GAZE_FOLLOW_HOLD_MS);
    return look.at && look.id ? { id: look.id, at: look.at } : null;
  }

  /** The look-at telemetry: one line each time the gaze picks a different target (the film's timeline reads it). A new
   *  target is a gaze move: its start is held at full (capped) rate, and the head's turn keeps it there (headFollow). */
  private looks(kind: string): void {
    if (kind === this.gazeKind) return;
    this.gazeKind = kind;
    this.governor?.hold(performance.now(), GAZE_START_HOLD_MS);
    this.opts.log?.('debug', `gaze: looks at ${kind}`);
  }

  /** While the head turns faster than a settled one (its look, or its own follow settling after it), full (capped) rate. */
  private headFollow(dt: number): void {
    const joints = this.actor?.gazeLayer?.offsets?.joints;
    const deg = joints ? joints.reduce((s, j) => s + Math.abs(j.yaw) + Math.abs(j.pitch), 0) * (180 / Math.PI) : null;
    const was = this.headDeg;
    this.headDeg = deg;
    if (deg === null || was === null || dt <= 0) return;
    if (Math.abs(deg - was) / dt > GAZE_SETTLED_DEG_PER_S) this.governor?.hold(performance.now(), GAZE_FOLLOW_HOLD_MS);
  }
  private headDeg: number | null = null;

  private setWorld(object: THREE.Object3D | null): void {
    const old = this.world;
    // A world on stage fades out (a swap cross-fades); the first world simply appears.
    if (old) { this.fades = this.fades.filter((f) => f.object !== old); this.fades.push({ object: old, dir: -1, k: 0 }); }
    this.world = object;
    if (!object) return;
    object.traverse((o) => (o.frustumCulled = false));
    const lit = patchGlow(object, this.glow); // the glow mark: lamps kept lit, night faces up with the dark
    if (lit) this.opts.log?.('info', `stage world: ${lit} glowing meshes (lamps lit at every hour, night faces with the dark)`);
    this.redraw = true; // a new world: one frame shows it
    this.root.add(object);
    this.placeWorld();
    this.tint();
    if (old) { this.fades.push({ object, dir: 1, k: 0 }); this.fade(0); }
  }

  /** The world is in metres around its ground line: scale it into the companion's units and stand it under its feet. */
  private placeWorld(): void {
    const a = this.actor;
    const w = this.world;
    if (!w || !a) return;
    const upm = a.data.metresPerUnit ? 1 / a.data.metresPerUnit : 1;
    const anchor = a.anchorPosition, feet = a.metrics()?.feetY ?? 0;
    w.scale.setScalar(upm);
    w.position.set(anchor.x, anchor.y + feet, anchor.z);
  }

  /**
   * The time of day's tint: the world's unlit vertex-coloured materials take all of it, the companion a share
   * (COMPANION_TINT_SHARE), and the contact shadow's strength follows its luminance. Each colour's own kept aside.
   */
  private tint(): void {
    // Bare stage (desktop, no world): tint is constant [1, 1, 1]; skip traversing materials every 30 s once applied.
    if (!this.presenter.world && !this.world && this.lastTint && this.lastTint[0] === 1 && this.lastTint[1] === 1 && this.lastTint[2] === 1) return;
    const now = this.clock();
    const t = tintAt(this.presenter.world?.lighting.tintKeys, this.hourOverride ?? now.getHours() + now.getMinutes() / 60);
    if (this.world) multiply(this.world, t);
    // A frame only when the light visibly changed (a step of an 8-bit channel): a constant tint (a bare stage, the same
    // minute) draws nothing (a refresh every 30 s would draw a frame every time).
    const last = this.lastTint;
    if (!last || t.some((c, i) => Math.abs(c - last[i]!) >= 1 / 255)) { this.redraw = true; this.lastTint = t; }
    this.glow.uTint.value.setRGB(t[0], t[1], t[2]);
    this.glow.uNight.value = nightAmount(t, this.presenter.world?.lighting.tintKeys);
    const body = this.actor?.object;
    if (body) multiply(body, t.map((c) => 1 - COMPANION_TINT_SHARE + COMPANION_TINT_SHARE * c) as [number, number, number]);
    this.shadow.setLight(luminance(t));
  }
}

/** Multiply every material colour under an object by a tint, from the colour it had first (kept in its userData). */
function multiply(object: THREE.Object3D, [r, g, b]: [number, number, number]): void {
  object.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) {
      const c = (m as THREE.MeshBasicMaterial).color;
      if (!c) continue;
      const base = (m.userData.stageBase ??= c.toArray()) as [number, number, number];
      c.setRGB(base[0] * r, base[1] * g, base[2] * b);
    }
  });
}

/** An OBS stage is the streamer's (the webcam); every other stage is the desktop's (the user at the screen). */
const profileOf = (p: StagePresenter): Profile => (p.kind === 'obs' ? 'streamer' : 'desktop');

/** Every material under an object. */
function eachMaterial(o: THREE.Object3D, fn: (m: THREE.Material) => void): void {
  o.traverse((x) => { const m = (x as THREE.Mesh).material; for (const mm of Array.isArray(m) ? m : m ? [m] : []) fn(mm); });
}

function sameRoam(a: RoamBounds | null, b: RoamBounds | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x[0] === b.x[0] && a.x[1] === b.x[1] && a.z[0] === b.z[0] && a.z[1] === b.z[1] && a.taper === b.taper;
}
