/** The five first-screen settings are data: size, monitor, quiet hours, sleep when fullscreen
 *  (and reset, which restores them and keeps memories). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  COMPANION_SIZE,
  DEFAULT_COMPANION_PREFS,
  normalizeCompanionPrefs,
  patchCompanionPrefs,
  companionPrefsCommand,
  resolveFrameCap,
  COMPANION_FRAME_CAPS,
  DEFAULT_FRAME_CAP,
  FRAME_CAP_UNCAPPED,
} from './companionPrefs.js';
import { DEFAULT_COMPANION_EVENTS, DEFAULT_COMPANION_IDLE } from './companionBehaviour.js';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { loadSettings } from './load.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-companion-prefs-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('companion preferences', () => {
  it('have plain defaults: normal size, the main display, quiet hours off (22:00-08:00), sleep in fullscreen on', () => {
    expect(DEFAULT_COMPANION_PREFS).toEqual({
      size: 1,
      monitor: null,
      quietHours: { enabled: false, start: '22:00', end: '08:00' },
      sleepWhenFullscreen: true,
      species: null,
      stretchReminder: null,
      goodMorning: null,
      bedtime: null,
      quietWhileGaming: null,
      bubbleFollow: true,
      showFps: false,
      energy: null,
      range: null,
      frameCap: null,
      idleRate: null,
      events: DEFAULT_COMPANION_EVENTS,
      idle: DEFAULT_COMPANION_IDLE,
    });
  });

  it('normalise a missing or broken value to the defaults and clamp the size', () => {
    expect(normalizeCompanionPrefs(undefined)).toEqual(DEFAULT_COMPANION_PREFS);
    expect(normalizeCompanionPrefs({ size: 9, quietHours: { start: 'late' } } as never)).toEqual({
      ...DEFAULT_COMPANION_PREFS,
      size: COMPANION_SIZE.max,
    });
  });

  it('a patch changes only what it names', () => {
    const next = patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { quietHours: { enabled: true } });
    expect(next.quietHours).toEqual({ enabled: true, start: '22:00', end: '08:00' });
    expect(next.size).toBe(1);
  });

  it.each([
    [{ quietHours: { start: '25:00' } }, 'start'],
    [{ quietHours: { end: '7pm' } }, 'end'],
    [{ size: 'big' }, 'size'],
    [{ monitor: 42 }, 'monitor'],
    [{ sleepWhenFullscreen: 'yes' }, 'sleepWhenFullscreen'],
  ])('refuses %j with a 400', (patch, word) => {
    let thrown: (Error & { statusCode?: number }) | undefined;
    try {
      patchCompanionPrefs(DEFAULT_COMPANION_PREFS, patch as never);
    } catch (err) {
      thrown = err as Error & { statusCode?: number };
    }
    expect(thrown?.statusCode).toBe(400);
    expect(thrown?.message).toContain(word);
  });

  it('a size patch is clamped to the supported range', () => {
    expect(patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { size: 0.1 }).size).toBe(COMPANION_SIZE.min);
  });
});

describe('the store', () => {
  it('saves a patch through the settings PUT and loads it back', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await store.update({ companion: { size: 1.5, monitor: '\\\\.\\DISPLAY2' } });
    expect(store.get().companion).toMatchObject({ size: 1.5, monitor: '\\\\.\\DISPLAY2' });
    expect((await loadSettings(dir)).companion?.size).toBe(1.5);
  });

  it('an older settings file reads with the defaults', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ ...defaultSettings(), dataDir: dir }));
    expect((await loadSettings(dir)).companion).toEqual(DEFAULT_COMPANION_PREFS);
  });

  it('reset restores the five and keeps memories, personas and every other setting', async () => {
    await mkdir(join(dir, 'memory'), { recursive: true });
    await writeFile(join(dir, 'memory', 'first-meeting.md'), '> Mo');
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'desktop', theme: 'light' });
    await store.update({ companion: { size: 2, sleepWhenFullscreen: false, quietHours: { enabled: true } } });
    await store.resetCompanionPrefs();
    expect(store.get().companion).toEqual(DEFAULT_COMPANION_PREFS);
    expect(store.get().theme).toBe('light');
    expect(store.get().profile).toBe('desktop');
    expect(await readFile(join(dir, 'memory', 'first-meeting.md'), 'utf8')).toBe('> Mo');
  });
});

describe('the species', () => {
  it('defaults to none chosen (the first installed one is the companion)', () => {
    expect(DEFAULT_COMPANION_PREFS.species).toBeNull();
    expect(normalizeCompanionPrefs({ species: 'owl' }).species).toBe('owl');
    expect(normalizeCompanionPrefs({ species: 42 } as never).species).toBeNull();
  });

  it('is chosen through its own route, never the generic settings PUT', () => {
    expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { species: 'owl' } as never)).toThrow('species');
  });

  it('reset keeps the chosen species (it is not one of the five)', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await store.chooseSpecies('owl');
    await store.update({ companion: { size: 2 } });
    await store.resetCompanionPrefs();
    expect(store.get().companion).toEqual({ ...DEFAULT_COMPANION_PREFS, species: 'owl' });
  });
});

describe('companionPrefsCommand', () => {
  it('is the avatar-channel command the overlay applies: the size, the energy and the range, resolved', () => {
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, size: 1.4 }, 'streamer')).toEqual({ v: 1, cmd: 'companionPrefs', size: 1.4, energy: 'lively', range: 'everywhere', frameCap: 60, idleRate: 0, events: DEFAULT_COMPANION_EVENTS, idle: DEFAULT_COMPANION_IDLE, bubbleFollow: true, showFps: false });
  });

  it('unset energy: the profile decides (a stream is lively, a desk is calm, an undecided install is calm)', () => {
    expect(companionPrefsCommand(DEFAULT_COMPANION_PREFS, 'streamer').energy).toBe('lively');
    expect(companionPrefsCommand(DEFAULT_COMPANION_PREFS, 'desktop').energy).toBe('calm');
    expect(companionPrefsCommand(DEFAULT_COMPANION_PREFS, null).energy).toBe('calm');
  });

  it('a chosen energy and range win over the profile', () => {
    const prefs = { ...DEFAULT_COMPANION_PREFS, energy: 'hyper' as const, range: 'air' as const };
    expect(companionPrefsCommand(prefs, 'desktop')).toMatchObject({ energy: 'hyper', range: 'air' });
  });
});

describe('energy and range', () => {
  it('a patch sets either one or gives it back to the profile (null); anything else is refused', () => {
    const p = patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { energy: 'hyper', range: 'ground' });
    expect(p).toMatchObject({ energy: 'hyper', range: 'ground' });
    expect(patchCompanionPrefs(p, { energy: null, range: null })).toMatchObject({ energy: null, range: null });
    expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { energy: 'turbo' } as never)).toThrow('energy');
    expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { range: 'sea' } as never)).toThrow('range');
  });

  it('a broken value on disk reads as unset; Reset gives them back to the profile like the other four', async () => {
    expect(normalizeCompanionPrefs({ energy: 'turbo', range: 7 })).toMatchObject({ energy: null, range: null });
    expect(normalizeCompanionPrefs({ energy: 'calm', range: 'air' })).toMatchObject({ energy: 'calm', range: 'air' });
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await store.update({ companion: { energy: 'hyper', range: 'air' } });
    await store.resetCompanionPrefs();
    expect(normalizeCompanionPrefs(store.get().companion)).toMatchObject({ energy: null, range: null });
  });
});

describe('the frame cap (contract C1)', () => {
  it('a set cap resolves to itself', () => {
    expect(resolveFrameCap(30)).toBe(30);
    expect(resolveFrameCap(60)).toBe(60);
    expect(resolveFrameCap(FRAME_CAP_UNCAPPED)).toBe(FRAME_CAP_UNCAPPED);
  });

  it('the contract: 30, 60, 120 and uncapped, 60 by default, and uncapped is a JSON-safe number', () => {
    expect(COMPANION_FRAME_CAPS).toEqual([30, 60, 120, FRAME_CAP_UNCAPPED]);
    expect(DEFAULT_FRAME_CAP).toBe(60);
    expect(resolveFrameCap(null)).toBe(60);
    expect(Number.isFinite(FRAME_CAP_UNCAPPED)).toBe(true);
    expect(JSON.parse(JSON.stringify({ frameCap: FRAME_CAP_UNCAPPED })).frameCap).toBe(FRAME_CAP_UNCAPPED);
  });

  it('a patch sets 30, 60, 120 or uncapped, or gives it back to the default (null); anything else is refused', () => {
    const p = patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { frameCap: 60 });
    expect(p.frameCap).toBe(60);
    expect(patchCompanionPrefs(p, { frameCap: null }).frameCap).toBeNull();
    expect(patchCompanionPrefs(p, { frameCap: 120 }).frameCap).toBe(120);
    expect(patchCompanionPrefs(p, { frameCap: FRAME_CAP_UNCAPPED }).frameCap).toBe(FRAME_CAP_UNCAPPED);
    for (const bad of [45, '30', 144, -1, Infinity, 'uncapped', true]) {
      expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { frameCap: bad } as never)).toThrow('frameCap');
    }
  });

  it('a broken value on disk reads as unset, and Reset gives it back to the default', async () => {
    expect(normalizeCompanionPrefs({ frameCap: 144 }).frameCap).toBeNull();
    expect(normalizeCompanionPrefs({ frameCap: '60' }).frameCap).toBeNull();
    expect(normalizeCompanionPrefs({ frameCap: 60 }).frameCap).toBe(60);
    // A saved 30 or 60 (the old two choices) loads unchanged; the new ones load too.
    expect(normalizeCompanionPrefs({ frameCap: 30 }).frameCap).toBe(30);
    expect(normalizeCompanionPrefs({ frameCap: 120 }).frameCap).toBe(120);
    expect(normalizeCompanionPrefs({ frameCap: FRAME_CAP_UNCAPPED }).frameCap).toBe(FRAME_CAP_UNCAPPED);
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await store.update({ companion: { frameCap: 60 } });
    await store.resetCompanionPrefs();
    expect(normalizeCompanionPrefs(store.get().companion).frameCap).toBeNull();
  });

  it('every renderer hears the resolved cap: 60 when unset, the choice when set (uncapped as its number)', () => {
    expect(companionPrefsCommand(DEFAULT_COMPANION_PREFS, 'streamer').frameCap).toBe(60);
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, frameCap: 30 }, 'streamer').frameCap).toBe(30);
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, frameCap: FRAME_CAP_UNCAPPED }, 'streamer').frameCap).toBe(FRAME_CAP_UNCAPPED);
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, frameCap: 60 }, 'desktop').frameCap).toBe(60);
  });
});

describe('the stretch reminder', () => {
  it('is unset by default (the profile decides), and a patch sets it or clears it', () => {
    expect(DEFAULT_COMPANION_PREFS.stretchReminder).toBeNull();
    expect(patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { stretchReminder: false }).stretchReminder).toBe(false);
    expect(patchCompanionPrefs({ ...DEFAULT_COMPANION_PREFS, stretchReminder: true }, { stretchReminder: null }).stretchReminder).toBeNull();
    expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { stretchReminder: 'yes' } as never)).toThrow('stretchReminder');
    expect(normalizeCompanionPrefs({ stretchReminder: 7 } as never).stretchReminder).toBeNull();
  });
});

describe('the day switches', () => {
  it('good morning and bedtime are unset by default (the profile decides) and patch like the stretch reminder', () => {
    expect(DEFAULT_COMPANION_PREFS.goodMorning).toBeNull();
    expect(DEFAULT_COMPANION_PREFS.bedtime).toBeNull();
    expect(patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { goodMorning: false, bedtime: true })).toMatchObject({ goodMorning: false, bedtime: true });
    expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { bedtime: 'yes' } as never)).toThrow('bedtime');
  });
});

describe('the seasons are gone (V1 library cut, 2026-12-10)', () => {
  it('a stored settings file that still carries the season keys loads cleanly: the keys are dropped, the rest is kept', async () => {
    const stored = { ...defaultSettings(), dataDir: dir, companion: { ...DEFAULT_COMPANION_PREFS, size: 1.5, followSeasons: false, hemisphere: 'south' } };
    await writeFile(join(dir, 'settings.json'), JSON.stringify(stored));
    const companion = (await loadSettings(dir)).companion;
    expect(companion).toEqual({ ...DEFAULT_COMPANION_PREFS, size: 1.5 });
    expect(companion).not.toHaveProperty('followSeasons');
    expect(companion).not.toHaveProperty('hemisphere');
  });

  it('an old Settings patch naming them changes nothing and is not an error', () => {
    expect(patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { followSeasons: false, hemisphere: 'south' } as never)).toEqual(DEFAULT_COMPANION_PREFS);
  });
});

describe('bubbles follow the companion', () => {
  it('follows by default, a missing value follows, and stay is a boolean patch', () => {
    expect(DEFAULT_COMPANION_PREFS.bubbleFollow).toBe(true);
    expect(normalizeCompanionPrefs(undefined).bubbleFollow).toBe(true);
    expect(normalizeCompanionPrefs({ bubbleFollow: false }).bubbleFollow).toBe(false);
    expect(normalizeCompanionPrefs({ bubbleFollow: 'no' }).bubbleFollow).toBe(true);
    expect(patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { bubbleFollow: false }).bubbleFollow).toBe(false);
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, bubbleFollow: false }, 'desktop').bubbleFollow).toBe(false);
    expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { bubbleFollow: 'no' } as never)).toThrow('bubbleFollow');
  });
});

describe('show FPS counter (the FPS counter, stage 2)', () => {
  it('is off by default, on every profile, and a missing or broken value is off', () => {
    expect(DEFAULT_COMPANION_PREFS.showFps).toBe(false);
    expect(normalizeCompanionPrefs(undefined).showFps).toBe(false);
    expect(normalizeCompanionPrefs({ showFps: 'yes' }).showFps).toBe(false);
    expect(normalizeCompanionPrefs({ showFps: 1 }).showFps).toBe(false);
    expect(normalizeCompanionPrefs({ showFps: true }).showFps).toBe(true);
    for (const profile of ['streamer', 'desktop', null] as const) expect(companionPrefsCommand(DEFAULT_COMPANION_PREFS, profile).showFps).toBe(false);
  });

  it('patches like bubbleFollow: a boolean only, anything else is a 400 naming it', () => {
    expect(patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { showFps: true }).showFps).toBe(true);
    expect(patchCompanionPrefs({ ...DEFAULT_COMPANION_PREFS, showFps: true }, { showFps: false }).showFps).toBe(false);
    expect(patchCompanionPrefs({ ...DEFAULT_COMPANION_PREFS, showFps: true }, { size: 1.2 }).showFps).toBe(true);
    for (const bad of ['yes', null, 1]) {
      expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { showFps: bad } as never)).toThrow('showFps must be true or false');
    }
  });

  it('rides the command every renderer gets: on is true, off is false', () => {
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, showFps: true }, 'desktop').showFps).toBe(true);
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, showFps: true }, 'streamer').showFps).toBe(true);
    expect(companionPrefsCommand({ ...DEFAULT_COMPANION_PREFS, showFps: false }, 'streamer').showFps).toBe(false);
  });
});

describe('quiet while I game', () => {
  it('is unset (on) by default, and patches like the other switches', () => {
    expect(DEFAULT_COMPANION_PREFS.quietWhileGaming).toBeNull();
    expect(patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { quietWhileGaming: false }).quietWhileGaming).toBe(false);
    expect(() => patchCompanionPrefs(DEFAULT_COMPANION_PREFS, { quietWhileGaming: 'no' } as never)).toThrow('quietWhileGaming');
  });
});
