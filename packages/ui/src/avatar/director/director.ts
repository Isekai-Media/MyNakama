/**
 * The director: a mind for the day, pure and on a slow tick (`tickSeconds`, never per frame, so
 * the idle frame cap holds). It reads free signals (input, the clock, the world) and decides:
 * - the mood: the daily rhythm by the hour (a script's step may set it while the script plays);
 * - awake while input is live, with now and then a visit to the spot its mood likes; at dawn, once a day, the lookout
 *   facing the morning light;
 * - no input for a while: it settles (the life off); for long: it naps at the nap spot and sleeps (sooner at a sleepy
 *   hour); input wakes it at once;
 * - the choreographer's scripts: each step's intent at its time; the small life stays on, and a posture step holds its
 *   posture until the next step or for its hold (the energy scales the holds: `setHoldScale`);
 * - the world's first snow: one look around.
 * It returns actions; the stage applies them (stage/stageHost.ts). The V1 ground scenario (sleep, wake, stand, walk with
 * turns, fidgets, settle, sleep) is what this rhythm does with a companion's life; nothing is hand-sequenced.
 */
import type { DirectorSpec, IntentAction, SpotKind } from './directorSpec.ts';
import { validateScript } from './script.ts';
import type { BehaviourMood, BehaviourScript, BehaviourStep } from '@nakama/contracts/agents';

export type Action =
  | { kind: 'life'; on: boolean }
  | { kind: 'posture'; to: string }
  | { kind: 'clip'; clip: string }
  | { kind: 'walk' }
  | { kind: 'spot'; spot: SpotKind; facing?: number; settle?: string }
  /** Play with the ball (a push: the stage's ball play). */
  | { kind: 'ball' }
  /** Settle where it stands into a posture that needs a place (a ledge it offers); `fallback` if it cannot. */
  | { kind: 'place'; posture: string; fallback: string | null }
  /** Keep the life from drifting into this posture by its own draw (null: no longer). */
  | { kind: 'avoid'; posture: string | null }
  /** A script's step holds this posture for `seconds`: the life stays on but does not leave it (null: the hold ends). */
  | { kind: 'hold'; posture: string | null; seconds: number };

/** What the director needs to know of the companion and its world, each tick. */
export interface CompanionView {
  idle: boolean; posture: string; navigating: boolean; spots: SpotKind[];
  /** The postures that need a place it could take where it stands (an edge to sit on, a top to perch on). */
  ledges: string[];
  /** A ball at rest within reach; absent: none. */
  ball?: boolean;
}

export type Phase = 'awake' | 'resting' | 'asleep' | 'script';

export class Director {
  private lastInput = -Infinity;
  private state: Phase = 'awake';
  private currentMood: BehaviourMood = 'calm';
  private nextVisit: number | null = null;
  private dawnDay = -1;
  /** Local days seen (the hour went back past midnight) and the last hour, for the once-a-day dawn visit. */
  private day = 0;
  private lastHour = -1;
  private snowSeen = false;
  private lookPending = false;
  /** The posture the life was last told to avoid (undefined: never told). */
  private avoiding: string | null | undefined = undefined;
  /** A script under way: its steps, when it began, the next step, when its last hold ends, the mood its steps set, and its hold scale. */
  private playing: { steps: BehaviourStep[]; start: number; next: number; end: number; scale: number; mood?: BehaviourMood } | null = null;
  /** The last tick's time (null: never ticked): the clock `msUntilNextBehaviour` counts from. */
  private lastTick: number | null = null;
  /** What a script's holds are multiplied by (an energy's `scriptHoldScale`; 1: as written). */
  private holdScale = 1;

  constructor(private readonly spec: DirectorSpec, private readonly random: () => number = Math.random) {}

  get mood(): BehaviourMood { return this.currentMood; }

  /** An energy's spot-visit cadence (null: the spec's own); the next visit is drawn again from it. */
  setVisitEvery(range: [number, number] | null): void { this.visitEvery = range; this.nextVisit = null; }
  private visitEvery: [number, number] | null = null;
  /** An energy's scale on a script's holds (1: as written); a script started after takes it. */
  setHoldScale(k: number): void { this.holdScale = Number.isFinite(k) && k > 0 ? k : 1; }
  /** An energy's own meaning of some intents, over the spec's (null: the spec's own); every intent acted from now on. */
  setIntents(over: Partial<Record<keyof DirectorSpec['intents'], IntentAction>> | null): void { this.intentsOver = over ?? {}; }
  private intentsOver: Partial<Record<keyof DirectorSpec['intents'], IntentAction>> = {};
  get phase(): Phase { return this.state; }

  /** What kind of app is in front (the app's presence); a calm kind holds its visits and walks. Null: unknown. */
  foreground(kind: string | null): void { this.fg = kind; }
  private fg: string | null = null;
  private get calm(): boolean { return this.fg !== null && (this.spec.calmForeground ?? []).includes(this.fg); }

