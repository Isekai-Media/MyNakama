/**
 * Animator: the companion's one mixer. It turns each `Play` the machine decides into mixer actions: the loop mode, the
 * drawn speed and weight (VARIATION.md), the start time, and the crossfade from the clip playing now. A fade of 0 is a
 * cut. A clip asked to play while it is already playing crossfades into a cloned twin of itself. It also sets the
 * playing clip's rate (the eased base and hover loops) and advances the mixer.
 * It decides nothing: which clip, when and with what fade is the machine's (machine.ts); where the body is, the actor's.
 */
import * as THREE from 'three';
import type { Play } from './machine.ts';

/** The speed and amplitude a clip drew for this play (1 and 1 when it is not varied). */
interface Drawn { speed: number; amplitude: number }

export class Animator {
  private action: THREE.AnimationAction | null = null;
  private readonly twins = new Map<string, THREE.AnimationClip>();

  constructor(private readonly mixer: THREE.AnimationMixer) {}

  /** The name of the clip playing now (a twin carries its clip's name); null before the first play. */
  get clipName(): string | null { return this.action?.getClip().name ?? null; }

  /** The playing clip's rate now (1 before the first play). */
  get rate(): number { return this.action?.getEffectiveTimeScale() ?? 1; }

  /** Set the playing clip's rate (no-op before the first play). */
  setRate(rate: number): void { this.action?.setEffectiveTimeScale(rate); }

  /** Advance the mixer by `dt` seconds (0 poses the current frame). */
  advance(dt: number): void { this.mixer.update(dt); }

  /** Start `clip` as `play` says, blending from the clip playing now. */
  play(clip: THREE.AnimationClip, play: Pick<Play, 'fade' | 'loop' | 'rate' | 'startAt'>, drawn: Drawn): void {
    const prev = this.action;
    const next = this.actionFor(clip);
    next.enabled = true;
    next.setLoop(play.loop ? THREE.LoopRepeat : THREE.LoopOnce, play.loop ? Infinity : 1);
    next.clampWhenFinished = !play.loop;
    // An authored rate (a maneuver's recorded clock) overrides the draw and plays at full weight. The mixer normalises
    // weights, so an amplitude above 1 plays at 1.
    next.setEffectiveTimeScale(play.rate ?? drawn.speed);
    next.setEffectiveWeight(play.rate === undefined ? Math.min(1, drawn.amplitude) : 1);
    next.reset();
    if (play.startAt !== undefined) next.time = play.startAt;
    next.play();
    if (prev && play.fade > 0) prev.crossFadeTo(next, play.fade, false);
    else if (prev) prev.stop();
    this.action = next;
  }

  /** A clip's action; when it is the one playing now, its twin (a cloned clip), so it can crossfade into itself. */
  private actionFor(clip: THREE.AnimationClip): THREE.AnimationAction {
    const main = this.mixer.clipAction(clip);
    if (main !== this.action) return main;
    let twin = this.twins.get(clip.name);
    if (!twin) { twin = clip.clone(); this.twins.set(clip.name, twin); }
    return this.mixer.clipAction(twin);
  }
}
