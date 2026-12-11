/**
 * The director on a stage: the conductor's target built from the placed companion, its stage view (the navigator) and
 * the world's named spots. The stage host makes one per attached companion that carries `behaviour.director`, and
 * gives it the local clock, the user's input, the choreographer's scripts and the world's ground style.
 */
import type { CompanionActor } from '../companion/actor.ts';
import type { WorldManifest } from '../contracts/world.ts';
import type { StageView } from '../stage/host/stageView.ts';
import { Conductor, type DirectorTarget } from './conductor.ts';
import { Director } from './director.ts';
import { energyEntry, resolveDirector, SPOT_KINDS, type CompanionEnergy, type DirectorSpec, type SpotKind } from './directorSpec.ts';
import type { LifeTempo } from '../companion/machine.ts';
import { IdleDirector, type IdleReadoutPhase } from './idleDirector.ts';
import type { IdlePreferences } from './idleCycle.ts';

/** What the director reads of its stage: the view, the world, and the ball (play, near, playing). */
export interface StageScene {
  view(): StageView | null;
  world(): WorldManifest | null;
  playBall?(): boolean;
  ballNear?(): boolean;
  playing?(): boolean;
}

/** A world's named spot (WORLD_REQUIREMENTS `spots`): its kind, where it is (metres) and its yaw (degrees). */
interface WorldSpot { id: string; kind?: string; pos: [number, number, number]; facing?: number }

export function worldSpots(world: WorldManifest | null): WorldSpot[] {
  return (world as (WorldManifest & { spots?: WorldSpot[] }) | null)?.spots ?? [];
}

/** The local hour as a fraction (0..24). */
const localHour = (d: Date): number => d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;

/**
 * Contract C4 to the seam (phase D item 11): the actor's `secondsToSeam` (wall seconds until a directive waiting for the
 * base loop's seam is taken; null when none waits), which the integrator (D-A) adds to `companion/actor.ts`. Until it
 * exists this reads null and C4 counts to the director's own schedule, as before.
 */
function seamOf(actor: CompanionActor): number | null {
  return actor.secondsToSeam;
}

const DEG = Math.PI / 180;
/** The smallest angle between two headings, radians. */
const apart = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

export class StageDirector {
  private readonly conductor: Conductor;
  private readonly director: Director;
  private readonly spec: DirectorSpec;
  /** The visit cadence an energy set (null: the spec's own). */
  private visits: [number, number] | null = null;
  /** The life's tempo the energy set (null: the card's own numbers). */
  private tempo: LifeTempo | null = null;
  /** A script's posture hold under way (null: none). */
  private holding: { posture: string; seconds: number } | null = null;
  private idleDirector: IdleDirector | null = null;
  private idlePrefs: IdlePreferences = {};
  private energy: CompanionEnergy | null = null;
  private reacting = false;

  private constructor(
    private readonly actor: CompanionActor,
    private readonly scene: StageScene,
    random: () => number,
  ) {
    const spec = resolveDirector(actor.data.behaviour.director!);
    this.spec = spec;
    const self = this;
    const target: DirectorTarget = {
      get idle() { return actor.idle; },
      get navigating() { return (scene.view()?.navigating ?? false) || !!scene.playing?.(); },
      get ball() { return !!scene.ballNear?.(); },
      playBall: () => scene.playBall?.() ?? false,
      get posture() { return actor.state.posture; },
      get spots() { return self.kinds(); },
      get ledges() { const v = scene.view(); return v && !v.navigating ? v.offers() : []; },
      place: (posture) => scene.view()?.goTo({ surface: scene.view()!.standingOn, settle: posture }).ok ?? false,
      setLife: (on) => actor.setLife(on),
      direct: (d) => actor.direct(d),
      turnTo: (h) => actor.turnTo(h),
      get secondsToSeam() { return seamOf(actor); },
      avoid: (p) => actor.avoidPosture(p),
      goToSpot: (kind, facing, settle) => this.goToSpot(kind, facing, random, settle),
      hold: (posture, seconds) => this.hold(posture, seconds),
    };
    this.director = new Director(spec, random);
    this.conductor = new Conductor(this.director, target, spec.tickSeconds);
  }

  /** A director for this companion, or null when its card has no `behaviour.director`. */
  static for(actor: CompanionActor, scene: StageScene, random: () => number = Math.random): StageDirector | null {
    return actor.data.behaviour.director ? new StageDirector(actor, scene, random) : null;
  }

  get mood(): Conductor['mood'] { return this.conductor.mood; }
  get phase(): Conductor['phase'] {
    const phase = this.idleDirector?.cycle.phase;
    return phase === 'sleep' ? 'asleep' : phase === 'sit' ? 'resting' : phase ? 'awake' : this.conductor.phase;
  }

