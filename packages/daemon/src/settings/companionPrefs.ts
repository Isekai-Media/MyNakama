/**
 * The five first-screen settings as data (Settings → first screen): size, monitor, quiet hours,
 * sleep when fullscreen, and reset (which restores these four and keeps memories). Each one is
 * read by whoever acts on it; changes are published as `companion.prefs` on the bus.
 */

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** How often the companion does something new, and where it may move. Idle is
 *  the energy below Calm: it rests, and an event brings it to life. */
export const COMPANION_ENERGIES = ['idle', 'calm', 'lively', 'hyper'] as const satisfies readonly CompanionEnergy[];
/** What the session's energy may be: a level, or `any` (B3: the body picks its own level). `any` is never saved. */
export const SESSION_ENERGIES = [...COMPANION_ENERGIES, ANY_ENERGY] as const satisfies readonly SessionEnergyName[];
export const isSessionEnergy = (v: unknown): v is SessionEnergyName => (SESSION_ENERGIES as readonly unknown[]).includes(v);
const COMPANION_RANGES =['everywhere', 'ground', 'air'] as const satisfies readonly CompanionRange[];
const isEnergy = (v: unknown): v is CompanionEnergy => (COMPANION_ENERGIES as readonly unknown[]).includes(v);
const isRange = (v: unknown): v is CompanionRange => (COMPANION_RANGES as readonly unknown[]).includes(v);

/** The avatar-channel command that carries the size to a renderer (the OBS overlay, the desktop
 *  presenter), sent on connect and on every change, so a renderer need not open /ws. */
export type { CmdCompanionPrefs as CompanionPrefsCommand } from '../avatar/types.js';
import type { CmdCompanionPrefs as CompanionPrefsCommand, CompanionEnergy, CompanionRange } from '../avatar/types.js';
import type { NakamaProfile } from './profile.js';
import { DEFAULT_COMPANION_IDLE, freshEvents, normalizeCompanionEvents, normalizeCompanionIdle, patchCompanionEvents, patchCompanionIdle } from './companionBehaviour.js';
import { ANY_ENERGY, COMPANION_FRAME_CAPS, COMPANION_IDLE_RATES, isIdleRate, resolveIdleRate, COMPANION_SIZE, type CompanionPreferences, type CompanionPreferencesPatch, DEFAULT_COMPANION_PREFS, isFrameCap, type QuietHours, resolveEnergy, type SessionEnergyName, resolveFrameCap, resolveRange } from '@nakama/contracts/settings';
export { ANY_ENERGY, COMPANION_FRAME_CAPS, COMPANION_SIZE, type CompanionPreferences, DEFAULT_COMPANION_PREFS, DEFAULT_FRAME_CAP, FRAME_CAP_UNCAPPED, type QuietHours, resolveEnergy, type SessionEnergyName, resolveFrameCap, resolveRange } from '@nakama/contracts/settings';

function isClock(value: unknown): value is string {
  return typeof value === 'string' && CLOCK.test(value);
}

function clampSize(size: number): number {
  return Math.min(COMPANION_SIZE.max, Math.max(COMPANION_SIZE.min, size));
}

function fresh(): CompanionPreferences {
  return { ...DEFAULT_COMPANION_PREFS, quietHours: { ...DEFAULT_COMPANION_PREFS.quietHours }, events: freshEvents(), idle: { ...DEFAULT_COMPANION_IDLE } };
}

/** On-disk value → preferences: anything missing or broken falls back to its default. */
export function normalizeCompanionPrefs(raw: unknown): CompanionPreferences {
  const base = fresh();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Record<keyof CompanionPreferences, unknown>>;
  const q = (r.quietHours && typeof r.quietHours === 'object' ? r.quietHours : {}) as Partial<Record<keyof QuietHours, unknown>>;
  return {
    size: typeof r.size === 'number' && Number.isFinite(r.size) ? clampSize(r.size) : base.size,
    monitor: typeof r.monitor === 'string' && r.monitor ? r.monitor : null,
    quietHours: {
      enabled: typeof q.enabled === 'boolean' ? q.enabled : base.quietHours.enabled,
      start: isClock(q.start) ? q.start : base.quietHours.start,
      end: isClock(q.end) ? q.end : base.quietHours.end,
    },
    sleepWhenFullscreen: typeof r.sleepWhenFullscreen === 'boolean' ? r.sleepWhenFullscreen : base.sleepWhenFullscreen,
    species: typeof r.species === 'string' && r.species ? r.species : null,
    stretchReminder: typeof r.stretchReminder === 'boolean' ? r.stretchReminder : null,
    goodMorning: typeof r.goodMorning === 'boolean' ? r.goodMorning : null,
    bedtime: typeof r.bedtime === 'boolean' ? r.bedtime : null,
    quietWhileGaming: typeof r.quietWhileGaming === 'boolean' ? r.quietWhileGaming : null,
    bubbleFollow: typeof r.bubbleFollow === 'boolean' ? r.bubbleFollow : true,
    showFps: typeof r.showFps === 'boolean' ? r.showFps : false,
    energy: isEnergy(r.energy) ? r.energy : null,
    range: isRange(r.range) ? r.range : null,
    frameCap: isFrameCap(r.frameCap) ? r.frameCap : null,
    idleRate: isIdleRate(r.idleRate) ? r.idleRate : null,
    events: normalizeCompanionEvents(r.events),
    idle: normalizeCompanionIdle(r.idle),
  };
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { statusCode: 400 });
}

