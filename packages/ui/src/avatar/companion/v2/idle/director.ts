/**
 * THE LIFE DIRECTOR (Idle energy): three layers on one spot, ported from the authoring pipeline's mind.js `lifeNext`,
 * not redesigned.
 *   layer 1  always alive, no clip: the body's own (layer.ts; `life: true` on what it is handed)
 *   layer 2  a fidget every `fidgetEvery` seconds, from the acts of the posture it is in
 *   layer 3  a gag every `gagEvery` seconds: rare, so it is a surprise
 * Nothing comes twice inside `noRepeat` acts, and no clip follows itself. While it speaks or is spoken to its clocks
 * stand still and nothing starts. Its own dice (the authoring pipeline's generator on the table's seed), so no other dice are disturbed.
 * Differences forced by Nakama: the clock is stepped each frame (`step`), not by the time between two asks, and the
 * acts offered are only those whose every clip the body has and can reach by its roads (`can`).
 */
import type { IdleAct, IdleDirectorData, Posture } from './table.ts';

/** What the body is handed next. Nothing here travels. */
export type LifeIntent =
  | { do: 'quiet'; posture: Posture; seconds: number; look: 'viewer' | null }
  | { do: 'act'; layer: 'fidget' | 'gag'; act: string; clips: string[]; blink?: number[] };

export type Attend = 'speaking' | 'listening' | null;

/** The authoring pipeline's generator (mind.js `lrnd`): a 32 bit LCG on the seed. */
export function seededDice(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

export class IdleDirector {
  /** The director's clock, seconds (it stands still while it speaks or is spoken to). */
  t = 0;
  fidgetAt = 0;
  gagAt = 0;
  postureAt = 0;
  quietUntil = 0;
  posture: Posture = 'stand';
  recent: string[] = [];
  lastClip: string | null = null;
  speaking: Attend = null;
  readonly n = { fidget: 0, gag: 0, posture: 0 };
  readonly log: { t: number; layer: 'fidget' | 'gag'; act: string }[] = [];
  /** What it plans now, in a few words (the authoring pipeline's `S.plan`). */
  plan = 'idle: stays put';
  private readonly fidgets: IdleAct[];
  private readonly gags: IdleAct[];

  /**
   * `rnd`: its own dice (absent: the authoring pipeline's generator on the table's seed). `can(act)`: the body can play every clip of it
   * from where its posture's loop is (absent: all can).
   */
  constructor(private readonly LF: IdleDirectorData, private readonly rnd: () => number = seededDice(LF.seed), can: (a: IdleAct) => boolean = () => true) {
    this.fidgets = LF.fidgets.filter(can);
    this.gags = LF.gags.filter(can);
  }

  private pick(a: number, b: number): number { return a + this.rnd() * (b - a); }
  private choose(w: Record<string, number>): string {
    const e = Object.entries(w).filter(([, x]) => x > 0);
    let r = this.rnd() * e.reduce((t, [, x]) => t + x, 0);
    for (const [n, x] of e) if ((r -= x) <= 0) return n;
    return e[e.length - 1]![0];
  }

  /** Idle begins (the authoring pipeline's `lifeStart`): the clocks are set from now, standing. */
  start(): void {
    const LF = this.LF;
    this.fidgetAt = this.t + this.pick(...LF.fidgetEvery) * 0.5;
    this.gagAt = this.t + this.pick(...(LF.gagFirst ?? LF.gagEvery));
    this.postureAt = this.t + this.pick(...LF.posture.stay);
    this.quietUntil = 0;
    this.posture = 'stand';
  }

  /** The clock: it runs only while nobody speaks. */
  step(dt: number): void { if (!this.speaking) this.t += dt; }

  /**
   * It is speaking or being spoken to, or neither (the authoring pipeline's `attend`). While set no act starts and the clocks stand
   * still; when it clears, a few seconds pass before the next act. An act already playing is played out.
   */
  attend(v: Attend): void {
    v = v || null;
    if (!!v === !!this.speaking) { this.speaking = v; return; }
    this.speaking = v;
    if (!v) this.quietUntil = this.t + this.pick(...this.LF.afterSpeech);
  }

  private quiet(seconds: number, look: 'viewer' | null = null): LifeIntent { return { do: 'quiet', posture: this.posture, seconds, look }; }

  private pickAct(layer: 'fidget' | 'gag'): IdleAct | null {
    const LF = this.LF;
    const all = (layer === 'gag' ? this.gags : this.fidgets).filter((a) => (layer === 'gag' || a.hub === this.posture) && a.clips[0] !== this.lastClip);
    for (let n = LF.noRepeat; n >= 1; n--) {
      const ok = all.filter((a) => !this.recent.slice(-n).includes(a.id));
      if (!ok.length) continue;
      const id = this.choose(Object.fromEntries(ok.map((a) => [a.id, (a.w ?? 1) * (a.hub === this.posture ? 1 : LF.otherPosture)])));
      return ok.find((a) => a.id === id) ?? null;
    }
    return null;
  }

  /** What comes next (the authoring pipeline's `lifeNext`). */
  next(): LifeIntent {
    const LF = this.LF;
    if (this.speaking) { this.plan = this.speaking === 'speaking' ? 'idle: it is speaking' : 'idle: it listens'; return this.quiet(LF.attend, 'viewer'); }
    const gap = () => this.pick(...LF.gap);
    if (this.t < this.quietUntil) { this.plan = 'idle: stays put'; return this.quiet(Math.max(0.3, Math.min(gap(), this.quietUntil - this.t))); }
    const layer = this.t >= this.gagAt ? 'gag' : this.t >= this.fidgetAt ? 'fidget' : null;
    if (layer) {
      const a = this.pickAct(layer);
      if (a) {
        if (layer === 'gag') { this.gagAt = this.t + this.pick(...LF.gagEvery); this.fidgetAt = Math.max(this.fidgetAt, this.t + LF.afterGag); } else this.fidgetAt = this.t + this.pick(...LF.fidgetEvery);
        this.recent.push(a.id); if (this.recent.length > 12) this.recent.shift();
        this.lastClip = a.clips[a.clips.length - 1]!;
        if (a.hub !== this.posture) { this.posture = a.hub; this.postureAt = this.t + this.pick(...LF.posture.stay); } // a gag made sitting leaves it sitting
        this.n[layer]++;
        this.log.push({ t: +this.t.toFixed(1), layer, act: a.id }); if (this.log.length > 600) this.log.shift();
        this.plan = `idle: ${layer}, ${a.id}`;
        return { do: 'act', layer, act: a.id, clips: [...a.clips], ...(a.blink ? { blink: [...a.blink] } : {}) };
      }
      if (layer === 'gag') this.gagAt = this.t + 5; else this.fidgetAt = this.t + 5;
    }
    if (this.t >= this.postureAt) { // it settles another way for a while: stand, sit or lie
      const w: Record<string, number> = { ...LF.posture.weights }; delete w[this.posture];
      this.posture = this.choose(w) as Posture; this.postureAt = this.t + this.pick(...LF.posture.stay); this.n.posture++;
      this.fidgetAt = Math.max(this.fidgetAt, this.t + LF.afterPosture); this.plan = `idle: settles, ${this.posture}`;
      return this.quiet(gap());
    }
    this.plan = 'idle: stays put';
    return this.quiet(Math.max(0.3, Math.min(gap(), Math.min(this.gagAt, this.fidgetAt, this.postureAt) - this.t)));
  }
}
