/** Mechanical air limits after TurnLayer's measured ease. No placement, timers or rendering here. */
import { ENERGIES, TEST_ENERGIES, type MotionEnergy } from '../../director/directorSpec.ts';

const DEG = Math.PI / 180;
const SUBSTEP = 1 / 240;
const MAX_STEP = 0.25;
const EPSILON = 1e-12;
const REVOLUTION = 2 * Math.PI;

interface AxisLimits { maxRateDegPerSecond: number; maxAccelDegPerSecond2: number }
interface PitchLimits extends AxisLimits { maxClimbDeg: number; maxDiveDeg: number }
interface RollCommand { enabled: boolean; maxTurns: 1 }
export interface AirProfile {
  enabled: boolean;
  yaw: AxisLimits;
  pitch: PitchLimits;
  roll: AxisLimits;
  rollCommand: RollCommand;
}
interface AirProfileInput {
  enabled?: boolean;
  yaw?: Partial<AxisLimits>;
  pitch?: Partial<PitchLimits>;
  roll?: Partial<AxisLimits>;
  rollCommand?: Partial<RollCommand>;
}
export interface AirSpec extends AirProfileInput {
  version: 1;
  enabled: boolean;
  clips?: { fast: string; fallback: string };
  energies?: Partial<Record<MotionEnergy, AirProfileInput>>;
}

const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const ENERGY_KEYS: readonly string[] = [...ENERGIES, ...TEST_ENERGIES];
const RATE_KEYS = ['maxRateDegPerSecond', 'maxAccelDegPerSecond2'];
const PITCH_KEYS = [...RATE_KEYS, 'maxClimbDeg', 'maxDiveDeg'];

function merged(base: AirProfileInput, override?: AirProfileInput): AirProfileInput {
  return {
    enabled: override?.enabled ?? base.enabled,
    yaw: { ...base.yaw, ...override?.yaw }, pitch: { ...base.pitch, ...override?.pitch }, roll: { ...base.roll, ...override?.roll },
    rollCommand: { enabled: false, maxTurns: 1, ...base.rollCommand, ...override?.rollCommand },
  };
}

/** Reject malformed declarations even while disabled; complete limits are required for each enabled profile. */
export function validateAir(raw: unknown): string[] {
  if (!object(raw)) return ['behaviour.air must be an object'];
  const errors: string[] = [];
  const check = (ok: boolean, at: string, message: string) => { if (!ok) errors.push(`${at} ${message}`); };
  const profile = (p: unknown, at: string, complete = false) => {
    if (!object(p)) { errors.push(`${at} must be an object`); return; }
    check(p.enabled === undefined || typeof p.enabled === 'boolean', `${at}.enabled`, 'must be boolean');
    for (const axis of ['yaw', 'pitch', 'roll'] as const) {
      const data = p[axis], keys = axis === 'pitch' ? PITCH_KEYS : RATE_KEYS;
      if (data === undefined && !complete) continue;
      if (!object(data)) { errors.push(`${at}.${axis} needs limits`); continue; }
      check(Object.keys(data).every((key) => keys.includes(key)), `${at}.${axis}`, 'has an unknown limit');
      for (const key of keys) {
        const value = data[key];
        if (value === undefined && !complete) continue;
        const cap = key === 'maxClimbDeg' || key === 'maxDiveDeg';
        check(positive(value) && (!cap || value < 90), `${at}.${axis}.${key}`, cap ? 'must be in (0, 90)' : 'must be finite and > 0');
      }
    }
    if (p.rollCommand !== undefined) {
      const c = p.rollCommand;
      check(object(c) && Object.keys(c).every((k) => k === 'enabled' || k === 'maxTurns')
        && (c.enabled === undefined || typeof c.enabled === 'boolean') && (c.maxTurns === undefined || c.maxTurns === 1),
      `${at}.rollCommand`, 'takes enabled boolean and maxTurns 1');
    }
  };
  check(raw.version === 1, 'behaviour.air.version', 'must be 1');
  check(typeof raw.enabled === 'boolean', 'behaviour.air.enabled', 'must be boolean');
  const profileKeys = ['enabled', 'yaw', 'pitch', 'roll', 'rollCommand'];
  check(Object.keys(raw).every((key) => [...profileKeys, 'version', 'clips', 'energies'].includes(key)), 'behaviour.air', 'has an unknown field');
  profile(raw, 'behaviour.air');
  const clips = raw.clips;
  if (clips !== undefined) check(object(clips) && Object.keys(clips).every((k) => k === 'fast' || k === 'fallback')
    && ['fast', 'fallback'].every((k) => typeof clips[k] === 'string' && clips[k].length > 0), 'behaviour.air.clips', 'must name fast and fallback roles');
  if (raw.energies !== undefined) check(object(raw.energies), 'behaviour.air.energies', 'must be an energy map');
  for (const [energy, value] of Object.entries(object(raw.energies) ? raw.energies : {})) {
    check(ENERGY_KEYS.includes(energy), `behaviour.air.energies.${energy}`, 'is not an energy');
    check(object(value) && Object.keys(value).every((key) => profileKeys.includes(key)), `behaviour.air.energies.${energy}`, 'has an unknown field');
    profile(value, `behaviour.air.energies.${energy}`);
  }
  // Validate the resolved shape only after its partial inputs are safe to merge.
  if (errors.length) return errors;
  const spec = raw as unknown as AirSpec;
  if (spec.enabled) profile(merged(spec), 'behaviour.air', true);
  for (const [energy, value] of Object.entries(spec.energies ?? {})) {
    const resolved = merged(spec, value);
    if (resolved.enabled) profile(resolved, `behaviour.air.energies.${energy}`, true);
  }
  return errors;
}

