/**
 * The Showcase: every clip the companion holds, back to back through the state machine, until it
 * is turned off. The clip tour's steps (tour.ts: fidgets and reactions, a walk, every posture edge, a flight, then any
 * other clip in place) run back to back: the next step is directed as soon as the machine has taken the last one, so it
 * starts on the seam that move ends on, under a back-to-back tempo (no whole-cycle wait on a fresh loop). The edges come
 * in where the posture needs them, an edge always plays whole, and each rest loop it arrives in plays one whole cycle
 * (it is a clip to show too) before the next move. A step the stage cannot make (no room to fly) is
 * skipped with its reason; postures that need a place the stage gives (an edge to sit on, a top to perch on) are named
 * as skipped, never faked on the floor.
 * `ShowcaseMeter` makes the readout about once a second: drawn frames a second, behaviours a minute and the engine's own
 * frame work in ms a second (10 ms/s is about 1% of a core; it is not the process's CPU).
 * Stage-local: the stage host runs it for the studio preview only (previewHooks.ts).
 */
import type { CompanionData, PosturesSpec } from '../../companion/behaviour.ts';
import type { Directive, LifeTempo } from '../../companion/machine.ts';
import { tourSteps, type TourStep, type TourTarget } from './tour.ts';

export interface ShowcaseReadout { running: boolean; fps: number; behavioursPerMinute: number; workMsPerSecond: number }
export const SHOWCASE_STOPPED: Readonly<ShowcaseReadout> = Object.freeze({ running: false, fps: 0, behavioursPerMinute: 0, workMsPerSecond: 0 });

/** Its tempo while the showcase runs: every move follows at once. */
const SHOWCASE_TEMPO: LifeTempo = { backToBack: 1 };
/** How far back behaviours a minute look, seconds. */
const BPM_WINDOW_S = 60;
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

/** The tour's steps for this companion, without the postures that need a place (named in `skipped`). */
export function showcaseSteps(data: CompanionData, held: ReadonlyMap<string, number>): { steps: TourStep[]; skipped: string[] } {
  const spec = data.behaviour.postures;
  if (!spec) return { steps: tourSteps(data, held), skipped: [] };
  const placed = Object.entries(spec.states).filter(([, s]) => s.needs).map(([name]) => name);
  if (!placed.length) return { steps: tourSteps(data, held), skipped: [] };
  const off = (e: { from: string; to: string }) => placed.includes(e.from) || placed.includes(e.to);
  const clips = new Set([...placed.map((n) => spec.states[n]!.loop), ...spec.edges.filter(off).map((e) => e.clip)]);
  const postures: PosturesSpec = { ...spec, states: Object.fromEntries(Object.entries(spec.states).filter(([n]) => !placed.includes(n))), edges: spec.edges.filter((e) => !off(e)) };
  const steps = tourSteps({ ...data, behaviour: { ...data.behaviour, postures } }, new Map([...held].filter(([c]) => !clips.has(c))));
  const skipped = placed.map((n) => `'${n}' needs a place the stage gives (${spec.states[n]!.needs}): ${[...clips].filter((c) => c.includes(n)).join(', ')}`);
  return { steps, skipped };
}

/** What the showcase drives: the actor. */
interface ShowcaseTarget extends TourTarget {
  readonly state: { clip: string; mode: string; posture: string };
  readonly data: CompanionData;
  readonly pendingDirective: boolean;
  readonly lifeOn: boolean;
  readonly lifeTempo: LifeTempo | null;
  setTempo(t: LifeTempo | null): void;
  direct(d: Directive | null): void;
}

export class Showcase {
  /** The moves to direct (the tour's steps with one; the base loop's step only covers the loop it rests on between). */
  private readonly moves: TourStep[];
  private index = -1;
  private lifeWas = true;
  private tempoWas: LifeTempo | null = null;
  /** After a posture step (not home): the next move waits until it rests there, so its rest loop shows one whole cycle. */
  private restShow: { posture: string } | null = null;
  /** Whole tours begun, and the steps skipped on the first (the reason each could not play here). */
  laps = 0;
  readonly skippedHere: string[] = [];

  constructor(readonly plan: { steps: TourStep[]; skipped: string[] }) {
    this.moves = plan.steps.filter((s) => s.directive !== null);
  }

  /** The step directed last (the debug label). */
  get label(): string { return this.moves[this.index]?.label ?? 'showcase starting'; }

  start(t: ShowcaseTarget): void {
    this.lifeWas = t.lifeOn;
    this.tempoWas = t.lifeTempo;
    t.setLife(false); // the showcase directs every move
    t.setTempo(SHOWCASE_TEMPO);
  }

  /** Each update: once the machine has taken the last move, direct the next (a move it cannot make here is skipped). */
  update(t: ShowcaseTarget): void {
    if (t.pendingDirective || !this.moves.length) return;
    const r = this.restShow;
    if (r) {
      // Arrived: the next move is directed now and starts on the rest loop's next seam, so the loop shows one whole cycle.
      if (t.state.posture !== r.posture || t.state.mode !== 'rest') return;
      this.restShow = null;
    }
    for (let tries = 0; tries < this.moves.length; tries++) {
      this.index = (this.index + 1) % this.moves.length;
      if (this.index === 0) this.laps++;
      const step = this.moves[this.index]!, d = step.directive!;
      const why = d.kind === 'fly' ? t.flightUnavailable : d.kind === 'walk' ? t.walkUnavailable : null;
      if (why) { if (this.laps <= 1) this.skippedHere.push(`${step.label}: ${why}`); continue; }
      t.direct(d);
      // Home's loop is the base loop, shown between moves anyway: no wait for it.
      this.restShow = d.kind === 'posture' && t.data.behaviour.postures?.states[d.to]?.loop !== t.data.baseLoop ? { posture: d.to } : null;
      return;
    }
  }

  /** Off: the move not yet started is dropped; the life and its tempo come back as they were. */
  stop(t: ShowcaseTarget): void {
    t.direct(null);
    t.setLife(this.lifeWas);
    t.setTempo(this.tempoWas);
  }
}

/** The readout, about once a second, from the stage's own counts (simulated time: the frames' dt). */
export class ShowcaseMeter {
  private t = 0;
  private acc = 0;
  private draws = 0;
  private workMs = 0;
  private starts: number[] = [];

  update(dt: number): void { this.t += dt; this.acc += dt; }
  drawn(): void { this.draws++; }
  work(ms: number): void { this.workMs += ms; }
  behaviour(): void { this.starts.push(this.t); }

  /** The readout once a second has gone by since the last (null between). */
  take(): ShowcaseReadout | null {
    if (this.acc < 1 - 1e-9) return null;
    const span = this.acc;
    this.acc = 0;
    this.starts = this.starts.filter((s) => s > this.t - BPM_WINDOW_S);
    const window = Math.min(BPM_WINDOW_S, this.t);
    const r: ShowcaseReadout = {
      running: true,
      fps: round(this.draws / span, 1),
      behavioursPerMinute: round(this.starts.length / (window / 60), 1),
      workMsPerSecond: round(this.workMs / span, 2),
    };
    this.draws = 0;
    this.workMs = 0;
    return r;
  }
}