  /** Input (the mouse on the companion, a keystroke rhythm, a command): it keeps it awake. */
  input(nowMs: number): void { this.lastInput = Math.max(this.lastInput, nowMs); }

  /** A choreographer's script: validated, then played from the next tick. Returns the reasons when refused. */
  script(raw: unknown, nowMs: number): string[] {
    const errors = validateScript(raw);
    if (errors.length) return errors;
    const s = raw as BehaviourScript;
    const last = s.steps[s.steps.length - 1]!, scale = this.holdScale;
    this.playing = { steps: s.steps, start: nowMs, next: 0, end: nowMs + (last.atSeconds + (last.holdSeconds ?? 0) * scale) * 1000, scale };
    return [];
  }

  /**
   * Milliseconds from its last tick to its next scheduled transition (a script's next step or its end, the
   * next visit, the settle, the sleep); null before its first tick or with nothing scheduled (asleep). The governor wakes
   * ahead of it. The conductor's own answer is aligned to the tick that will act.
   */
  msUntilNextBehaviour(): number | null {
    const due = this.nextDueMs();
    return due === null || this.lastTick === null ? null : Math.max(0, due - this.lastTick);
  }

  /** When the playing script's next step is due (ms, the tick's clock); null: no script, or its steps are all acted. */
  nextStepDueMs(): number | null {
    const p = this.playing;
    return this.lastTick !== null && p && p.next < p.steps.length ? p.start + p.steps[p.next]!.atSeconds * 1000 : null;
  }

  /** When its next scheduled transition is due (ms, the tick's clock); null: none, or never ticked. */
  nextDueMs(): number | null {
    if (this.lastTick === null) return null;
    const p = this.playing;
    if (p) return p.next < p.steps.length ? p.start + p.steps[p.next]!.atSeconds * 1000 : p.end;
    if (this.state === 'asleep') return null;
    const s = this.spec, f = this.currentMood === 'sleepy' ? s.sleepyFactor : 1;
    if (this.state === 'resting') return this.lastInput + s.sleepAfterSeconds * f * 1000;
    if (this.lookPending) return this.lastTick;
    const settle = this.lastInput + s.restAfterSeconds * f * 1000;
    return this.nextVisit !== null && !this.calm ? Math.min(settle, this.nextVisit) : settle;
  }

  /** The world's ground style (a switch of world): the first snow brings one look around. */
  world(style: string): void {
    if (style === 'snow' && !this.snowSeen) { this.snowSeen = true; this.lookPending = true; }
  }

  tick(nowMs: number, hour: number, v: CompanionView): Action[] {
    const out: Action[] = [];
    const s = this.spec;
    this.currentMood = rhythmAt(s, hour);
    if (hour < this.lastHour) this.day++;
    this.lastHour = hour;
    // Just placed: its idle clock starts now, never "idle since forever" (no input yet is not hours of quiet).
    if (this.lastTick === null && this.lastInput === -Infinity) this.lastInput = nowMs;
    this.lastTick = nowMs;
    if (this.playing) return this.playScript(nowMs, out);
    const sleepy = this.currentMood === 'sleepy';
    const idleFor = (nowMs - this.lastInput) / 1000;
    const rest = s.restAfterSeconds * (sleepy ? s.sleepyFactor : 1), sleep = s.sleepAfterSeconds * (sleepy ? s.sleepyFactor : 1);
    if (idleFor < rest) {
      // Awake while input is live: the life may sit or lie, never drift into sleep by its own draw.
      const sleepPosture = this.meaning('sleep').posture ?? null;
      if (this.avoiding !== sleepPosture) { this.avoiding = sleepPosture; out.push({ kind: 'avoid', posture: sleepPosture }); }
      if (this.state !== 'awake') {
        // Already in the posture it wakes to (it settled standing): no directive, which would hold the life to the seam.
        const wake = this.meaning('wake').posture;
        if (wake === undefined || v.posture !== wake) this.intent('wake', out);
        out.push({ kind: 'life', on: true }); this.state = 'awake'; this.nextVisit = null; return out;
      }
      // Always awake while input is live: a doze it was already in (before input came) is woken.
      if (sleepPosture && v.posture === sleepPosture && v.idle) { this.intent('wake', out); return out; }
      if (this.lookPending && v.idle) { this.lookPending = false; this.intent('look_around', out); return out; }
      const day = this.day;
      if (hour >= s.dawnHours[0] && hour < s.dawnHours[1] && this.dawnDay !== day && v.spots.includes('lookout') && v.idle && !v.navigating) {
        this.dawnDay = day;
        out.push({ kind: 'spot', spot: 'lookout', facing: s.dawnFacing, ...(s.lookoutPerch ? { settle: 'perch' } : {}) });
        return out;
      }
      const every = this.visitEvery ?? s.visitEverySeconds;
      if (this.nextVisit === null) this.nextVisit = nowMs + this.draw(every) * 1000;
      if (nowMs >= this.nextVisit && v.idle && !v.navigating && !this.calm) {
        this.nextVisit = nowMs + this.draw(every) * 1000;
        const bp = s.ballPlay;
        if (this.currentMood === 'playful' && v.ball && bp.weight > 0 && this.random() < bp.weight / (bp.weight + 1)) { out.push({ kind: 'ball' }); return out; }
        const spot = s.moodSpots[this.currentMood];
        if (v.spots.includes(spot)) out.push({ kind: 'spot', spot, ...(spot === 'lookout' && s.lookoutPerch ? { settle: 'perch' } : {}) });
        else if (spot === 'play') this.intent('play', out);
      }
      return out;
    }
    if (idleFor < sleep) {
      if (this.state === 'awake') { out.push({ kind: 'life', on: false }); this.unavoid(out); this.settle(v, out); this.state = 'resting'; }
      return out;
    }
    if (this.state !== 'asleep') {
      if (this.state === 'awake') out.push({ kind: 'life', on: false });
      this.unavoid(out);
      if (v.spots.includes('nap')) out.push({ kind: 'spot', spot: 'nap' });
      this.intent('sleep', out);
      this.state = 'asleep';
    }
    return out;
  }

