/**
 * The stage view: the thin three.js side of the stage abstraction. A presenter says what it shows; the frame (pure)
 * turns that and the companion's measured body into a camera and bounds; the view gives the companion those bounds,
 * tells the renderer where the camera goes, and each frame tracks out of bounds (offstage.ts) and runs the return
 * script. The companion's size is set once (its card's `behaviour.stage.heightPx`), never by its bounds.
 * The surface model (surfaces.ts) is rebuilt on every layout and feed change; the companion stands on one surface,
 * kept to it, and on a flat stage it meets that surface's screen line by its paws (contact.ts), every frame.
 */
import * as THREE from 'three';
import { STAGE_PIN, resolveStageSize, type OffstageState, type ReturnScript, type StageConfig, type StageSizePx } from '../../contracts/stage.ts';
import type { CompanionActor } from '../../companion/actor.ts';
import { flightDepthIntersection, validFlightTarget } from '../../companion/flight/jetDepth.ts';
import { project, stageFrame, whereIs, type StageFrame } from '../space/frame.ts';
import { clearLanding, stageSolids } from '../../companion/solids.ts';
import { roamX } from '../../companion/behaviour.ts';
import { OffstageTracker, type Exit, type OffstageSpec } from '../space/offstage.ts';
import type { StagePresenter } from '../presenters/presenter.ts';
import type { Surface } from '../../contracts/surface.ts';
import { liftToLine } from '../space/contact.ts';
import { buildSurfaces, type StageSurfaces } from '../space/surfaces.ts';
import type { ShadowSpot } from '../space/shadow.ts';
import { Navigator, type NavTarget } from '../../navigator/navigator.ts';
import type { Route } from '../../navigator/routes.ts';
import { placeOnEdge, placeOnFootprint } from '../../navigator/placement.ts';
import type { SurfaceSide } from '../../contracts/surface.ts';
import { clampSize } from '../presenters/sizePref.ts';
import { adjustFacecam, type CanvasPx, type FacecamRect } from '../space/facecamRect.ts';
import { validateWorldForEngine, type WorldManifest } from '../../contracts/world.ts';

export interface StageCamera { target: THREE.Vector3; distance: number; fovDeg: number }

interface StageViewOptions {
  /** Overrides the card's `behaviour.stage.heightPx` (a user's size setting). */
  heightPx?: number;
  /** A flat stage (screen lines, paws on them). Default: the desktop, or a stage without ground geometry (style none). */
  flat?: boolean;
  random?: () => number;
  log?: (level: 'debug' | 'info' | 'warn', msg: string) => void;
}

/** Stopped this long half out of frame with no script, it is walked back in (seconds). */
const STRANDED_GRACE_S = 1;
const DEFAULT_OFFSTAGE: OffstageSpec = { offstageSeconds: [...STAGE_PIN.defaultOffstageSeconds], returns: { ground: ['walk-in'], air: ['fly-in'], resize: ['walk-in'] } };
const DEFAULT_DEPTH: [number, number] = [-0.25, 0.25];
/** How far past the edge a returning companion starts, beyond its own radius (units). */
const OFFSTAGE_MARGIN = 0.05;
/** The contact shadow is this much of the footprint wide (on the ground; aloft, shadowAloft scales it). */
const SHADOW_WIDTH = 0.8;
/**
 * A surface counts as under the body when its top is no higher than the body's base plus this much of its standing
 * height (a screen line's lift and the surface's own height differ a little on a flat stage).
 */
const SHADOW_SURFACE_SLACK = 0.1;
/**
 * Round 11 (review r10, constrained f10213-f10214): when the surface under the body changes (its centre crosses the face-cam
 * lid's edge), the shadow's height eases from the last receiver to the new one over this long, seconds, on a smoothstep,
 * never in one frame. 0.2 s: twelve frames at 60 fps, each under a sixth of the lid; its size and fade follow the height.
 */
const SHADOW_SWITCH_S = 0.2;
/**
 * The shadow of a flier (part 2, E3; H-F8): over `fadeHeights` standing heights of altitude it shrinks to
 * `minScale` of its width and fades to `minFade` of its strength, smoothly from the ground (a smoothstep: no pop at the
 * take-off, the old fixed 0.6 jump).
 */
export const SHADOW_ALOFT = Object.freeze({ fadeHeights: 3, minScale: 0.45, minFade: 0.25 });
/** The shadow's scale and fade at an altitude above its surface (model units), for a companion this tall. Pure. */
export function shadowAloft(altitude: number, standingHeight: number): { scale: number; fade: number } {
  const u = Math.min(1, Math.max(0, altitude / (SHADOW_ALOFT.fadeHeights * Math.max(1e-6, standingHeight))));
  if (u === 0) return { scale: 1, fade: 1 };
  if (u === 1) return { scale: SHADOW_ALOFT.minScale, fade: SHADOW_ALOFT.minFade };
  const k = u * u * (3 - 2 * u);
  return { scale: 1 - (1 - SHADOW_ALOFT.minScale) * k, fade: 1 - (1 - SHADOW_ALOFT.minFade) * k };
}
/** The look without a world's `contactShadow` (OBS without a stage world, the desktop). */
const DEFAULT_SHADOW = { opacity: 0.3, softness: 0.6 };

