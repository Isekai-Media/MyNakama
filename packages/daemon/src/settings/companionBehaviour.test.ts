/** The streamer's behaviour tuning (THE SETTINGS CONTRACT, frozen 2026-10-29): per event a reaction on or off and its
 *  cooldown, and Idle's lap and rest timings. Unset is the engine's own data; the app only overrides. */
import { describe, expect, it } from 'vitest';
import {
  COMPANION_EVENTS,
  DEFAULT_COMPANION_EVENTS,
  DEFAULT_COMPANION_IDLE,
  EVENT_COOLDOWN_SECONDS,
  EVENT_DANCES,
  FIRST_CHATTER_DANCE,
  IDLE_SECONDS,
  normalizeCompanionEvents,
  normalizeCompanionIdle,
  patchCompanionEvents,
  patchCompanionIdle,
} from './companionBehaviour.js';
import { COMPANION_ENERGIES, DEFAULT_COMPANION_PREFS, companionPrefsCommand, normalizeCompanionPrefs, patchCompanionPrefs, resolveEnergy } from './companionPrefs.js';

const status = (fn: () => unknown): number | undefined => {
  try { fn(); } catch (e) { return (e as { statusCode?: number }).statusCode; }
  return undefined;
};

describe('the event reactions', () => {
  it('are the six events, each on with the engine default cooldown (null); the first-time chatter also names its dance', () => {
    expect(COMPANION_EVENTS).toEqual(['mention', 'follow', 'sub_or_gift', 'raid', 'cheer', 'first_chatter']);
    expect(DEFAULT_COMPANION_EVENTS.first_chatter).toEqual({ enabled: true, cooldownSeconds: null, dance: 'sub' });
    for (const e of COMPANION_EVENTS.filter((e) => e !== 'first_chatter')) expect(DEFAULT_COMPANION_EVENTS[e]).toEqual({ enabled: true, cooldownSeconds: null });
    expect(DEFAULT_COMPANION_PREFS.events).toEqual(DEFAULT_COMPANION_EVENTS);
  });

  it('normalise from disk: a broken field falls back to its default, an unknown event is dropped', () => {
    const got = normalizeCompanionEvents({ raid: { enabled: false, cooldownSeconds: 120 }, cheer: { enabled: 'no', cooldownSeconds: -4 }, bogus: { enabled: false } });
    expect(got.raid).toEqual({ enabled: false, cooldownSeconds: 120 });
    expect(got.cheer).toEqual({ enabled: true, cooldownSeconds: null });
    expect(Object.keys(got)).toEqual([...COMPANION_EVENTS]);
    expect(normalizeCompanionEvents('junk')).toEqual(DEFAULT_COMPANION_EVENTS);
  });

  it('patch one field of one event and keep the rest', () => {
    const once = patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { raid: { enabled: false } });
    expect(once.raid).toEqual({ enabled: false, cooldownSeconds: null });
    const twice = patchCompanionEvents(once, { raid: { cooldownSeconds: 90 }, mention: { cooldownSeconds: 0 } });
    expect(twice.raid).toEqual({ enabled: false, cooldownSeconds: 90 });
    expect(twice.mention).toEqual({ enabled: true, cooldownSeconds: 0 });
    expect(patchCompanionEvents(twice, { raid: { cooldownSeconds: null } }).raid.cooldownSeconds).toBeNull();
  });

  it('refuse a bad patch with a 400: an unknown event, a non-boolean, a cooldown out of range or not a number', () => {
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { bogus: { enabled: false } } as never))).toBe(400);
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { raid: { enabled: 'yes' } } as never))).toBe(400);
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { raid: { cooldownSeconds: -1 } }))).toBe(400);
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { raid: { cooldownSeconds: EVENT_COOLDOWN_SECONDS.max + 1 } }))).toBe(400);
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { raid: { cooldownSeconds: Number.NaN } }))).toBe(400);
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { raid: 'off' } as never))).toBe(400);
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, [] as never))).toBe(400);
  });
});

