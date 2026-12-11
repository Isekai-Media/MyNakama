/** The streamer's Idle energy clock. Species numbers, monotonic dt, no wall clock or input-driven wake. */
export interface IdleSpec {
  lapSeconds: number;
  restSeconds: number;
  wakeEverySeconds: number;
  wakeSeconds: number;
  sleepPosture: string;
  sitPosture: string;
}
export interface IdlePreferences { lapSeconds?: number | null; restSeconds?: number | null }
export type IdlePhase = 'sleep' | 'sit' | 'lap' | 'event';
export function validateIdle(raw: unknown, at: string): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [`${at} must be an Idle cycle`];
  const r = raw as Record<string, unknown>, errors: string[] = [];
  for (const key of ['lapSeconds', 'restSeconds', 'wakeEverySeconds', 'wakeSeconds']) if (typeof r[key] !== 'number' || !Number.isFinite(r[key]) || (r[key] as number) <= 0) errors.push(`${at}.${key} must be > 0`);
  for (const key of ['sleepPosture', 'sitPosture']) if (typeof r[key] !== 'string' || !(r[key] as string).length) errors.push(`${at}.${key} must name a posture`);
  return errors;
}
export class IdleCycle {
  private prefs: IdlePreferences = {};
  private elapsed = 0;
  private lap = false;
  private reacting = false;
  constructor(readonly spec: IdleSpec) {}
  setPreferences(prefs: IdlePreferences): void { this.prefs = prefs; }
  finishLap(): void { this.elapsed = 0; this.lap = false; }
  get lapSeconds(): number { return this.prefs.lapSeconds ?? this.spec.lapSeconds; }
  get restSeconds(): number { return this.prefs.restSeconds ?? this.spec.restSeconds; }
  get phase(): IdlePhase {
    if (this.reacting) return 'event';
    if (this.lap) return 'lap';
    const wake = this.elapsed % (this.spec.wakeEverySeconds + this.spec.wakeSeconds);
    return wake >= this.spec.wakeEverySeconds ? 'sit' : 'sleep';
  }
  get secondsToNext(): number {
    if (this.reacting) return Infinity;
    if (this.lap) return Math.max(0, this.lapSeconds - this.elapsed);
    const wake = this.elapsed % (this.spec.wakeEverySeconds + this.spec.wakeSeconds);
    const toWake = wake >= this.spec.wakeEverySeconds ? this.spec.wakeEverySeconds + this.spec.wakeSeconds - wake : this.spec.wakeEverySeconds - wake;
    return Math.max(0, Math.min(this.restSeconds - this.elapsed, toWake));
  }
  update(dt: number, event: boolean): IdlePhase {
    if (event) { this.reacting = true; return 'event'; }
    if (this.reacting) { this.reacting = false; this.elapsed = 0; this.lap = false; return 'sleep'; }
    if (Number.isFinite(dt) && dt > 0) this.elapsed += dt;
    const duration = this.lap ? this.lapSeconds : this.restSeconds;
    if (this.elapsed >= duration) { this.lap = !this.lap; this.elapsed = 0; }
    return this.phase;
  }
}