export class StageView {
  private readonly tracker: OffstageTracker;
  private current: StageFrame | null = null;
  /** The world's spawn is applied once, on the first layout (a resize keeps where it is). */
  private spawned = false;
  /** How long it has stood awake on a top it cannot travel on, and the dwell after which it goes down (leaveTop). */
  private topFor = 0;
  private topDwell: number | null = null;
  private config: StageConfig | null = null;
  private script: ReturnScript | null = null;
  /** The motion probes as of the last drawn frame, and how far they have moved since (stage pixels). */
  private drawnProbes: Array<{ x: number; y: number }> | null = null;
  private displaced = Infinity;
  /** How long it has stood still while `leaving` with no script (seconds). */
  private strandedFor = 0;
  private readonly log: NonNullable<StageViewOptions['log']>;
  private readonly heightPx: number;
  /** The user's size setting (0.5 to 2, 1 = natural): a live multiplier on `heightPx`. */
  private size = 1;
  private readonly flat: boolean;
  private built: StageSurfaces | null = null;
  /** The surface it stands on (an id in `surfaces`). */
  private on = 'ground';
  private readonly unsubscribe: () => void;
  /** The navigator (navigator/navigator.ts): routes between surfaces, driven by the director (or a test driver). */
  private readonly nav: Navigator;
  /** The swept body's box on screen, stage pixels (cached each update: the desktop window polls the hit test). */
  private rect: { minX: number; maxX: number; minY: number; maxY: number } | null = null;
  private lastProbes: Array<{ x: number; y: number }> = [];
  private motion = 0;
  /** The body's centre (its probe bones' centroid) at the last update, around the anchor; null without probes. */
  private centre: { x: number; y: number; z: number } | null = null;
  /** On the ground, how high the body's centre stands over the shadow's surface (aloft, the altitude counts from it). */
  private restLift: number | null = null;
  /** The streamer's face-cam rectangle (setFacecamRect); null: never told (the world as authored). */
  private facecam: { rect: FacecamRect | null; canvasPx: CanvasPx } | null = null;
  /** The world with its adjustable box and top rebuilt from that rectangle; null: the presenter's world as it is. */
  private adjusted: WorldManifest | null = null;
  private facecamNote = '';

  constructor(private readonly presenter: StagePresenter, private readonly actor: CompanionActor, opts: StageViewOptions = {}) {
    const stage = actor.data.behaviour.stage;
    this.heightPx = opts.heightPx ?? stage?.heightPx ?? STAGE_PIN.companionHeightPx.provisionalDefault;
    this.log = opts.log ?? (() => undefined);
    this.tracker = new OffstageTracker(stage ?? DEFAULT_OFFSTAGE, { left: 'closed', right: 'closed', top: 'closed' }, opts.random ?? Math.random);
    const w = presenter.world;
    this.flat = opts.flat ?? (presenter.kind === 'desktop' || !w || w.ground.style === 'none');
    this.unsubscribe = presenter.feed?.onChange?.(() => this.rebuildSurfaces()) ?? (() => undefined);
    const view = this;
    this.nav = new Navigator({
      actor,
      get frame() { return view.current; },
      get surfaces() { return view.surfaces; },
      get world() { return view.world; },
      get standingOn() { return view.on; },
      setStanding: (id) => { this.on = id; this.applySurface(); },
      setBounds: (walk, flight) => this.actor.setStageBounds({ walk, flight: flight ? this.current?.flight ?? null : null }),
      heightOn: (id, x, z) => this.heightOn(id, x, z),
      log: (level, msg) => this.log(level, msg),
    });
  }

