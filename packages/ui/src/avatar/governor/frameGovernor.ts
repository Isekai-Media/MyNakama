/**
 * The governor's first cut: render on demand, so an idle companion costs little. Pure.
 *
 * Every behaviour (the state machine's mode) declares its cost as data (`behaviour.governor.modes`):
 * - `full`: drawn every display frame (travel, flight, an alert's reaction: what must never stutter);
 * - `measured`: drawn just often enough that nothing on the companion moves more than `stepPx` on screen between two
 *   frames (so a slow rest loop reads exactly as smooth as at full rate), never below `idleFps` nor above
 *   `measuredMaxFps`.
 * A command, input or a camera change wakes it to full rate for `wakeSeconds`. Dormant (a fullscreen app has the
 * screen) draws nothing until woken. An unknown behaviour is drawn at full rate: never under-drawn.
 *
 * The governor's rest: idle draws (a measured behaviour, not awake) have a budget,
 * `budgetFps` over `budgetWindowSeconds`. Over it for a whole window, the stage sheds its `cherries` one by one, in
 * order (the extras that add motion of their own: the cursor-following gaze, the breath), never the clip itself; back
 * under it, or any wake, gives them back. Asleep, every cherry is shed (near zero: the sleep loop's own breath alone).
 *
 * Part 2 (E3):
 * - the even beat: under a frame cap, a measured behaviour checks on whole beats of the cap, the same number each time
 *   (resting: as few as keep it under restMaxFps and the budget; a fidget or an edge: under measuredMaxFps), and any
 *   change at all is drawn there (`drawThresholdPx`): a pose that changes is drawn on an even cadence, a still one draws
 *   nothing. Uncapped, the motion-led cadence is unchanged;
 * - waking ahead: `ahead(now, ms)` takes the director's time to its next behaviour (contract C4); inside
 *   `WAKE_AHEAD.leadMs` it is at full (capped) rate until `holdMs` past the transition's start, and further off a measured
 *   wait never sleeps past the lead. `hold` is the same full rate for a gaze move. Neither is a wake: the budget and the
 *   shed cherries are untouched (a wake gives them back; a lead or a hold is the companion's own motion).
 */
type FrameCost = 'full' | 'measured';

export interface GovernorSpec {
  /** The floor for a measured behaviour, frames per second. */
  idleFps: number;
  /** The ceiling for a measured behaviour, frames per second (above it, full rate is no dearer than worth it). */
  measuredMaxFps: number;
  /** The most anything may move on screen between two frames of a measured behaviour, stage pixels. */
  stepPx: number;
  /** How long a wake keeps it at full rate, seconds. */
  wakeSeconds: number;
  /** The state machine's modes and their cost. */
  modes: Record<string, FrameCost>;
  /** The idle draw budget, frames per second over `budgetWindowSeconds` (measured behaviours, not awake). */
  budgetFps: number;
  budgetWindowSeconds: number;
  /** What is shed first, in order, when the budget is exceeded (the stage's extras: 'gaze', 'breath'). */
  cherries: string[];
  /** The behaviours whose idle draws count against the budget: the resting ones (a posture edge or a fidget is the clip's own movement). */
  budgetModes: string[];
  /**
   * The ceiling for a resting behaviour (`budgetModes`), frames per second (idle cost round 2): it checks and draws no
   * more often than this, the old check cadence, however it breathes; a moved pixel is still the trigger.
   */
  restMaxFps: number;
}