  private playScript(nowMs: number, out: Action[]): Action[] {
    const p = this.playing!;
    // The small life stays on through a script (a held posture is not a frozen one).
    if (p.next === 0 && this.state !== 'script') { out.push({ kind: 'life', on: true }); this.state = 'script'; }
    while (p.next < p.steps.length && nowMs >= p.start + p.steps[p.next]!.atSeconds * 1000) {
      const step = p.steps[p.next]!, after = p.steps[p.next + 1];
      p.next++;
      if (step.mood) p.mood = step.mood;
      // A posture step holds its posture: for its hold (scaled), else until the next step.
      const posture = this.meaning(step.intent).posture;
      const hold = step.holdSeconds !== undefined ? step.holdSeconds * p.scale : after ? after.atSeconds - step.atSeconds : 0;
      // Late by more than a tick (the director was not ticking: the studio held the companion), a step acts only inside
      // its window, holding what is left of it; one whose window has passed never acts (so an overdue step never
      // replaces what the director has chosen since, such as a rest pick's stand).
      const late = (nowMs - (p.start + step.atSeconds * 1000)) / 1000;
      const left = late > this.spec.tickSeconds ? hold - late : hold;
      if (hold > 0 && left <= 0) continue;
      if (posture && left > 0) out.push({ kind: 'hold', posture, seconds: left });
      this.intent(step.intent, out);
    }
    if (p.mood) this.currentMood = p.mood; // the script's mood holds while it plays
    if (p.next >= p.steps.length && nowMs >= p.end) {
      this.playing = null;
      out.push({ kind: 'hold', posture: null, seconds: 0 });
      out.push({ kind: 'life', on: true });
      this.state = 'awake';
      this.lastInput = Math.max(this.lastInput, nowMs - 1); // a script ends awake; the idle clock starts again from here
    }
    return out;
  }

  /** The settle: near a ledge, sometimes a posture it offers (by the data's weights); otherwise the settle intent. */
  private settle(v: CompanionView, out: Action[]): void {
    const w = this.spec.ledges;
    const pool = w ? v.ledges.filter((p) => (w[p] ?? 0) > 0).map((p) => ({ p, w: w[p]! })) : [];
    if (pool.length) {
      const total = pool.reduce((a, x) => a + x.w, 0) + (w!.settle ?? 1);
      let roll = this.random() * total;
      for (const x of pool) {
        roll -= x.w;
        if (roll < 0) { out.push({ kind: 'place', posture: x.p, fallback: this.meaning('settle').posture ?? null }); return; }
      }
    }
    this.intent('settle', out);
  }

  private unavoid(out: Action[]): void {
    if (this.avoiding) { this.avoiding = null; out.push({ kind: 'avoid', posture: null }); }
  }

  /** What an intent means now: the energy's own meaning, else the spec's. */
  private meaning(name: keyof DirectorSpec['intents']): IntentAction { return this.intentsOver[name] ?? this.spec.intents[name]; }

  private intent(name: keyof DirectorSpec['intents'], out: Action[]): void {
    const a = this.meaning(name);
    if (a.clip) out.push({ kind: 'clip', clip: typeof a.clip === 'string' ? a.clip : a.clip[Math.floor(this.random() * a.clip.length)]! });
    else if (a.posture) out.push({ kind: 'posture', to: a.posture });
    else if (a.walk) out.push({ kind: 'walk' });
    else if (a.life !== undefined) out.push({ kind: 'life', on: a.life });
  }

  private draw([lo, hi]: [number, number]): number { return lo + (hi - lo) * this.random(); }
}

/** The rhythm's mood at an hour (0..24). */
function rhythmAt(s: DirectorSpec, hour: number): BehaviourMood {
  let mood = s.rhythm[0]!.mood;
  for (const r of s.rhythm) if (hour >= r.fromHour) mood = r.mood;
  return mood;
}