  /** Go somewhere: a surface (at a point), or a named spot. The route plays from its next loop seam; refused with the reason. */
  goTo(target: NavTarget): Route { return this.nav.goTo(target); }
  /**
   * Round 9 slice A2 (review r8 live: the first fly click of every studio session was refused, D3 asleep on the face-cam
   * top): the studio's directed flight from a top. The machine has no flight on a top, so the stage clamps the target
   * (x into the ground's walk, z into the energy's flightDepth inside it) and the navigator flies there: it wakes as a
   * spot does, takes off from the top, cruises at the asked height (the anchor's above the floor, units; never under
   * the top, never over the stage's top) and lands on the floor at (x, z). Refused only where no route exists.
   */
  flyFromTop(x: number, height: number, z?: number, hover = false): { ok: true; x: number; z: number; height: number; route: Route } | { ok: false; reason: string } {
    if (!validFlightTarget(x, height, z)) return { ok: false, reason: 'flight target must be finite with height at least 0' };
    const f = this.current, b = this.actor.swept(), m = this.actor.metrics();
    if (!f || !b || !m) return { ok: false, reason: 'the companion is not placed' };
    if (!f.walk) return { ok: false, reason: 'the stage has no ground to land on' };
    if (!m.air) return { ok: false, reason: 'it cannot fly' };
    const clamp = (v: number, r: readonly [number, number]) => Math.min(r[1], Math.max(r[0], v));
    const wz = f.walk.z, dz = this.actor.flightDepth;
    const zr = flightDepthIntersection(wz, dz);
    if (!zr) return { ok: false, reason: `flight depth [${dz}] does not intersect landing depth [${wz}]` };
    let tx = clamp(x, f.walk.x), tz = clamp(z ?? b.z, zr);
    const lift = m.air.lift, walk = f.walk, mpu = this.actor.data?.metresPerUnit ?? 1;
    // The perch launch (slice 2 § 6): the nearest clear landing on the floor, the search a flight from the ground makes
    // (never one exact point under the box). A hover is held over it too: released there, it comes down clear.
    const field = this.actor.solidField ?? this.actor.solidFieldFor?.(stageSolids(this.world, f, mpu)) ?? null; // no solids: the asked point is clear, kept as asked
    if (field) {
      const ground = this.surfaces.find((s) => s.kind === 'ground'), at = field.withFloor((ground?.y ?? 0) / mpu);
      // Its descent starts no lower than the top it leaves: the landing column is asked from there (the route's down leg).
      const from = Math.max(this.actor.standHeight, height - lift) - (ground?.y ?? 0) / mpu;
      const near = clearLanding(at, tx, tz, (cx, cz) => { const [lo, hi] = roamX(walk, cz); return cx >= lo && cx <= hi && cz >= zr[0] && cz <= zr[1]; }, from);
      if (!near) return { ok: false, reason: `no clear landing near x ${tx.toFixed(2)} u` };
      tx = near.x; tz = near.z;
    }
    const route = this.nav.goTo({ surface: 'ground', x: tx, z: tz, cruise: Math.max(0, height - lift), ...(hover ? { hover: true } : {}) });
    if (!route.ok) return route;
    const fly = route.moves.find((mv) => mv.kind === 'fly');
    return { ok: true, x: tx, z: tz, height: fly && fly.kind === 'fly' ? fly.cruise + lift : height, route };
  }

  /** Go to the target, or as near to it as it can get (the flight degrade): refused only when it can reach nowhere. */
  goToward(target: NavTarget): Route { return this.nav.goToward(target); }
  /** The postures that need a place it could take on the surface it stands on (the director's ledge choice). */
  offers(): string[] { return this.nav.offers(this.on); }
  /**
   * Place it on the surface it stands on by a clip's declared contact (SURFACE.md § Clip contact): an edge-sit yawed so
   * its normal meets the edge's (the side named, else the first drop side), its edge line on the edge; a perch centred.
   * Placement only: getting there is the navigator's, playing the clip the director's.
   */
  placeByContact(clip: string, side?: SurfaceSide): { ok: true } | { ok: false; reason: string } {
    const c = this.actor.data.contacts?.[clip];
    if (!c) return { ok: false, reason: `'${clip}' declares no contact` };
    const s = this.surfaces.find((q) => q.id === this.on), mpu = this.actor.data.metresPerUnit ?? 1;
    if (!s) return { ok: false, reason: 'it stands on no surface' };
    let p;
    if (c.kind === 'edge') {
      const at = side ?? (['zNear', 'xMax', 'xMin', 'zFar'] as const).find((k) => s.edges[k] === 'drop');
      p = at ? placeOnEdge(c, s, at, mpu) : null;
      if (!p) return { ok: false, reason: `'${s.id}' has no drop edge there long enough for '${clip}'` };
    } else {
      p = placeOnFootprint(c, s, mpu);
      if (!p) return { ok: false, reason: `'${s.id}' is too small for '${clip}'` };
    }
    this.actor.relocate(p.x, p.z);
    this.actor.face(p.heading);
    return { ok: true };
  }

  /** A route (or a fall) is playing. */
  get navigating(): boolean { return this.nav.busy; }
  /** An alert took over a route it could not break off: the moves not yet taken are dropped (Navigator.cancel). */
  cancelRoute(): boolean { return this.nav.cancel(); }
  /** R-I: the actor's command borrows the navigator's ordinary takeoff and surface lifetime. */
  reserveManeuver(...args: Parameters<Navigator['reserveManeuver']>): ReturnType<Navigator['reserveManeuver']> { return this.nav.reserveManeuver(...args); }
  landForReaction(...args: Parameters<Navigator['landForReaction']>): ReturnType<Navigator['landForReaction']> { return this.nav.landForReaction(...args); }

  /** Its stand height on a surface at (x, z) (units): on a screen line, the lift that puts its lowest paw there. */
  heightOn(id: string, x: number, z: number): number {
    const s = this.surfaces.find((q) => q.id === id), f = this.current;
    if (!s || !f) return 0;
    const line = this.built?.lines.get(id);
    if (line === undefined) return s.y / (this.actor.data.metresPerUnit ?? 1);
    const b = this.actor.swept();
    const dx = x - (b?.x ?? 0), dz = z - (b?.z ?? 0);
    return liftToLine(f, this.actor.contactsNow().map((p) => ({ x: p.x + dx, y: p.y, z: p.z + dz })), line);
  }