export const GOVERNOR_DEFAULTS: Readonly<GovernorSpec> = Object.freeze({
  idleFps: 12,
  measuredMaxFps: 30,
  stepPx: 1,
  wakeSeconds: 2,
  budgetFps: 10,
  budgetWindowSeconds: 10,
  cherries: Object.freeze(['gaze', 'breath']) as unknown as string[],
  budgetModes: Object.freeze(['base', 'rest']) as unknown as string[],
  restMaxFps: 12,
  modes: Object.freeze({
    base: 'measured', rest: 'measured', fidget: 'measured', edge: 'measured',
    interrupt: 'full', walk: 'full', demo: 'full', takeoff: 'full', hover: 'full', fly: 'full', land: 'full',
  }) as Record<string, FrameCost>,
});

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Schema check of a `behaviour.governor` block (every field optional; the defaults fill the rest). */
export function validateGovernor(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.governor must be an object'];
  const errors: string[] = [];
  const at = 'behaviour.governor';
  for (const k of ['idleFps', 'measuredMaxFps', 'stepPx', 'wakeSeconds'] as const) {
    if (raw[k] !== undefined && !positive(raw[k])) errors.push(`${at}.${k} must be > 0`);
  }
  const idle = positive(raw.idleFps) ? raw.idleFps : GOVERNOR_DEFAULTS.idleFps;
  const max = positive(raw.measuredMaxFps) ? raw.measuredMaxFps : GOVERNOR_DEFAULTS.measuredMaxFps;
  if (idle > max) errors.push(`${at}.idleFps must not exceed measuredMaxFps (${max})`);
  for (const k of ['budgetFps', 'budgetWindowSeconds'] as const) if (raw[k] !== undefined && !positive(raw[k])) errors.push(`${at}.${k} must be > 0`);
  const restMax = raw.restMaxFps;
  if (restMax !== undefined && (!positive(restMax) || restMax > max)) errors.push(`${at}.restMaxFps must be > 0 and at most measuredMaxFps (${max})`);
  if (raw.budgetModes !== undefined && !(Array.isArray(raw.budgetModes) && raw.budgetModes.every((c) => typeof c === 'string'))) errors.push(`${at}.budgetModes must list behaviours`);
  if (raw.cherries !== undefined && !(Array.isArray(raw.cherries) && raw.cherries.every((c) => typeof c === 'string'))) errors.push(`${at}.cherries must list what is shed first, in order`);
  if (raw.modes !== undefined) {
    if (!isObj(raw.modes)) errors.push(`${at}.modes must map modes to full or measured`);
    else for (const [m, c] of Object.entries(raw.modes)) if (c !== 'full' && c !== 'measured') errors.push(`${at}.modes.${m} must be full or measured`);
  }
  return errors;
}

/** A species' block over the defaults (a refused block is the defaults). */
export function resolveGovernor(raw: unknown): GovernorSpec {
  const d = GOVERNOR_DEFAULTS;
  if (raw === undefined || validateGovernor(raw).length) return { ...d, cherries: [...d.cherries], budgetModes: [...d.budgetModes], modes: { ...d.modes } };
  const r = raw as Partial<GovernorSpec>;
  return {
    idleFps: r.idleFps ?? d.idleFps, measuredMaxFps: r.measuredMaxFps ?? d.measuredMaxFps, stepPx: r.stepPx ?? d.stepPx, wakeSeconds: r.wakeSeconds ?? d.wakeSeconds,
    budgetFps: r.budgetFps ?? d.budgetFps, budgetWindowSeconds: r.budgetWindowSeconds ?? d.budgetWindowSeconds, cherries: [...(r.cherries ?? d.cherries)], budgetModes: [...(r.budgetModes ?? d.budgetModes)], restMaxFps: r.restMaxFps ?? d.restMaxFps,
    modes: { ...d.modes, ...(r.modes ?? {}) },
  };
}

/** Under this share of the budget for a whole window, a shed cherry comes back. */
const GIVE_BACK = 0.6;

/**
 * Waking ahead of a scheduled transition (contract C4): inside `leadMs` of it the governor is at full (capped) rate (more
 * than the longest measured wait under a cap, 100 ms, so a check always lands inside it), and it holds full rate
 * `holdMs` past the transition's start, over a pivot's first frames (L-F2: they landed 2–3 output frames apart).
 */
export const WAKE_AHEAD = Object.freeze({ leadMs: 250, holdMs: 1000 });
/** Under a cap, any change at all on the companion is drawn on the beat (stage pixels); a still one (nothing moved) is not. */
export const MOVED_PX = 0.05;
/** A beat missed this long (asleep, dormant) starts a new grid from now; shorter, the next frame keeps the grid's phase. */
export const GRID_RESET_MS = 1000;

/** Is this a frame cap the engine takes (a positive number of frames per second; Infinity = no cap)? */
export const isFrameCap = (fps: number): boolean => typeof fps === 'number' && fps > 0 && !Number.isNaN(fps);

