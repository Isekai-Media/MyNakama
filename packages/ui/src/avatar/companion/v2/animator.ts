/**
 * The v2 Animator: the authoring pipeline's (`kit.js` class Animator), ported as it stands. One mixer, a crossfade from the
 * clip playing now, a twin for a clip asked while it plays (the engine's behaviour), plus the authoring pipeline's three options:
 * - `sync` (manifest `transitions.gaitsInStep`): a gait starts on the beat the feet are in now, its rate warped from
 *   the old gait's beat rate to its own over the fade;
 * - `ease` (`easedFade`): the fade's weights follow a smoothstep, not a line;
 * - `seam` (`seamCut`): a one-shot that ended on the loop it names cuts into that loop with no fade.
 */
import * as THREE from 'three';
import type { ManifestClip } from '@nakama/contracts/companion';

export const smooth = (k: number): number => { const x = Math.min(1, Math.max(0, k)); return x * x * (3 - 2 * x); };

interface AnimatorOptions { sync: boolean; ease: boolean; seam: boolean }
export interface PlayOptions { fade: number; loop: boolean; rate?: number; startAt?: number }
interface Beats { phase: number; perSecond: number; n: number }

interface Fade {
  prev: THREE.AnimationAction; next: THREE.AnimationAction; t: number; dur: number; ease: boolean;
  weight: number; rate: number; prevRate: number; warp: { a: number; b: number } | null;
}

export class Animator {
  action: THREE.AnimationAction | null = null;
  fade: Fade | null = null;
  private readonly twins = new Map<string, THREE.AnimationClip>();
  private outs: { action: THREE.AnimationAction; w0: number }[] = [];

  constructor(readonly mixer: THREE.AnimationMixer, private readonly meta: ReadonlyMap<string, ManifestClip>, public options: AnimatorOptions) {}

  get clipName(): string | null { return this.action?.getClip().name ?? null; }

  /** Where the feet are in a beat clip (its `beats`); null for a clip without beats. */
  beats(action: THREE.AnimationAction): Beats | null {
    const m = this.meta.get(action.getClip().name), d = action.getClip().duration;
    return m?.beats ? { phase: ((action.time / d) * m.beats) % 1, perSecond: m.beats / d, n: m.beats } : null;
  }

  advance(dt: number): void {
    const f = this.fade;
    if (f) {
      f.t += dt;
      const k = Math.min(1, f.t / f.dur), s = f.ease ? smooth(k) : k;
      f.next.setEffectiveWeight(f.weight * s);
      for (const o of this.outs) o.action.setEffectiveWeight(o.w0 * (1 - s));
      if (f.warp) {
        const common = f.warp.a + (f.warp.b - f.warp.a) * s;
        f.next.setEffectiveTimeScale((f.rate * common) / f.warp.b);
        f.prev.setEffectiveTimeScale((f.prevRate * common) / f.warp.a);
      }
      if (k >= 1) { for (const o of this.outs) o.action.stop(); this.outs = []; this.fade = null; f.next.setEffectiveTimeScale(f.rate); }
    }
    this.mixer.update(dt);
  }

  play(clip: THREE.AnimationClip, play: PlayOptions): void {
    const prev = this.action, opts = this.options, meta = this.meta.get(clip.name)!;
    let startAt = play.startAt, fade = play.fade, warp: Fade['warp'] = null;
    const pb = prev && prev.isRunning() ? this.beats(prev) : null, nb = meta.beats;
    if (opts.sync && pb && nb && play.loop && startAt === undefined) { // a gait starts on the beat the feet are in now
      const whole = Math.floor((prev!.time / prev!.getClip().duration) * nb) % nb;
      startAt = ((whole + pb.phase) / nb) * clip.duration;
      const nextRate = nb / clip.duration;
      if (Math.abs(nextRate - pb.perSecond) > 1e-6) warp = { a: pb.perSecond, b: nextRate };
    }
    if (opts.seam && prev && !prev.isRunning() && startAt === undefined) {
      const to = this.meta.get(prev.getClip().name)?.to;
      if (to && (to === clip.name || to === meta.from)) fade = 0;
    }
    const next = this.actionFor(clip);
    next.enabled = true;
    next.setLoop(play.loop ? THREE.LoopRepeat : THREE.LoopOnce, play.loop ? Infinity : 1);
    next.clampWhenFinished = !play.loop;
    const rate = play.rate ?? 1, weight = 1;
    next.setEffectiveTimeScale(rate);
    next.setEffectiveWeight(weight);
    next.reset();
    if (startAt !== undefined) next.time = startAt;
    next.play();
    if (opts.ease || warp) {
      if (prev && fade > 0) {
        const k = this.fade ? Math.min(1, this.fade.t / this.fade.dur) : 1, s = this.fade ? (this.fade.ease ? smooth(k) : k) : 1;
        this.outs = this.outs.map((o) => ({ action: o.action, w0: o.w0 * (1 - s) })).filter((o) => o.action !== next);
        this.outs.push({ action: prev, w0: prev.getEffectiveWeight() });
        next.setEffectiveWeight(0);
        this.fade = { prev, next, t: 0, dur: fade, ease: opts.ease, weight, rate, prevRate: prev.getEffectiveTimeScale(), warp };
      } else { this.stopOuts(); if (prev) prev.stop(); }
    } else {
      this.stopOuts();
      if (prev && fade > 0) prev.crossFadeTo(next, fade, false); else if (prev) prev.stop();
    }
    this.action = next;
  }

  private stopOuts(): void { for (const o of this.outs) o.action.stop(); this.outs = []; this.fade = null; }

  /** The clip's action, or its twin when the clip is the one playing now (so it can fade into itself). */
  private actionFor(clip: THREE.AnimationClip): THREE.AnimationAction {
    const main = this.mixer.clipAction(clip);
    if (main !== this.action) return main;
    let twin = this.twins.get(clip.name);
    if (!twin) { twin = clip.clone(); this.twins.set(clip.name, twin); }
    return this.mixer.clipAction(twin);
  }
}