  /** Stop following the desktop feed (the host replaces or drops this view). */
  dispose(): void { this.unsubscribe(); }

  /**
   * The world this stage plays in: the presenter's, with its adjustable face-cam box and top rebuilt from the streamer's
   * rectangle once one is set (facecamRect.ts). Every reader (the surfaces, the solids, the spawn, the spots, the
   * navigator, the director) reads this one.
   */
  get world(): WorldManifest | null { return this.adjusted ?? this.presenter.world; }

  /**
   * The face cam's live rectangle (canvas pixels of the streamer's OBS canvas; null: the world's default box): the
   * box and its top rebuild now, no reload. Standing on the top, it rides it; a box moved over it pushes it out (the
   * solids' own rule). On a world with no adjustable box it is kept and does nothing until one loads.
   */
  setFacecamRect(rect: FacecamRect | null, canvasPx: CanvasPx): void {
    this.facecam = { rect: rect ? { ...rect } : null, canvasPx: { ...canvasPx } };
    if (!this.current) return;
    this.adjustWorld();
    this.rebuildSurfaces();
  }

  /** The rectangle on this frame (each layout, each new rectangle); a refused one keeps the last world, with the reason. */
  private adjustWorld(): void {
    const base = this.presenter.world, f = this.current, body = this.actor.metrics();
    if (!this.facecam || !base || !f || !body) { this.adjusted = null; return; }
    const r = adjustFacecam({ world: base, rect: this.facecam.rect, canvasPx: this.facecam.canvasPx, frame: f, metresPerUnit: this.actor.data.metresPerUnit ?? 1, body });
    if (!r) { this.adjusted = null; return; }
    const errors = r.ok ? validateWorldForEngine(r.world) : [r.reason];
    if (!r.ok || errors.length) { this.log('warn', `stage: the face-cam rectangle is refused (${errors.join('; ')}); the box stays where it was`); return; }
    this.adjusted = r.world;
    if (r.note !== this.facecamNote) { this.facecamNote = r.note; this.log('info', `stage: ${r.note}`); }
  }

  /** What it can stand on now (SURFACE.md, stage metres). */
  get surfaces(): Surface[] { return this.built?.surfaces ?? []; }
  /** The surface it stands on. */
  get standingOn(): string { return this.on; }
  get isFlat(): boolean { return this.flat; }

  /**
   * Stand it on a surface (placement only: moving between surfaces is the navigator's). Its walk is kept to the surface;
   * off the ground it does not fly. False when there is no such surface.
   */
  placeOn(id: string, x?: number): boolean {
    if (!this.surfaces.some((s) => s.id === id)) return false;
    this.on = id;
    this.applySurface(x);
    this.shadowEase = null; // a placement, not a move: the shadow is drawn where it lies, never eased from the last one
    return true;
  }

  get frame(): StageFrame | null { return this.current; }
  get stage(): StageConfig | null { return this.config; }
  get state(): OffstageState { return this.tracker.state; }
  get exit(): Exit | null { return this.tracker.exit; }
  get reason(): 'exit' | 'resize' | null { return this.tracker.reason; }
  /** The last return script run (for the debug label and the tests). */
  get lastReturn(): ReturnScript | null { return this.script; }

  /** The user's size setting; the next layout (the renderer calls it at once) recomputes the bounds as on a resize. */
  setSizeMultiplier(k: number): void { this.size = clampSize(k); }

  /** Lay the stage out for a canvas size (first time and on every resize): the camera, and the companion's bounds. */
  layout(canvas: StageSizePx): StageCamera {
    const { config, notes } = this.presenter.declare(canvas, Math.round(this.heightPx * this.size));
    const body = this.actor.metrics();
    if (!body) throw new Error('the stage needs a placed companion');
    const data = this.actor.data;
    const upm = data.metresPerUnit ? 1 / data.metresPerUnit : null;
    const depth: [number, number] = this.presenter.depthM && upm ? [this.presenter.depthM[0] * upm, this.presenter.depthM[1] * upm] : data.behaviour.walk?.bounds.z ?? DEFAULT_DEPTH;
    const frame = stageFrame({
      sizePx: resolveStageSize(config.size), companionHeightPx: config.companionHeightPx, groundLinePx: config.groundLinePx, ceilingPx: config.ceilingPx,
      fovDeg: this.presenter.fovDeg, depth, minAltitude: data.behaviour.flight?.bounds.y[0] ?? 0, body, flat: this.flat,
    });
    for (const n of [...notes, ...frame.notes]) this.log('info', `stage (${this.presenter.kind}): ${n}`);
    this.current = frame;
    this.actor.setManeuverFrame(frame);
    this.config = config;
    this.tracker.setEdges(config.edges);
    this.adjustWorld(); // the face-cam rectangle on this frame, before the spawn and the surfaces read the world
    const first = !this.spawned, perchSpawn = first ? this.spawnAt() : null;
    // A perch spawn stands on its perch from the first surfaces on (never a ground pass at its x: over an obstacle that
    // hands the solids a body inside it, and it is moved off; the face-cam box, round 8).
    if (perchSpawn) this.on = perchSpawn.surface;
    this.rebuildSurfaces();
    if (perchSpawn) this.placeOn(perchSpawn.surface, perchSpawn.x);
    if (first) this.startInSpawnPosture();
    this.log('info', `stage (${this.presenter.kind}) ${canvas.widthPx}x${canvas.heightPx}: ${frame.visible.width.toFixed(2)} x ${frame.visible.height.toFixed(2)} u visible, companion ${config.companionHeightPx} px, ground line ${frame.groundLinePx} px`);
    const strand = this.where();
    const script = strand ? this.tracker.resized(strand.where, strand.exit) : null;
    if (script) this.run(script);
    const a = this.actor.anchorPosition;
    return { target: new THREE.Vector3(a.x, a.y + frame.cameraY, a.z), distance: frame.distance, fovDeg: frame.fovDeg };
  }