/**
 * The frame cap's beat (contract C1): when the frame after one that started at `now` is due, ms.
 * It keeps the beat's grid: the first beat after now, so a timer that fires a little late never drags the rate under
 * the cap (a 30 fps film of a 30 cap repeats no frame for it), and a frame more than an interval late comes on the next
 * beat (no catch-up burst) in the same phase (so a measured wait of whole beats stays even). Missed for GRID_RESET_MS or
 * more (asleep, dormant), a new grid starts from now. -Infinity: nothing is due (no cap). Pure.
 */
export function nextDue(dueAt: number, now: number, fps: number): number {
  if (!Number.isFinite(fps)) return -Infinity;
  const step = 1000 / fps;
  if (!Number.isFinite(dueAt) || now - dueAt >= GRID_RESET_MS) return now + step;
  const onBeat = dueAt + step;
  // A check that lands on a beat is that beat's frame: the next is one after it (the tolerance absorbs a 1/3 ms's float).
  return onBeat > now + 1e-6 ? onBeat : dueAt + (Math.floor((now - dueAt) / step + 1e-6) + 1) * step;
}

/** The wait, ms, until `dueAt`: rounded up to a whole millisecond (a timer truncates; a frame never comes early). */
export function waitUntil(dueAt: number, now: number): number {
  return dueAt === -Infinity ? 0 : Math.max(0, Math.ceil(dueAt - now));
}

export class FrameGovernor {
  private mode = '';
  private motion = 0;
  private awakeUntil = -Infinity;
  private dormant = false;
  /** The user's frame cap, frames per second (Infinity: none); every mode, full and awake included, is clamped to it. */
  private cap = Infinity;
  /** When the next frame is due on the cap's beat (-Infinity: nothing due). */
  private dueAt = -Infinity;
  /** Full rate (a lead, a hold) until then, ms; unlike a wake it gives no cherry back. */
  private holdUntil = -Infinity;
  /** A scheduled transition's lead starts then (a measured wait never sleeps past it), ms; Infinity: none. */
  private leadAt = Infinity;

  constructor(private readonly spec: GovernorSpec) {}

  /** What the last drawn frame showed: the behaviour, and how fast anything on the companion moved on screen. */
  frame(now: number, s: { mode: string; motionPxPerSecond: number }): void {
    this.mode = s.mode;
    this.motion = Math.max(0, s.motionPxPerSecond);
    this.dueAt = nextDue(this.dueAt, now, this.cap);
  }

  /** The user's frame cap (the app owns the choice; the engine takes a number). False, changing nothing, when it is not a
   *  positive number; Infinity lifts it. */
  setFrameCap(fps: number): boolean {
    if (!isFrameCap(fps)) return false;
    this.cap = fps;
    return true;
  }
  get frameCap(): number { return this.cap; }

  /** Does every check draw (awake, or a full-cost behaviour)? Under a cap this still holds: each capped check draws. */
  fullRate(now: number): boolean {
    return !this.dormant && (now < this.awakeUntil || now < this.holdUntil || (this.spec.modes[this.mode] ?? 'full') === 'full');
  }

  /**
   * The director's time to its next behaviour (contract C4 `msUntilNextBehaviour`), each update; null: nothing scheduled.
   * Inside WAKE_AHEAD.leadMs: full rate until holdMs past its start. Further off: the lead's start bounds a measured wait.
   */
  ahead(now: number, ms: number | null): void {
    if (ms === null || Number.isNaN(ms) || ms === Infinity) { this.leadAt = Infinity; return; }
    const until = Math.max(0, ms);
    if (until <= WAKE_AHEAD.leadMs) { this.hold(now, until + WAKE_AHEAD.holdMs); this.leadAt = Infinity; return; }
    this.leadAt = now + until - WAKE_AHEAD.leadMs;
  }

  /** Full rate for `ms` (a gaze move, a lead): the companion's own motion, so no cherry comes back and no draw is idle. */
  hold(now: number, ms: number): void { this.holdUntil = Math.max(this.holdUntil, now + ms); }

  /** What moved on the companion is worth a frame, stage pixels: any change under a cap (drawn on the beat); a step uncapped. */
  get drawThresholdPx(): number { return Number.isFinite(this.cap) ? MOVED_PX : this.spec.stepPx; }