/** Apply a Settings patch; a wrong type or time is a 400, the size is clamped. */
export function patchCompanionPrefs(current: CompanionPreferences, patch: CompanionPreferencesPatch): CompanionPreferences {
  const next: CompanionPreferences = { ...current, quietHours: { ...current.quietHours }, events: normalizeCompanionEvents(current.events), idle: normalizeCompanionIdle(current.idle) };
  if ('species' in (patch as object)) throw invalid('species is chosen through /api/species, never this patch');
  if (patch.size !== undefined) {
    if (typeof patch.size !== 'number' || !Number.isFinite(patch.size)) throw invalid('size must be a number');
    next.size = clampSize(patch.size);
  }
  if (patch.monitor !== undefined) {
    if (patch.monitor !== null && typeof patch.monitor !== 'string') throw invalid('monitor must be a display id or null');
    next.monitor = patch.monitor || null;
  }
  for (const key of ['stretchReminder', 'goodMorning', 'bedtime', 'quietWhileGaming'] as const) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value !== null && typeof value !== 'boolean') throw invalid(`${key} must be true, false or null`);
    next[key] = value;
  }
  if (patch.energy !== undefined) {
    if (patch.energy !== null && !isEnergy(patch.energy)) throw invalid(`energy must be one of ${COMPANION_ENERGIES.join(', ')} or null`);
    next.energy = patch.energy;
  }
  if (patch.range !== undefined) {
    if (patch.range !== null && !isRange(patch.range)) throw invalid(`range must be one of ${COMPANION_RANGES.join(', ')} or null`);
    next.range = patch.range;
  }
  if (patch.frameCap !== undefined) {
    if (patch.frameCap !== null && !isFrameCap(patch.frameCap)) throw invalid(`frameCap must be one of ${COMPANION_FRAME_CAPS.join(', ')} or null`);
    next.frameCap = patch.frameCap;
  }
  if (patch.idleRate !== undefined) {
    if (patch.idleRate !== null && !isIdleRate(patch.idleRate)) throw invalid(`idleRate must be one of ${COMPANION_IDLE_RATES.join(', ')} or null`);
    next.idleRate = patch.idleRate;
  }
  if (patch.bubbleFollow !== undefined) {
    if (typeof patch.bubbleFollow !== 'boolean') throw invalid('bubbleFollow must be true or false');
    next.bubbleFollow = patch.bubbleFollow;
  }
  if (patch.showFps !== undefined) {
    if (typeof patch.showFps !== 'boolean') throw invalid('showFps must be true or false');
    next.showFps = patch.showFps;
  }
  if (patch.sleepWhenFullscreen !== undefined) {
    if (typeof patch.sleepWhenFullscreen !== 'boolean') throw invalid('sleepWhenFullscreen must be true or false');
    next.sleepWhenFullscreen = patch.sleepWhenFullscreen;
  }
  const q = patch.quietHours;
  if (q !== undefined) {
    if (!q || typeof q !== 'object') throw invalid('quietHours must be an object');
    if (q.enabled !== undefined && typeof q.enabled !== 'boolean') throw invalid('quietHours.enabled must be true or false');
    if (q.start !== undefined && !isClock(q.start)) throw invalid('quietHours.start must be HH:MM');
    if (q.end !== undefined && !isClock(q.end)) throw invalid('quietHours.end must be HH:MM');
    next.quietHours = { ...next.quietHours, ...q };
  }
  if (patch.events !== undefined) next.events = patchCompanionEvents(next.events, patch.events);
  if (patch.idle !== undefined) next.idle = patchCompanionIdle(next.idle, patch.idle);
  return next;
}

export function defaultCompanionPrefs(): CompanionPreferences {
  return fresh();
}

/** What a renderer applies: the size, the energy and range resolved for the profile, the frame cap, and the behaviour
 *  tuning as set (null = the engine's own data). */
export function companionPrefsCommand(prefs: CompanionPreferences, profile: NakamaProfile | null): CompanionPrefsCommand {
  return {
    v: 1,
    cmd: 'companionPrefs',
    size: prefs.size,
    energy: resolveEnergy(prefs.energy, profile),
    range: resolveRange(prefs.range),
    frameCap: resolveFrameCap(prefs.frameCap),
    idleRate: resolveIdleRate(prefs.idleRate, profile),
    events: normalizeCompanionEvents(prefs.events),
    idle: normalizeCompanionIdle(prefs.idle),
    bubbleFollow: prefs.bubbleFollow !== false,
    showFps: prefs.showFps === true,
  };
}
