/** The streamer setup after the hatch: due once on the streamer profile, three skippable steps, and
 *  the overlay link's stage and size kept for the Streamer tab. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OBS_ENVIRONMENT_WORLD } from '@nakama/contracts/settings';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import {
  FRESH_STREAMER_SETUP,
  freshStreamerSetup,
  MIN_FACECAM_PX,
  OVERLAY_SIZES,
  STREAMER_SETUP_STEPS,
  normalizeStreamerSetup,
  patchStreamerSetup,
  remainingSetupSteps,
  type StreamerSetupRecord,
} from './streamerSetup.js';

const fresh: StreamerSetupRecord = { due: true, done: [], overlayWorld: null, overlaySize: null, shadowOff: [], facecamRect: null, sourceMarks: {} };

describe('the record', () => {
  it('three steps; three stream sizes and Full screen (the main screen, whatever it is)', () => {
    expect(STREAMER_SETUP_STEPS).toEqual(['stage', 'obs', 'chat']);
    expect(OVERLAY_SIZES).toEqual(['1280x720', '1920x1080', '2560x1440', 'full']);
    expect(patchStreamerSetup(fresh, { overlaySize: 'full' }).overlaySize).toBe('full');
  });

  it('absent is never offered; anything broken reads as its default', () => {
    expect(normalizeStreamerSetup(undefined)).toBeNull();
    expect(normalizeStreamerSetup({ due: 'yes', done: ['stage', 'stage', 'nap'], overlayWorld: '../x', overlaySize: '800x600' }))
      .toEqual({ due: false, done: ['stage'], overlayWorld: null, overlaySize: null, shadowOff: [], facecamRect: null, sourceMarks: {} });
  });

  it('a patch finishes a step once, ends the setup, and keeps the link\'s stage and size', () => {
    let r = patchStreamerSetup(fresh, { finished: 'stage', overlayWorld: 'obs_stage_stone', overlaySize: '1920x1080' });
    r = patchStreamerSetup(r, { finished: 'stage' });
    expect(r).toEqual({ due: true, done: ['stage'], overlayWorld: 'obs_stage_stone', overlaySize: '1920x1080', shadowOff: [], facecamRect: null, sourceMarks: {} });
    expect(remainingSetupSteps(r)).toEqual(['obs', 'chat']);
    expect(patchStreamerSetup(r, { due: false }).due).toBe(false);
    expect(patchStreamerSetup(r, { overlayWorld: null }).overlayWorld).toBeNull();
  });

  it('a wrong value is refused, naming the field', () => {
    expect(() => patchStreamerSetup(fresh, { finished: 'nap' } as never)).toThrow('finished');
    expect(() => patchStreamerSetup(fresh, { overlayWorld: 'a/b' })).toThrow('overlayWorld');
    expect(() => patchStreamerSetup(fresh, { overlayWorld: 'obs_stage_snow' })).toThrow('obs_stage_snow');
    expect(() => patchStreamerSetup(fresh, { overlaySize: '800x600' } as never)).toThrow('overlaySize');
    expect(() => patchStreamerSetup(fresh, { due: true } as never)).toThrow('due');
  });

  it('a streamer who never had it has every step left', () => {
    expect(remainingSetupSteps(null)).toEqual(['stage', 'obs', 'chat']);
  });
});

describe('due after the hatch, on the streamer profile, once', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-setup-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('a streamer finishing the first run gets the setup; a re-run does not bring it back', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
    await store.completeOnboarding(new Date('2026-10-16T01:00:00Z'));
    expect(store.get().streamerSetup).toEqual(fresh);
    await store.updateStreamerSetup(() => ({ ...fresh, due: false }));
    await store.completeOnboarding(new Date('2026-10-17T01:00:00Z'));
    expect(store.get().streamerSetup?.due).toBe(false);
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).streamerSetup.due).toBe(false);
  });

  it('a desktop user never sees it', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'desktop' });
    await store.completeOnboarding(new Date('2026-10-16T01:00:00Z'));
    expect(store.get().streamerSetup).toBeUndefined();
  });

  it('a desktop user who turns streamer on later gets the setup, saved (desktop C5, § 4 gap 3)', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'desktop' });
    await store.completeOnboarding(new Date('2026-10-16T01:00:00Z'));
    await store.chooseProfile('streamer');
    expect(store.get().streamerSetup).toEqual(fresh);
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).streamerSetup).toEqual(fresh);
  });

  it('a setup that already ran is never brought back by switching away and back', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
    await store.completeOnboarding(new Date('2026-10-16T01:00:00Z'));
    await store.updateStreamerSetup(() => ({ ...fresh, due: false, done: ['chat'] }));
    await store.chooseProfile('desktop');
    await store.chooseProfile('streamer');
    expect(store.get().streamerSetup).toEqual({ ...fresh, due: false, done: ['chat'] });
  });

  it('choosing desktop never makes it due', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
    await store.chooseProfile('desktop');
    expect(store.get().streamerSetup).toBeUndefined();
  });

  it('streamer chosen in the first run: due once, and the finish keeps that one record', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await store.chooseProfile('streamer');
    expect(store.get().streamerSetup).toEqual(fresh);
    await store.completeOnboarding(new Date('2026-10-16T01:00:00Z'));
    expect(store.get().streamerSetup).toEqual(fresh);
  });

  it('both paths write the one fresh record: the first run\'s finish and streamer chosen later are equal, and each is its own copy', async () => {
    const finished = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
    await finished.completeOnboarding(new Date('2026-10-16T01:00:00Z'));
    const laterDir = await mkdtemp(join(tmpdir(), 'nakama-setup-later-'));
    const later = new SettingsStore({ ...defaultSettings(), dataDir: laterDir });
    try {
      await later.chooseProfile('streamer');
      expect(later.get().streamerSetup).toEqual(finished.get().streamerSetup);
      expect(finished.get().streamerSetup).toEqual(freshStreamerSetup());
      expect(freshStreamerSetup()).toEqual(fresh);
      const a = freshStreamerSetup();
      const b = freshStreamerSetup();
      expect(a.done).not.toBe(b.done);
      expect(a.shadowOff).not.toBe(FRESH_STREAMER_SETUP.shadowOff);
      expect(Object.isFrozen(a.sourceMarks)).toBe(false);
    } finally {
      await rm(laterDir,{ recursive: true, force: true });
    }
  });

  it('the generic settings PUT cannot write it', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'streamer' });
    await store.update({ streamerSetup: fresh } as never);
    expect(store.get().streamerSetup).toBeUndefined();
  });
});

describe('the shadow switch, per world (shadowOff, the worlds whose stage shadow is off)', () => {
  it('none is off by default, and a fresh record has its own empty list', () => {
    expect(FRESH_STREAMER_SETUP.shadowOff).toEqual([]);
    expect(normalizeStreamerSetup({ due: false })!.shadowOff).toEqual([]);
    const a = patchStreamerSetup(null, { shadowOff: ['obs_stage_wood'] });
    expect(FRESH_STREAMER_SETUP.shadowOff).toEqual([]);
    expect(a.shadowOff).toEqual(['obs_stage_wood']);
  });

  it('read from disk: world folder names only, each once, in order; anything else is dropped', () => {
    expect(normalizeStreamerSetup({ shadowOff: ['obs_stage_wood', '../x', 'obs_stage_wood', 7, 'facecam', ''] })!.shadowOff).toEqual(['facecam', 'obs_stage_wood']);
    expect(normalizeStreamerSetup({ shadowOff: 'obs_stage_wood' })!.shadowOff).toEqual([]);
  });

  it('a patch replaces the list, normalized; a bad entry refuses the whole patch, naming the field', () => {
    const r = patchStreamerSetup(fresh, { shadowOff: ['facecam', 'obs_stage_wood', 'facecam'] });
    expect(r.shadowOff).toEqual(['facecam', 'obs_stage_wood']);
    expect(patchStreamerSetup(r, { shadowOff: [] }).shadowOff).toEqual([]);
    expect(patchStreamerSetup(r, { overlaySize: 'full' }).shadowOff).toEqual(['facecam', 'obs_stage_wood']);
    expect(() => patchStreamerSetup(r, { shadowOff: ['a/b'] })).toThrow('shadowOff');
    expect(() => patchStreamerSetup(r, { shadowOff: 'facecam' } as never)).toThrow('shadowOff');
  });
});

describe('the face-cam frame (facecamRect, integer canvas pixels, null = the world default)', () => {
  const canvas = { w: 2560, h: 1440 };
  it('none by default; read from disk it keeps a whole-pixel rectangle at least the minimum, else null', () => {
    expect(MIN_FACECAM_PX).toBe(40);
    expect(FRESH_STREAMER_SETUP.facecamRect).toBeNull();
    expect(normalizeStreamerSetup({ facecamRect: { x: 1877, y: 1037, w: 640, h: 360 } })!.facecamRect).toEqual({ x: 1877, y: 1037, w: 640, h: 360 });
    for (const bad of [{ x: 1, y: 1, w: 39, h: 100 }, { x: -1, y: 0, w: 100, h: 100 }, { x: 0.5, y: 0, w: 100, h: 100 }, { x: 0, y: 0, w: 100 }, 'big', [1, 2, 3, 4]]) {
      expect(normalizeStreamerSetup({ facecamRect: bad })!.facecamRect).toBeNull();
    }
  });

  it('a patch rounds to the nearest pixel (W3: the scaled default on 2560x1440 is 1877, 1037) and keeps it', () => {
    const r = patchStreamerSetup(fresh, { facecamRect: { x: 1877.33, y: 1037.33, w: 640, h: 360 }, canvasPx: canvas });
    expect(r.facecamRect).toEqual({ x: 1877, y: 1037, w: 640, h: 360 });
    expect(patchStreamerSetup(r, { overlaySize: 'full' }).facecamRect).toEqual({ x: 1877, y: 1037, w: 640, h: 360 });
    expect(patchStreamerSetup(r, { facecamRect: null }).facecamRect).toBeNull();
  });

  it('refuses a rectangle outside the canvas, smaller than the minimum, not finite, or sent without its canvas', () => {
    const refuse = (rect: unknown, canvasPx: unknown = canvas) => expect(() => patchStreamerSetup(fresh, { facecamRect: rect, canvasPx } as never)).toThrow('facecamRect');
    refuse({ x: 2000, y: 1037, w: 640, h: 360 });
    refuse({ x: -2, y: 0, w: 640, h: 360 });
    refuse({ x: 0, y: 1100, w: 640, h: 360 });
    refuse({ x: 0, y: 0, w: 39, h: 360 });
    refuse({ x: 0, y: 0, w: 640, h: Number.NaN });
    refuse({ x: 0, y: 0, w: 640 });
    expect(() => patchStreamerSetup(fresh, { facecamRect: { x: 0, y: 0, w: 640, h: 360 } })).toThrow("facecamRect");
    refuse({ x: 0, y: 0, w: 640, h: 360 }, { w: 0, h: 1440 });
    expect(patchStreamerSetup(fresh, { facecamRect: { x: 1920, y: 1080, w: 640, h: 360 }, canvasPx: canvas }).facecamRect).toEqual({ x: 1920, y: 1080, w: 640, h: 360 });
  });
});

describe('the Plain stage is gone (V1 library cut, 2026-12-10)', () => {
  it('an old saved overlayWorld of the plain obs_stage loads as the OBS world; a kept world loads as itself', () => {
    expect(normalizeStreamerSetup({ overlayWorld: 'obs_stage' })!.overlayWorld).toBe(OBS_ENVIRONMENT_WORLD);
    expect(normalizeStreamerSetup({ overlayWorld: 'obs_stage_stone' })!.overlayWorld).toBe('obs_stage_stone');
  });
});
