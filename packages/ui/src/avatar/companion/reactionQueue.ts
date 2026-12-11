/** Stream-event admission. Extends the existing interrupt mapping; its lists remain the only fallback authority. */
import type { CompanionBehaviour } from '../companion/behaviour.ts';
import type { InterruptResult, CompanionMachine } from '../companion/machine.ts';

const EVENT_KEYS = ['mention', 'follow', 'sub_or_gift', 'raid', 'cheer'] as const;
type EventKey = typeof EVENT_KEYS[number];
/** Wire aliases are protocol names, never a second clip mapping. */
const ALIASES: Readonly<Record<string, EventKey>> = { sub: 'sub_or_gift', resub: 'sub_or_gift', giftsub: 'sub_or_gift', member: 'sub_or_gift', host: 'raid', superchat: 'cheer' };
export function eventKey(kind: string): EventKey | null {
  return ALIASES[kind] ?? ((EVENT_KEYS as readonly string[]).includes(kind) ? kind as EventKey : null);
}
interface ReactionSet {
  variants: string[];
  cooldownSeconds: number;
  transitionSeconds: number;
  entry: 'immediate' | 'seam';
  /** Null never expires; omitted mention/follow use the admission default. */
  expireSeconds?: number | null;
}
export interface ReactionEvents { queueLimit: number; sets: Partial<Record<EventKey, ReactionSet>> }
export type EventPreferences = Partial<Record<EventKey, { enabled?: boolean; cooldownSeconds?: number | null }>>;
export interface ReactionSelection { clip: string; fadeSeconds: number; immediate: boolean }
export interface ReactionNotice { event: EventKey; variant: string }
export interface ReactionSnapshot {
  playing: { kind: string; variant: string } | null;
  pending: string[];
  cooldownLeft: Record<string, number>;
  dropped: number;
  expired: number;
}
export class ReactionHub {
  private readonly listeners = new Set<(notice: ReactionNotice) => void>();
  on(cb: (notice: ReactionNotice) => void): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  emit(notice: ReactionNotice): void { for (const cb of this.listeners) cb(notice); }
}
export interface ReactionTarget {
  readonly state: Pick<CompanionMachine['state'], 'mode' | 'clip' | 'queued'>;
  interrupt(kind: string, selection?: ReactionSelection): InterruptResult;
  cancelPendingReaction?(clip: string): boolean;
}
interface Pending { key: EventKey; kind: string; enqueuedAt: number }
interface Active extends Pending { clip: string; started: boolean }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const DEFAULT_EXPIRY_SECONDS = 10;
const expiresByDefault = (key: string): boolean => key === 'mention' || key === 'follow';

export function validateEvents(raw: unknown, interrupts: unknown): string[] {
  if (!object(raw) || !object(raw.sets)) return ['behaviour.events needs queueLimit and sets'];
  const errors: string[] = [];
  if (!Number.isInteger(raw.queueLimit) || (raw.queueLimit as number) < 0 || (raw.queueLimit as number) > EVENT_KEYS.length) errors.push('behaviour.events.queueLimit must be 0..5');
  for (const [key, set] of Object.entries(raw.sets)) {
    if (!(EVENT_KEYS as readonly string[]).includes(key) || !object(set)) { errors.push(`behaviour.events.${key} is not an event set`); continue; }
    if (!object(interrupts) || !Object.keys(interrupts).some((kind) => eventKey(kind) === key)) errors.push(`behaviour.events.${key} must extend an interrupt mapping`);
    if (!Array.isArray(set.variants) || set.variants.length !== 3 || new Set(set.variants).size !== 3 || !set.variants.every((c) => typeof c === 'string' && c.startsWith(`event_${key}_`))) errors.push(`behaviour.events.${key}.variants must name three different event clips`);
    if (typeof set.cooldownSeconds !== 'number' || !Number.isFinite(set.cooldownSeconds) || set.cooldownSeconds < 0) errors.push(`behaviour.events.${key}.cooldownSeconds must be >= 0`);
    if (typeof set.transitionSeconds !== 'number' || !Number.isFinite(set.transitionSeconds) || set.transitionSeconds <= 0 || set.transitionSeconds > 2) errors.push(`behaviour.events.${key}.transitionSeconds must be in (0, 2]`);
    if (set.entry !== 'immediate' && set.entry !== 'seam') errors.push(`behaviour.events.${key}.entry must be immediate or seam`);
    if (set.expireSeconds !== undefined && set.expireSeconds !== null && (!expiresByDefault(key) || typeof set.expireSeconds !== 'number' || !Number.isFinite(set.expireSeconds) || set.expireSeconds < 0)) errors.push(`behaviour.events.${key}.expireSeconds must be finite and >= 0 for mention/follow, or null (never expire)`);
  }
  return errors;
}