describe('the first-time chatter alert: its dance is a setting (ruling 1: the sub dance for now)', () => {
  it("defaults to the sub dance, from the renderer's own reaction kinds", () => {
    expect(FIRST_CHATTER_DANCE).toBe('sub');
    expect(EVENT_DANCES).toEqual(['mention', 'follow', 'sub', 'raid', 'cheer']);
  });

  it('normalise from disk: a known dance is kept, an unknown one is the sub dance again, and no other event carries one', () => {
    expect(normalizeCompanionEvents({ first_chatter: { enabled: false, dance: 'raid' } }).first_chatter).toEqual({ enabled: false, cooldownSeconds: null, dance: 'raid' });
    expect(normalizeCompanionEvents({ first_chatter: { dance: 'moonwalk' } }).first_chatter.dance).toBe('sub');
    expect(normalizeCompanionEvents({ raid: { dance: 'sub' } }).raid).toEqual({ enabled: true, cooldownSeconds: null });
  });

  it('patch: switched off and on, its dance replaced; an unknown dance, or a dance on another event, is a 400', () => {
    const off = patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { first_chatter: { enabled: false } });
    expect(off.first_chatter).toEqual({ enabled: false, cooldownSeconds: null, dance: 'sub' });
    expect(patchCompanionEvents(off, { first_chatter: { dance: 'cheer' } }).first_chatter).toEqual({ enabled: false, cooldownSeconds: null, dance: 'cheer' });
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { first_chatter: { dance: 'moonwalk' } } as never))).toBe(400);
    expect(status(() => patchCompanionEvents(DEFAULT_COMPANION_EVENTS, { raid: { dance: 'sub' } } as never))).toBe(400);
  });
});

describe("Idle's timings", () => {
  it('default to the engine data (both null)', () => {
    expect(DEFAULT_COMPANION_IDLE).toEqual({ lapSeconds: null, restSeconds: null });
    expect(DEFAULT_COMPANION_PREFS.idle).toEqual(DEFAULT_COMPANION_IDLE);
  });

  it('normalise and patch within their bounds; out of range or not a number is a 400', () => {
    expect(normalizeCompanionIdle({ lapSeconds: 45, restSeconds: 'long' })).toEqual({ lapSeconds: 45, restSeconds: null });
    const p = patchCompanionIdle(DEFAULT_COMPANION_IDLE, { restSeconds: 600 });
    expect(p).toEqual({ lapSeconds: null, restSeconds: 600 });
    expect(patchCompanionIdle(p, { restSeconds: null }).restSeconds).toBeNull();
    expect(status(() => patchCompanionIdle(p, { lapSeconds: IDLE_SECONDS.min - 1 }))).toBe(400);
    expect(status(() => patchCompanionIdle(p, { restSeconds: IDLE_SECONDS.max + 1 }))).toBe(400);
    expect(status(() => patchCompanionIdle(p, { lapSeconds: '60' } as never))).toBe(400);
    expect(status(() => patchCompanionIdle(p, null as never))).toBe(400);
  });
});

describe('through the companion prefs', () => {
  it('Idle is an energy below Calm, and passes through as chosen', () => {
    expect(COMPANION_ENERGIES).toEqual(['idle', 'calm', 'lively', 'hyper']);
    expect(patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { energy: 'idle' }).energy).toBe('idle');
    expect(normalizeCompanionPrefs({ energy: 'idle' }).energy).toBe('idle');
    expect(resolveEnergy('idle', 'streamer')).toBe('idle');
  });

  it('a patch reaches events and idle, and a bad one is a 400', () => {
    const next = patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { events: { follow: { enabled: false } }, idle: { lapSeconds: 30 } });
    expect(next.events.follow.enabled).toBe(false);
    expect(next.events.raid.enabled).toBe(true);
    expect(next.idle).toEqual({ lapSeconds: 30, restSeconds: null });
    expect(status(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { idle: { lapSeconds: 0 } }))).toBe(400);
  });

  it('every renderer hears the raw settings (null = the engine default) on the energy path', () => {
    const prefs = patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { energy: 'idle', events: { raid: { cooldownSeconds: 120 } }, idle: { restSeconds: 600 } });
    const cmd = companionPrefsCommand(prefs, 'streamer');
    expect(cmd.energy).toBe('idle');
    expect(cmd.events?.raid).toEqual({ enabled: true, cooldownSeconds: 120 });
    expect(cmd.events?.mention).toEqual({ enabled: true, cooldownSeconds: null });
    expect(cmd.idle).toEqual({ lapSeconds: null, restSeconds: 600 });
  });
});
