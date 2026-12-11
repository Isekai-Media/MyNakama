/**
 * The thinking beat (the body keeps time with the voice, slice A): while the brain composes a reply (the turn in flight,
 * no audio yet) a small additive layer on top of the clip, the way the authoring pipeline's sway and look sit on it: the head tilts, the
 * look goes up and to one side over the manifest's look-at joints, and a slower breath moves the chest. It waits
 * THINK_DELAY_S first (a fast reply never flickers it), eases in over THINK_IN_S, and eases out over THINK_OUT_S the
 * moment it is switched off (the first sound, or the turn's end); an off that never comes is THINK_CEILING_S's. An additive layer gives way at once; a clip would
 * have to blend out. A clip in the look's `off` list, or with its eyes closed (a sleeper), is left alone.
 * Every timing number of the beat is here, named.
 */
import type { ManifestLookAt } from '@nakama/contracts/companion';
import type { Pose } from './pose.ts';

/** How long the turn is in flight before the beat shows, seconds. */
export const THINK_DELAY_S = 0.4;
/** Its ease in, and its ease out once switched off, seconds (linear in weight, smoothed on the pose). */
export const THINK_IN_S = 0.3;
export const THINK_OUT_S = 0.15;
/** The head's tilt (about its forward axis), and the look up and aside, at full weight, degrees. */
const THINK_TILT_DEG = 12;
const THINK_UP_DEG = 10;
const THINK_ASIDE_DEG = 14;
/** The slower breath on the chest: its swing, degrees, and its rate, radians a second (the sway's own is 1.9). */
const THINK_BREATH_DEG = 1.5;
const THINK_BREATH_RATE = 0.9;
/** The chest joints the breath moves (the quadruped families'; a joint the model lacks is skipped). */
const THINK_CHEST = ['Spine1', 'Spine2'] as const;
/** The dead-man stop: a beat on this long with no off (a dropped daemon, a reload, a turn that died without its end) turns itself off, seconds. */
export const THINK_CEILING_S = 30;
/** Under this weight the layer adds nothing. */
const THINK_MIN_WEIGHT = 0.001;

const smooth = (w: number) => w * w * (3 - 2 * w);

export class ThinkLayer {
  /** The beat's weight now, 0..1 (before smoothing). */
  weight = 0;
  private on = false;
  /** Seconds since it was switched on. */
  private since = 0;
  private side = 1;
  private t = 0;

  constructor(private readonly look: ManifestLookAt | null, private readonly pose: Pose, private readonly random: () => number = Math.random) {}

  get thinking(): boolean { return this.on; }
  /** The delay has passed and it is still on: the beat is (or is easing) in. */
  get showing(): boolean { return this.on && this.since >= THINK_DELAY_S; }

  /** On: the turn is in flight (the delay starts again); off: it eases out from wherever it is. */
  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (on) { this.since = 0; this.side = this.random() < 0.5 ? -1 : 1; }
  }

  /** One frame, after the clip, the sway and the look: `clip` is the clip playing, `clipEyes` its `eyes`. */
  step(dt: number, clip: string, clipEyes?: string): void {
    const d = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this.on) { this.since += d; if (this.since >= THINK_CEILING_S) this.set(false); }
    this.weight = this.showing ? Math.min(1, this.weight + d / THINK_IN_S) : Math.max(0, this.weight - d / THINK_OUT_S);
    if (this.weight < THINK_MIN_WEIGHT) { this.t = 0; return; }
    this.t += d;
    if (clipEyes === 'closed' || this.look?.off.includes(clip)) return;
    const w = smooth(this.weight), P = this.pose;
    const breath = THINK_BREATH_DEG * Math.sin(this.t * THINK_BREATH_RATE) * w;
    for (const j of THINK_CHEST) P.addTurn(j, 'x', breath);
    const joints = this.look?.joints ?? [];
    for (const [j, share] of joints) { P.addTurn(j, 'y', THINK_ASIDE_DEG * this.side * share * w); P.addTurn(j, 'x', -THINK_UP_DEG * share * w); }
    const head = joints.at(-1)?.[0];
    if (head) P.addTurn(head, 'z', THINK_TILT_DEG * this.side * w);
  }
}