export class ReactionQueue {
  private now = 0;
  private dropped = 0;
  private expired = 0;
  private prefs: EventPreferences = {};
  private readonly pending: Pending[] = [];
  private active: Active | null = null;
  private readonly last = new Map<EventKey, string>();
  private readonly startedAt = new Map<EventKey, number>();
  constructor(private readonly behaviour: CompanionBehaviour, private readonly held: ReadonlyMap<string, number>, private readonly target: ReactionTarget, private readonly random: () => number = Math.random, private readonly onReaction: (notice: ReactionNotice) => void = () => undefined) {}
  get busy(): boolean { return this.active !== null; }
  get waiting(): number { return this.pending.length; }
  snapshot(): ReactionSnapshot {
    return {
      playing: this.active?.started ? { kind: this.active.key, variant: this.active.clip } : null,
      pending: [...(this.active && !this.active.started ? [this.active.key] : []), ...this.pending.map((p) => p.key)],
      cooldownLeft: Object.fromEntries(Object.keys(this.behaviour.events?.sets ?? {}).map((key) => [key, this.cooldownLeft(key as EventKey)])),
      dropped: this.dropped, expired: this.expired,
    };
  }
  setPreferences(prefs: EventPreferences): void {
    this.prefs = prefs;
    for (let i = this.pending.length - 1; i >= 0; i--) if (prefs[this.pending[i]!.key]?.enabled === false) this.pending.splice(i, 1);
  }
  private cooldownLeft(key: EventKey): number {
    const seconds = this.prefs[key]?.cooldownSeconds ?? this.behaviour.events!.sets[key]!.cooldownSeconds;
    return Number.isFinite(seconds) ? Math.max(0, seconds - (this.now - (this.startedAt.get(key) ?? -Infinity))) : 0;
  }
  private cooling(key: EventKey): boolean { return this.cooldownLeft(key) > 0; }
  private drop(reason: string): InterruptResult { this.dropped++; return { outcome: 'dropped', reason }; }
  private isExpired(p: Pending): boolean {
    if (!expiresByDefault(p.key)) return false;
    const seconds = this.behaviour.events!.sets[p.key]!.expireSeconds;
    return seconds !== null && this.now - p.enqueuedAt > (seconds ?? DEFAULT_EXPIRY_SECONDS);
  }
  private expirePending(): void {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.isExpired(this.pending[i]!)) { this.pending.splice(i, 1); this.expired++; }
    }
    const a = this.active;
    if (a && !a.started && this.isExpired(a) && this.target.cancelPendingReaction?.(a.clip)) { this.active = null; this.expired++; }
  }
  request(kind: string): InterruptResult {
    const key = eventKey(kind), set = key && this.behaviour.events?.sets[key];
    if (!key || !set) return this.target.interrupt(kind);
    if (this.prefs[key]?.enabled === false) return { outcome: 'ignored', reason: `${key} is disabled` };
    if (this.cooling(key)) return this.drop(`${key} is cooling down`);
    if (this.active?.key === key || this.pending.some((p) => p.key === key)) return this.drop(`${key} is already pending`);
    if (this.active || this.target.state.mode === 'interrupt' || this.target.state.queued) {
      if (this.pending.length >= this.behaviour.events!.queueLimit) return this.drop('the reaction queue is full');
      this.pending.push({ key, kind, enqueuedAt: this.now });
      return { outcome: 'queued', reason: `${key} waits for the current reaction` };
    }
    return this.start({ key, kind, enqueuedAt: this.now });
  }
  private start(p: Pending): InterruptResult {
    const set = this.behaviour.events!.sets[p.key]!;
    const available = set.variants.filter((c) => this.held.has(c));
    const choices = available.filter((c) => c !== this.last.get(p.key));
    const pool = choices.length ? choices : available;
    const fallback = this.behaviour.interrupts[p.kind] ?? this.behaviour.interrupts[p.key];
    const clip = pool.length ? pool[Math.min(pool.length - 1, Math.floor(this.random() * pool.length))]! : (Array.isArray(fallback) ? fallback : [fallback]).find((c): c is string => !!c && this.held.has(c));
    if (!clip) return { outcome: 'ignored', reason: `${p.key} has no held variant or fallback` };
    const result = this.target.interrupt(p.kind, { clip, fadeSeconds: set.transitionSeconds, immediate: set.entry === 'immediate' });
    if (result.outcome === 'dropped') this.dropped++;
    if (['playing', 'startled', 'queued'].includes(result.outcome)) { this.active = { ...p, clip, started: false }; this.observe(); }
    return result;
  }
  private observe(): void {
    const a = this.active, s = this.target.state;
    if (!a) return;
    if (!a.started && s.mode === 'interrupt' && s.clip === a.clip) {
      a.started = true; this.last.set(a.key, a.clip); this.startedAt.set(a.key, this.now);
      this.onReaction({ event: a.key, variant: a.clip });
    }
    if (a.started && (s.mode !== 'interrupt' || s.clip !== a.clip)) this.active = null;
    else if (!a.started && !s.queued && s.mode !== 'interrupt') this.active = null;
  }
  update(dt: number): void {
    if (Number.isFinite(dt) && dt > 0) this.now += dt;
    this.observe();
    this.expirePending();
    while (!this.active && this.pending.length && this.target.state.mode !== 'interrupt' && !this.target.state.queued) {
      const p = this.pending.shift()!;
      if (this.prefs[p.key]?.enabled === false) continue;
      if (this.cooling(p.key)) this.drop(`${p.key} is cooling down`);
      else this.start(p);
    }
  }
}