  /**
   * The streamer's energy: its entry in the card's table sets the life's tempo and the visit
   * cadence; calm (an empty entry) is the card's own numbers, today. Returns the entry applied (null: the card's own).
   */
  setEnergy(energy: CompanionEnergy): ReturnType<typeof energyEntry> {
    const e = energyEntry(this.spec, energy);
    const { visitEverySeconds, scriptHoldScale, intents, idle, smallLifeEnergy: _smallLife, ...rest } = e ?? {};
    this.tempo = Object.keys(rest).length ? rest : null;
    this.director.setIntents(intents ?? null);
    // Calm leaves both untouched: today's numbers, and today's random draws.
    if (this.holding) this.hold(this.holding.posture, this.holding.seconds);
    else if (this.actor.lifeTempo !== null || this.tempo) this.actor.setTempo(this.tempo);
    const visits = visitEverySeconds ?? null;
    if (visits !== this.visits) { this.visits = visits; this.director.setVisitEvery(visits); }
    this.director.setHoldScale(scriptHoldScale ?? 1);
    if (energy !== this.energy) {
      this.idleDirector?.dispose();
      this.idleDirector = energy === 'idle' && idle ? new IdleDirector(this.actor, this.scene, idle, this.tempo) : null;
      this.idleDirector?.setPreferences(this.idlePrefs);
      this.energy = energy;
    }
    return e;
  }

  setIdlePreferences(prefs: IdlePreferences): void { this.idlePrefs = prefs; this.idleDirector?.setPreferences(prefs); }
  reaction(active: boolean): void { this.reacting = active; this.idleDirector?.reaction(active); }
  /** R1: the Idle phase (IdleDirector.idlePhase), null outside the Idle energy. */
  idlePhase(): IdleReadoutPhase | null { return this.idleDirector?.idlePhase() ?? null; }

  /** Contract C4: milliseconds to the tick that acts on the director's next scheduled transition (null: none). */
  msUntilNextBehaviour(): number | null { return this.idleDirector ? this.idleDirector.cycle.secondsToNext * 1000 : this.conductor.msUntilNextBehaviour(); }
  /** Milliseconds to the tick that acts on the playing script's next step (null: none). */
  msUntilNextStep(): number | null { return this.idleDirector ? null : this.conductor.msUntilNextStep(); }

  /**
   * A script's posture hold, the life on: the energy's tempo with that posture's dwell stretched to cover the hold (its
   * shortest dwell lasts it), so the life plays on but does not leave it by itself. Null: the energy's tempo again (a
   * fresh dwell). A posture the card does not know holds nothing.
   */
  private hold(posture: string | null, seconds: number): void {
    if (posture === null) {
      if (this.holding) { this.holding = null; this.actor.setTempo(this.tempo); }
      return;
    }
    const states = this.actor.data.behaviour.postures?.states, lo = states?.[posture]?.dwellSeconds[0];
    if (!states || !lo || lo <= 0 || !(seconds > 0)) return;
    this.holding = { posture, seconds };
    // The hold counts from the step: a flight under way comes down at its next hover seam, not at the end of its air time.
    if (this.actor.state.flying) this.actor.headHome(true);
    const key = states[posture]!.loop === this.actor.data.baseLoop ? 'homeDwellScale' : 'restDwellScale';
    this.actor.setTempo({ ...(this.tempo ?? {}), [key]: Math.max(seconds / lo, this.tempo?.[key] ?? 1) });
  }

  update(dt: number, now: Date): void {
    if (this.idleDirector) this.idleDirector.update(dt);
    else if (!this.reacting) this.conductor.update(dt, now.getTime(), localHour(now));
  }
  input(now: Date): void { if (!this.idleDirector) this.conductor.input(now.getTime()); }
  script(raw: unknown, now: Date): string[] { return this.conductor.script(raw, now.getTime()); }
  world(style: string | undefined): void { if (style) this.conductor.world(style); }
  foreground(kind: string | null): void { this.conductor.foreground(kind); }

  /** Is the companion standing where the spot is (it reached it, not only near it)? */
  private atSpot(s: WorldSpot): boolean {
    const b = this.actor.swept(), mpu = this.actor.data.metresPerUnit ?? 1;
    return !!b && Math.abs(b.x * mpu - s.pos[0]) < 0.05;
  }

  /** The spot kinds this world offers. */
  private kinds(): SpotKind[] {
    const out = new Set<SpotKind>();
    for (const s of worldSpots(this.scene.world())) if ((SPOT_KINDS as readonly string[]).includes(s.kind ?? '')) out.add(s.kind as SpotKind);
    return [...out];
  }

  /**
   * Walk (or fly) to a spot of this kind: with a heading wanted (dawn), the one that faces nearest it; otherwise any.
   * Returns the spot's own heading (radians) to face on arrival, or null when there is none or no route.
   */
  private goToSpot(kind: SpotKind, facing: number | undefined, random: () => number, settle?: string): { facing?: number } | null {
    const view = this.scene.view();
    const spots = worldSpots(this.scene.world()).filter((s) => s.kind === kind);
    if (!view || !spots.length) return null;
    const pick = facing !== undefined
      ? spots.reduce((a, b) => (apart((b.facing ?? 0) * DEG, facing) < apart((a.facing ?? 0) * DEG, facing) ? b : a))
      : spots[Math.floor(random() * spots.length)]!;
    // Perched there when asked (facing the wanted heading as it settles); standing there when the top will not take it.
    if (settle && view.goTo({ spot: pick.id, settle, ...(facing !== undefined ? { facing } : {}) }).ok) return {};
    // As near as it can get when the spot is out of reach (the flight degrade): it still goes, never only stands.
    const route = view.goToward({ spot: pick.id });
    if (!route.ok) return null;
    if (!route.moves.length || route.moves.at(-1)?.kind === 'walk' && !this.atSpot(pick)) return {}; // not at the spot: no facing
    if (route.moves.at(-1)?.kind === 'settle') return {}; // a perch-only top: it settled, facing as it perched
    return pick.facing !== undefined ? { facing: pick.facing * DEG } : {};
  }
}
