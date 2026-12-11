/**
 * What the Companion Studio's preview can do to one stage (stage-local; the hooks exist only behind `?preview=1`,
 * previewHooks.ts): pick a clip (clipPick.ts) and run the Showcase (showcase.ts) with its readout. While either holds the
 * companion, the stage's director waits. A pick stops a running showcase; a showcase releases a pick first.
 */
import type { CompanionActor } from '../../companion/actor.ts';
import { StudioPick, type PickAnswer } from './clipPick.ts';
import { SHOWCASE_STOPPED, Showcase, ShowcaseMeter, showcaseSteps, type ShowcaseReadout } from './showcase.ts';

type Log = (level: 'debug' | 'info' | 'warn', msg: string) => void;

export class StudioControls {
  private readonly picks = new StudioPick();
  private show: { runner: Showcase; meter: ShowcaseMeter; last: string } | null = null;
  /** The readout owed when the showcase stopped (once). */
  private stopped: ShowcaseReadout | null = null;

  constructor(private readonly log: Log = () => undefined) {}

  /** The studio holds the companion: the director waits. */
  get holding(): boolean { return this.picks.held || this.show !== null; }
  get picking(): boolean { return this.picks.held; }
  get showing(): boolean { return this.show !== null; }

  pick(a: CompanionActor, clip: string): PickAnswer {
    if (this.show) this.showcase(a, false);
    return this.picks.pick(a, clip);
  }

  /** On: the tour starts (true); off: it stops and the life comes back (true). False only with nothing to tour. */
  showcase(a: CompanionActor, on: boolean): boolean {
    if (!on) {
      if (!this.show) return true;
      this.show.runner.stop(a);
      this.show = null;
      this.stopped = { ...SHOWCASE_STOPPED };
      this.log('info', 'showcase off');
      return true;
    }
    if (this.show) return true;
    const plan = showcaseSteps(a.data, a.clipDurations);
    if (!plan.steps.length) return false;
    this.picks.release(a);
    const runner = new Showcase(plan);
    runner.start(a);
    this.show = { runner, meter: new ShowcaseMeter(), last: a.state.clip };
    this.stopped = null;
    this.log('info', `showcase on: ${plan.steps.length} steps${plan.skipped.length ? `; skipped ${plan.skipped.join('; ')}` : ''}`);
    return true;
  }

  /** Each stage update while the studio holds it: the pick's next step, or the tour and its counts. */
  update(a: CompanionActor, dt: number): void {
    const s = this.show;
    if (!s) { this.picks.update(a); return; }
    s.runner.update(a);
    s.meter.update(dt);
    const clip = a.state.clip;
    if (clip !== s.last) { s.last = clip; if (clip !== a.data.baseLoop) s.meter.behaviour(); }
  }

  drawn(): void { this.show?.meter.drawn(); }
  work(ms: number): void { this.show?.meter.work(ms); }

  /** The readout due now (about once a second while it runs; once more, stopped, when it stops), or null. */
  readout(): ShowcaseReadout | null {
    if (this.stopped) { const r = this.stopped; this.stopped = null; return r; }
    return this.show?.meter.take() ?? null;
  }
}