  /** Each frame, after the companion's update: out of bounds, and the return script when one starts. */
  update(dt: number): void {
    this.clock += Math.max(0, dt);
    this.nav.update(dt);
    this.standOnSurface();
    this.measure(dt);
    const w = this.where();
    if (!w) return;
    const script = this.tracker.update(dt, w.where, w.exit);
    if (script) this.run(script);
    // Stopped half out of frame with nothing bringing it back (the stage proof: it stayed `leaving`): walk back in.
    if (this.tracker.state === 'leaving' && !this.script && !this.nav.busy && this.actor.idle) {
      this.strandedFor += dt;
      if (this.strandedFor >= STRANDED_GRACE_S) { this.strandedFor = 0; this.bringBack(); }
    } else this.strandedFor = 0;
  }

  /** Back inside the frame from where it stopped: a walk to the nearest place in the frame (a cut when it cannot walk). */
  private bringBack(): void {
    const f = this.current, b = this.actor.swept();
    if (!f?.walk || !b) return;
    const z = Math.min(f.walk.z[1], Math.max(f.walk.z[0], b.z)), [lo, hi] = roamX(f.walk, z);
    const x = Math.min(hi, Math.max(lo, b.x));
    this.log('info', `stage: stopped half out of frame (x ${b.x.toFixed(2)} u); walking back in to x ${x.toFixed(2)} u`);
    if (this.actor.walkUnavailable && !/stage/.test(this.actor.walkUnavailable)) this.actor.relocate(x, z);
    else this.actor.direct({ kind: 'walkTo', x, z });
  }

  /** The surfaces again (a layout, a feed change); a companion whose surface went falls to the highest one below it. */
  private rebuildSurfaces(): void {
    const f = this.current, c = this.config, body = this.actor.metrics(), mpu = this.actor.data.metresPerUnit ?? 1;
    if (!f || !c || !body) return;
    const feed = this.presenter.feed;
    this.built = buildSurfaces({ frame: f, config: c, world: this.world, flat: this.flat, metresPerUnit: mpu, body, ...(feed ? { desktop: { screen: feed.screen(), windows: feed.windows() } } : {}) });
    for (const n of this.built.notes) this.log('debug', `stage surfaces: ${n}`);
    if (!this.surfaces.some((s) => s.id === this.on)) {
      const b = this.actor.swept(), x = (b?.x ?? 0) * mpu, from = this.on;
      const below = this.surfaces.filter((s) => s.kind !== 'ground' && x >= s.x[0] && x <= s.x[1] && s.y < this.actor.standHeight * mpu).sort((a, b2) => b2.y - a.y)[0];
      this.on = below?.id ?? 'ground';
      this.log('info', `stage: its surface '${from}' went; it falls to '${this.on}'`);
      if (!this.actor.state.flying) this.nav.fallTo(this.on); // a drop and a landing, not a snap
    }
    this.applySurface(undefined, true);
  }

  /**
   * The world's spawn (WORLD_REQUIREMENTS row 6: where the companion starts), once: on the ground it is placed there; a
   * spawn on a perch's top is that perch, placed after the surfaces exist. Before (round 3):
   * the companion started at its anchor, the scene's origin, whatever the world said, inside savanna's rock steps.
   */
  private spawnAt(): { surface: string; x: number } | null {
    this.spawned = true;
    const sp = this.world?.spawn, mpu = this.actor.data.metresPerUnit ?? 1;
    if (!sp) return null;
    const [x, y, z] = sp.pos;
    this.actor.relocate(x / mpu, z / mpu);
    // The spawn's facing is not applied: the engine owns direction, and at rest the companion faces the viewer (its rest
    // heading). A facing off it (savanna's -30 deg) only made the life's first moves turn back, and dropped a turn fidget.
    if (y <= 1e-6) return null;
    const perch = this.world?.perches?.find((q) => Math.abs(q.y - y) <= 1e-6 && x >= q.x[0] && x <= q.x[1] && z >= q.z[0] && z <= q.z[1]);
    return perch ? { surface: perch.id, x: x / mpu } : null;
  }