/** A disabled extension stays dormant; only an explicit test capability can open the separately declared Jet profile. */
export function airFor(spec: AirSpec | undefined, energy: MotionEnergy | null, testCapability = false): AirProfile | null {
  if (!spec || validateAir(spec).length || (energy === 'jet' && !testCapability)) return null;
  if (!spec.enabled && !(energy === 'jet' && testCapability)) return null;
  const resolved = merged(spec, energy ? spec.energies?.[energy] : undefined);
  return resolved.enabled ? resolved as AirProfile : null;
}

/** One rate/acceleration-limited axis. Angles stay unwrapped; bounded targets stop with zero velocity. */
export class AirAxis {
  angle: number;
  velocity = 0;
  target: number;
  readonly maxRate: number;
  readonly maxAcceleration: number;

  constructor(limits: AxisLimits, private readonly bounds?: readonly [number, number], initial = 0) {
    if (!positive(limits.maxRateDegPerSecond) || !positive(limits.maxAccelDegPerSecond2)
      || !Number.isFinite(initial) || (bounds && (!bounds.every(Number.isFinite) || bounds[0] > bounds[1] || initial < bounds[0] || initial > bounds[1]))) throw new Error('invalid air axis limits or initial angle');
    this.maxRate = limits.maxRateDegPerSecond * DEG;
    this.maxAcceleration = limits.maxAccelDegPerSecond2 * DEG;
    this.angle = this.target = initial;
  }

  stepHeading(heading: number, dt: number): void {
    this.step(this.angle + Math.atan2(Math.sin(heading - this.angle), Math.cos(heading - this.angle)), dt);
  }

  step(target: number, dt: number): void {
    if (!Number.isFinite(target) || !Number.isFinite(dt) || dt <= 0) return;
    this.target = this.bounds ? Math.max(this.bounds[0], Math.min(this.bounds[1], target)) : target;
    if (this.angle === this.target && this.velocity === 0) return;
    const seconds = Math.min(dt, MAX_STEP), count = Math.ceil(seconds / SUBSTEP);
    for (let i = 0; i < count; i++) this.advance(seconds / count);
  }

  /** Exact constant-acceleration segments, including the switch to braking inside a substep. */
  private advance(dt: number): void {
    let left = dt;
    // At most: brake away, accelerate, cruise, brake home. Extra slots absorb floating-point boundary crossings.
    for (let segment = 0; segment < 8 && left > EPSILON; segment++) {
      const distance = this.target - this.angle;
      if (Math.abs(distance) < EPSILON && Math.abs(this.velocity) < EPSILON) { this.angle = this.target; this.velocity = 0; return; }
      const direction = Math.sign(distance) || Math.sign(this.velocity);
      const speed = direction * this.velocity, gap = Math.abs(distance), a = this.maxAcceleration;
      let acceleration: number, duration: number;
      if (speed < 0) { acceleration = direction * a; duration = -speed / a; }
      else if (speed * speed / (2 * a) >= gap - EPSILON && speed > EPSILON) {
        acceleration = -direction * a; duration = speed / a;
      } else {
        const peak = Math.min(this.maxRate, Math.sqrt(a * gap + speed * speed / 2));
        if (peak > speed + EPSILON) { acceleration = direction * a; duration = (peak - speed) / a; }
        else { acceleration = 0; duration = (gap - speed * speed / (2 * a)) / speed; }
      }
      if (!(duration > 0)) return;
      const h = Math.min(left, duration);
      this.angle += this.velocity * h + acceleration * h * h / 2;
      this.velocity += acceleration * h;
      if (h === duration && acceleration * direction < 0) this.velocity = 0;
      left -= h;
    }
    if (Math.abs(this.angle - this.target) < EPSILON && Math.abs(this.velocity) < EPSILON) { this.angle = this.target; this.velocity = 0; }
  }
}

/** One signed revolution, never quaternion shortest-path interpolation. Completion is a one-shot edge. */
export class RollPhase {
  private readonly axis: AirAxis;
  private completed = false;
  readonly duration: number;
  constructor(readonly direction: 1 | -1, limits: AxisLimits) {
    if (direction !== 1 && direction !== -1) throw new Error('roll direction must be 1 or -1');
    this.axis = new AirAxis(limits);
    const a = this.axis.maxAcceleration, peak = Math.min(this.axis.maxRate, Math.sqrt(a * REVOLUTION));
    this.duration = 2 * peak / a + (REVOLUTION - peak * peak / a) / peak;
  }
  get angle(): number { return this.axis.angle; }
  get velocity(): number { return this.axis.velocity; }
  get done(): boolean { return this.completed; }
  step(dt: number): boolean {
    if (this.completed) return false;
    this.axis.step(this.direction * REVOLUTION, dt);
    if (this.axis.angle !== this.direction * REVOLUTION || this.axis.velocity !== 0) return false;
    this.completed = true;
    return true;
  }
}