  /** A command, input or a camera change: full rate for `wakeSeconds` (and every cherry back). */
  wake(now: number): void { this.awakeUntil = now + this.spec.wakeSeconds * 1000; this.level = 0; this.levelSince = now; this.draws = []; }

  /** A frame was drawn: an idle one (a measured behaviour, not awake) counts against the budget. */
  drawn(now: number): void {
    if (now < this.awakeUntil || now < this.holdUntil || (this.spec.modes[this.mode] ?? 'full') !== 'measured' || !this.spec.budgetModes.includes(this.mode)) return;
    this.draws.push(now);
  }
  /** Asleep (the sleep posture): every cherry is shed. */
  setAsleep(on: boolean): void { this.asleep = on; }

  /** The cherries shed now, in order (the budget: over it for a whole window sheds the next; under it gives one back). */
  shed(now: number): string[] {
    const c = this.spec.cherries;
    if (this.asleep) return [...c];
    if (now < this.awakeUntil) return [];
    const win = this.spec.budgetWindowSeconds * 1000;
    while (this.draws.length && this.draws[0]! < now - win) this.draws.shift();
    if (now - this.levelSince >= win) {
      const rate = this.draws.length / this.spec.budgetWindowSeconds;
      // Over by more than one frame: the even beat draws at exactly the budget, and a closed window can hold one more.
      if (this.draws.length > this.spec.budgetFps * this.spec.budgetWindowSeconds + 1 && this.level < c.length) { this.level++; this.levelSince = now; this.draws = []; }
      else if (rate < this.spec.budgetFps * GIVE_BACK && this.level > 0) { this.level--; this.levelSince = now; this.draws = []; }
    }
    return c.slice(0, this.level);
  }

  private draws: number[] = [];
  private level = 0;
  private levelSince = 0;
  private asleep = false;

  setDormant(d: boolean): void { this.dormant = d; }
  /** The step that makes a frame worth drawing in a measured behaviour, stage pixels. */
  get stepPx(): number { return this.spec.stepPx; }
  get isDormant(): boolean { return this.dormant; }

  /** A resting rate set while it runs (a v2 companion's pace, stage/v2Still.ts); null: the spec's own. */
  private restOverride: number | null = null;
  /** The rate a resting behaviour is checked at from now, frames per second; null gives it back to the spec. False,
   *  changing nothing, when it is not a positive, finite number. The frame cap still bounds it. */
  setRestFps(fps: number | null): boolean {
    if (fps !== null && !(typeof fps === 'number' && Number.isFinite(fps) && fps > 0)) return false;
    this.restOverride = fps;
    return true;
  }
  /** The spec's ceiling for a resting behaviour, frames per second: the rate a body's rest is judged against. */
  get restMaxFps(): number { return this.spec.restMaxFps; }
  /** The ceiling of a measured behaviour that is not resting, frames per second. */
  get measuredMaxFps(): number { return this.spec.measuredMaxFps; }

  /** Milliseconds to wait before the next frame: 0 = the next display frame; Infinity = not until woken. The cap is a
   *  floor on every wait (a full-rate behaviour waits out what is left of it; a measured one keeps its slower cadence). */
  delayMs(now: number): number {
    if (this.dormant) return Infinity;
    const capped = Number.isFinite(this.cap) ? waitUntil(this.dueAt, now) : 0;
    if (this.fullRate(now)) return capped;
    const resting = this.spec.budgetModes.includes(this.mode);
    const ceiling = resting ? this.spec.restMaxFps : this.spec.measuredMaxFps;
    let wait: number;
    if (Number.isFinite(this.cap)) {
      // The even beat: whole beats of the cap, the same number every time (resting: under the budget too).
      const most = resting ? this.restOverride ?? Math.min(ceiling, this.spec.budgetFps) : ceiling;
      const beats = Math.max(1, Math.ceil(this.cap / most - 1e-9));
      wait = waitUntil(this.dueAt + (beats - 1) * (1000 / this.cap), now);
    } else if (resting && this.restOverride !== null) {
      wait = 1000 / this.restOverride;
    } else {
      wait = 1000 / Math.min(ceiling, Math.max(Math.min(this.spec.idleFps, ceiling), this.motion / this.spec.stepPx));
    }
    return Number.isFinite(this.leadAt) ? Math.min(wait, Math.max(capped, Math.ceil(this.leadAt - now))) : wait;
  }
}