  /**
   * The life leaves a top it cannot travel on (round 8, the face-cam stage): off the ground the stage gives the life no
   * walk where the top allows none, and no flight, so standing there it only fidgeted (Hyper stood on the face-cam top
   * 180 s on 3 of 3 seeds). Awake at home on such a top (its fidgets included), the life on and nothing else directing it, after a
   * dwell drawn from its energy's gap (twice the gap: Hyper soon, Calm a while), it goes down to the ground by the
   * navigator, to a clear place in the frame (a drop or a flight, as a route to the ground plans it). The host calls it
   * only when no studio pick, spot or script holds the companion.
   */
  leaveTop(dt: number, random: () => number): void {
    const s = this.surfaces.find((q) => q.id === this.on), a = this.actor, f = this.current;
    const home = a.homePosture ?? a.state.posture;
    const standing = !!s && s.kind !== 'ground' && !s.allows.includes('walk') && a.lifeOn && !this.nav.busy && a.state.posture === home && !a.state.flying;
    if (!standing || !f?.walk) { this.topFor = 0; this.topDwell = null; return; }
    const gap = a.lifeTempo?.gapSeconds ?? a.data.behaviour.gapSeconds;
    this.topDwell ??= 2 * (gap[0] + (gap[1] - gap[0]) * random());
    this.topFor += dt;
    if (this.topFor < this.topDwell) return;
    this.topFor = 0;
    this.topDwell = null;
    const mpu = a.data.metresPerUnit ?? 1, [lo, hi] = f.walk.x, top0 = s.x[0] / mpu, top1 = s.x[1] / mpu;
    for (let i = 0; i < 6; i++) {
      const x = lo + (hi - lo) * random();
      if (x >= top0 && x <= top1) continue; // under the top: not a place to come down to
      const r = this.nav.goTo({ surface: 'ground', x });
      if (r.ok) { this.log('info', `stage: it leaves '${s.id}' (it cannot travel there) for the ground at x ${x.toFixed(2)} u`); return; }
    }
    this.log('info', `stage: no way down from '${s.id}' now; it stays a while more`);
  }

  /** The spawn's posture (`spawn.posture`, round 8): it starts there, placed (asleep on `sleep`), with a line either way. */
  private startInSpawnPosture(): void {
    const posture = this.world?.spawn?.posture;
    if (!posture) return;
    if (this.actor.startIn(posture)) this.log('info', `stage: it starts in '${posture}' at the spawn`);
    else this.log('warn', `stage: the spawn's posture '${posture}' cannot be taken here; it starts standing`);
  }

  /** Bounds for the surface it stands on: the stage's on the ground; the surface's own (no flight) anywhere else. */
  private applySurface(x?: number, relayout = false): void {
    // A re-layout during a route (slice C, the box-top snap): the route owns its bounds and place; only the solids are
    // handed over again (the route's flight off the face-cam top was taken away, and it was set down inside the box).
    if (relayout && this.nav.busy) { this.handSolids(); return; }
    const f = this.current!, s = this.surfaces.find((q) => q.id === this.on), mpu = this.actor.data.metresPerUnit ?? 1;
    if (!s || s.kind === 'ground') {
      this.actor.setStageBounds({ walk: f.walk, flight: f.flight });
      if (x !== undefined) this.actor.relocate(x, 0);
      this.handSolids();
      return;
    }
    const half = (this.actor.metrics()?.length ?? 0) / 2;
    const lo = s.x[0] / mpu + half, hi = s.x[1] / mpu - half, z: [number, number] = [s.z[0] / mpu, s.z[1] / mpu];
    const walk = lo < hi && s.allows.includes('walk') ? { x: [lo, hi] as [number, number], z } : null;
    this.actor.setStageBounds({ walk, flight: null });
    const now = this.actor.swept()?.x ?? 0;
    const want = x ?? (now >= lo && now <= hi ? now : (lo + hi) / 2);
    const at = Math.min(Math.max(want, Math.min(lo, hi)), Math.max(lo, hi)), atZ = (z[0] + z[1]) / 2;
    // Its height on the surface first, then the place and the solids (round 8: a perch over an obstacle, the face-cam
    // box, was handed to the solids at the ground's height, inside the box, and pushed off its own top).
    if (!this.actor.state.flying && !this.nav.controlsHeight) this.actor.setStandHeight(this.heightOn(s.id, at, atZ));
    this.actor.relocate(at, atZ);
    this.handSolids();
  }

  /** C6: the world's obstacles and this frame's camera to the companion, after its bounds (a move out of one stays inside them). */
  private handSolids(): void {
    this.actor.setObstacles(stageSolids(this.world, this.current, this.actor.data.metresPerUnit ?? 1));
  }

  /** How fast anything on the companion moved on screen over the last update, stage pixels per second. */
  get motionPxPerSecond(): number { return this.motion; }

  /** The swept body's box on screen (stage pixels from the top-left), as of the last update. */
  screenRect(): { minX: number; maxX: number; minY: number; maxY: number } | null { return this.rect; }

  /** Is this stage pixel on the companion? A box test on the cached rectangle: constant time. */
  hit(x: number, y: number): boolean {
    const r = this.rect;
    return !!r && x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY;
  }

  /** The screen box of the swept body and the probes' motion, once per update (cheap: 8 corners, a dozen probes). */
  private measure(dt: number): void {
    const f = this.current, b = this.actor.swept();
    if (!f || !b) { this.rect = null; return; }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const dx of [-b.r, b.r]) for (const dz of [-b.r, b.r]) for (const y of [b.yMin, b.yMax]) {
      const p = project(f, { x: b.x + dx, y, z: b.z + dz });
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    this.rect = { minX, maxX, minY, maxY };
    const probes = this.actor.motionProbes(), n = probes.length;
    this.centre = n ? { x: probes.reduce((s, p) => s + p.x, 0) / n, y: probes.reduce((s, p) => s + p.y, 0) / n, z: probes.reduce((s, p) => s + p.z, 0) / n } : null;
    const now = probes.map((p) => project(f, { x: p.x, y: p.y, z: p.z }));
    let worst = 0;
    if (dt > 0 && now.length === this.lastProbes.length) {
      now.forEach((p, i) => { const q = this.lastProbes[i]!; worst = Math.max(worst, Math.hypot(p.x - q.x, p.y - q.y)); });
      this.motion = worst / dt;
    }
    this.lastProbes = now;
    // How far anything has moved on screen since the last drawn frame (the draw decision: a whole step, or nothing).
    const d = this.drawnProbes;
    this.displaced = d && d.length === now.length ? Math.max(0, ...now.map((p, i) => Math.hypot(p.x - d[i]!.x, p.y - d[i]!.y))) : Infinity;
  }

  /** How far anything on the companion moved on screen since the last drawn frame, stage pixels (Infinity: never drawn). */
  get displacedPx(): number { return this.displaced; }
  /** The frame was drawn: displacement counts from here. */
  markDrawn(): void { this.drawnProbes = this.lastProbes.slice(); this.displaced = 0; }

  /**
   * Where the contact shadow goes (around the anchor) and how it looks: centred under the body on its surface. On a screen
   * line it is a screen-facing ellipse centred on the paw line; on a 3D surface it lies down, unless the surface is above
   * the camera's eye (seen from below), when it faces the screen too. In the air it lies under the body's centre (its
   * probe bones' centroid: the root and the pose, which in a profile hover sits off the placement) and shrinks and fades
   * with the altitude (shadowAloft; H-F8). It falls on the highest surface under the body (shadowSurface), never on the
   * surface of record. Null before the first layout.
   */
  shadowSpot(): ShadowSpot | null {
    const f = this.current, b = this.actor.swept(), body = this.actor.metrics();
    if (!f || !b || !body) { this.shadowEase = null; return null; }
    const c = b.airborne ? this.centre : null;
    const x = c?.x ?? b.x, z = c?.z ?? b.z;
    const s = this.shadowSurface(x, z, b.yMin - (b.airborne && body.air ? body.air.yMin : body.feetY), body.standingHeight, !b.airborne);
    if (!s) { this.shadowEase = null; return null; }
    const line = this.built?.lines.get(s.id);
    const target = line !== undefined ? liftToLine(f, [{ x, y: 0, z }], line) : s.y / (this.actor.data.metresPerUnit ?? 1);
    if (!b.airborne && this.centre) this.restLift = this.centre.y - target;
    const y = this.easedShadowY(s.id, target);
    const aloft = shadowAloft(c ? c.y - (this.restLift ?? 0) - y : 0, body.standingHeight);
    const look = this.presenter.world?.contactShadow ?? DEFAULT_SHADOW;
    const width = (body.length ?? body.groundRadius * 2) * SHADOW_WIDTH * aloft.scale;
    return { x, y, z, width, billboard: line !== undefined || this.flat || y >= f.cameraY, opacity: look.opacity, softness: look.softness, fade: aloft.fade };
  }

  /** The surface the shadow falls on now (slice G: the highest under the body), or null before one. */
  get shadowReceiver(): string | null { return this.shadowEase?.receiver ?? null; }

  /**
   * Round 11: the shadow's drawn height. On its receiver, the receiver's height; just after the receiver changed, eased
   * from the height it was drawn at to the new one over SHADOW_SWITCH_S (the view's own clock: its updates). The first
   * spot, and the first after none, is drawn where it lies.
   */
  private easedShadowY(receiver: string, target: number): number {
    const e = this.shadowEase;
    // None yet, or none asked for over a whole ease (nothing was drawn in between): drawn where it lies.
    if (!e || this.clock - e.seen > SHADOW_SWITCH_S) { this.shadowEase = { receiver, from: target, at: -Infinity, y: target, seen: this.clock }; return target; }
    if (e.receiver !== receiver) { e.from = e.y; e.at = this.clock; e.receiver = receiver; }
    const u = Math.min(1, Math.max(0, (this.clock - e.at) / SHADOW_SWITCH_S));
    e.y = u >= 1 ? target : e.from + (target - e.from) * u * u * (3 - 2 * u);
    e.seen = this.clock;
    return e.y;
  }
  /** The shadow's receiver, the height it eases from and since when (the view's clock), the height and time last drawn. */
  private shadowEase: { receiver: string; from: number; at: number; y: number; seen: number } | null = null;
  /** The view's own clock, seconds: the sum of its updates. */
  private clock = 0;

  /**
   * The surface the shadow falls on: the highest one whose footprint holds the point (x, z) and whose top is not above the
   * body's base (units), within SHADOW_SURFACE_SLACK of its standing height; the ground when nothing else is under it.
   * Standing (not airborne) at the height of the surface it stands on, that surface holds it up and counts too, wherever
   * its point is (the meadow's branch is 0.12 m deep: its solids set the body in front of it, held at its height).
   * Slice G (the slice F film, f8440-8545): the shadow was cast on the surface of record, which switches when a move
   * completes, so through a landing on the face-cam top it lay on the floor under the box, and through a take-off from
   * the top it stayed at the top's height over open floor.
   */
  private shadowSurface(x: number, z: number, base: number, standingHeight: number, standing: boolean): Surface | null {
    const mpu = this.actor.data.metresPerUnit ?? 1, px = x * mpu, pz = z * mpu, slack = SHADOW_SURFACE_SLACK * standingHeight;
    const top = (base + slack) * mpu, low = (base - slack) * mpu;
    let best: Surface | null = null;
    for (const s of this.surfaces) {
      if (s.kind !== 'ground' && s.y > top) continue; // above its base: not under it
      const holds = standing && s.id === this.on && s.y >= low;
      const under = s.kind === 'ground' || holds || (px >= s.x[0] && px <= s.x[1] && pz >= s.z[0] && pz <= s.z[1]);
      if (under && (!best || s.y > best.y)) best = s;
    }
    return best;
  }

  /** Each frame: on a screen line its lowest paw sits on the line; on a 3D surface it stands at the surface's height. */
  private standOnSurface(): void {
    const f = this.current, s = this.surfaces.find((q) => q.id === this.on);
    if (!f || !s || this.actor.state.flying || this.nav.controlsHeight) return;
    const line = this.built?.lines.get(this.on);
    const h = line !== undefined ? liftToLine(f, this.actor.contactsNow(), line) : s.y / (this.actor.data.metresPerUnit ?? 1);
    if (h !== this.actor.standHeight) this.actor.setStandHeight(h);
  }

  private where(): { where: 'inside' | 'crossing' | 'outside'; exit: Exit | null } | null {
    const f = this.current, b = this.actor.swept();
    if (!f || !b) return null;
    const w = whereIs(f, b);
    return { where: w.where, exit: w.edge ? { edge: w.edge, airborne: b.airborne } : null };
  }

  /** Come back in through the edge it left by: walk in, peek in, or fly in (walking in when it has no fly legs). */
  private run(s: ReturnScript): void {
    if (this.actor.maneuverState) return; // its re-proof/brake owns resize recovery; never teleport a maneuver to a fly-in
    this.script = s;
    const f = this.current!, b = this.actor.swept()!, walk = f.walk;
    this.log('info', `stage: ${this.tracker.reason === 'resize' ? 'a resize stranded it' : `it left by the ${s.edge}`}; returning (${s.via})`);
    if (this.on !== 'ground') { this.on = 'ground'; this.applySurface(); } // a return comes back along the ground
    if (!walk) return; // no room on this stage to come back to: it stays out until the stage grows
    const side = s.edge === 'left' ? -1 : s.edge === 'right' ? 1 : b.x >= 0 ? 1 : -1;
    const z = Math.min(walk.z[1], Math.max(walk.z[0], b.z));
    const visible = this.whereInside(b);
    if (this.tracker.reason === 'resize' && visible) {
      // Still partly on screen: come straight back inside from where it is.
      if (b.airborne) this.actor.headHome();
      else { const [lo, hi] = roamX(walk, z); this.actor.direct({ kind: 'walkTo', x: Math.min(hi, Math.max(lo, b.x)), z }); }
      return;
    }
    const halfAtZ = (f.visible.width / 2) * ((f.distance - z) / f.distance);
    const out = side * (halfAtZ + b.r + OFFSTAGE_MARGIN);
    if (s.via === 'fly-in' && this.actor.flyIn(out, z, 0)) return;
    if (b.airborne) { this.actor.headHome(); return; } // out in the air with no legs: it comes down and walks in later
    this.actor.relocate(out, z);
    const inside = s.via === 'peek-in' ? roamX(walk, z)[1] : roamX(walk, z)[1] * 0.5;
    this.actor.direct({ kind: 'walkTo', x: side * inside, z });
  }

  /** Any part of the body still on screen. */
  private whereInside(b: { x: number; z: number; r: number; yMin: number; yMax: number }): boolean {
    return whereIs(this.current!, b).where !== 'outside';
  }
}
