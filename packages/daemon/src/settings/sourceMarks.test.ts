/**
 * The OBS environment's marks: per scene, per source name, an obstacle or
 * a perch, saved through the streamer setup's one writer. Names are outside text, kept as data keys only; a stale or
 * broken mark loads harmlessly. A saved floor world the studio no longer offers loads as the OBS environment.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OBS_ENVIRONMENT_WORLD, TRIMMED_FLOOR_WORLDS } from '@nakama/contracts/settings';
import { loadSettings } from './load.js';
import { SettingsStore } from './store.js';
import { normalizeStreamerSetup, patchStreamerSetup, type StreamerSetupRecord } from './streamerSetup.js';

const base: StreamerSetupRecord = { due: false, done: [], overlayWorld: null, overlaySize: null, shadowOff: [], facecamRect: null, sourceMarks: {} };
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

describe('the marks on load', () => {
  it('keeps valid marks per scene and source', () => {
    const r = normalizeStreamerSetup({ sourceMarks: { 'Just Chatting': { 'Face Cam': 'perch', 'Alert Box': 'obstacle' } } });
    expect(plain(r?.sourceMarks)).toEqual({ 'Just Chatting': { 'Face Cam': 'perch', 'Alert Box': 'obstacle' } });
  });

  it('a broken or stale mark loads harmlessly: unknown marks, empty names, non-objects are dropped, never a crash', () => {
    const r = normalizeStreamerSetup({
      sourceMarks: { Game: { Cam: 'wall', '': 'perch', Box: 'obstacle', Bad: 7 }, '': { X: 'perch' }, Empty: {}, Nope: 'perch', List: ['perch'] },
    });
    expect(plain(r?.sourceMarks)).toEqual({ Game: { Box: 'obstacle' } });
    expect(plain(normalizeStreamerSetup({ sourceMarks: 'perch' })?.sourceMarks)).toEqual({});
    expect(plain(normalizeStreamerSetup({ sourceMarks: [1, 2] })?.sourceMarks)).toEqual({});
    expect(plain(normalizeStreamerSetup({})?.sourceMarks)).toEqual({});
  });

  it('a name is data only: a scene or source called __proto__ is a plain key and pollutes nothing', () => {
    const raw = JSON.parse('{"sourceMarks":{"__proto__":{"__proto__":"perch","constructor":"obstacle"}}}');
    const r = normalizeStreamerSetup(raw)!;
    expect(Object.keys(r.sourceMarks!)).toEqual(['__proto__']);
    expect(Object.keys(r.sourceMarks!['__proto__']!)).toEqual(['__proto__', 'constructor']);
    expect(({} as Record<string, unknown>).perch).toBeUndefined();
    expect(JSON.parse(JSON.stringify(r.sourceMarks))).toEqual(raw.sourceMarks);
  });

  it('a saved floor the studio no longer offers loads as the OBS environment; stone and OBS stay', () => {
    for (const floor of TRIMMED_FLOOR_WORLDS) expect(normalizeStreamerSetup({ overlayWorld: floor })?.overlayWorld).toBe(OBS_ENVIRONMENT_WORLD);
    expect(normalizeStreamerSetup({ overlayWorld: 'obs_stage_stone' })?.overlayWorld).toBe('obs_stage_stone');
    expect(normalizeStreamerSetup({ overlayWorld: OBS_ENVIRONMENT_WORLD })?.overlayWorld).toBe(OBS_ENVIRONMENT_WORLD);
  });
});

describe('a mark through the patch', () => {
  it('sets, replaces (one mark per source) and clears one source, leaving every other mark', () => {
    let r = patchStreamerSetup(base, { sourceMark: { scene: 'Live', source: 'Face Cam', mark: 'perch' } });
    r = patchStreamerSetup(r, { sourceMark: { scene: 'Live', source: 'Box', mark: 'obstacle' } });
    r = patchStreamerSetup(r, { sourceMark: { scene: 'BRB', source: 'Box', mark: 'obstacle' } });
    r = patchStreamerSetup(r, { sourceMark: { scene: 'Live', source: 'Face Cam', mark: 'obstacle' } });
    expect(plain(r.sourceMarks)).toEqual({ Live: { 'Face Cam': 'obstacle', Box: 'obstacle' }, BRB: { Box: 'obstacle' } });
    r = patchStreamerSetup(r, { sourceMark: { scene: 'BRB', source: 'Box', mark: null } });
    expect(plain(r.sourceMarks)).toEqual({ Live: { 'Face Cam': 'obstacle', Box: 'obstacle' } });
    expect(plain(base.sourceMarks)).toEqual({}); // the record given is never changed
  });

  it('a wrong mark, scene or source is refused with a 400 naming sourceMark', () => {
    const bad = [
      { scene: 'Live', source: 'Cam', mark: 'wall' },
      { scene: '', source: 'Cam', mark: 'perch' },
      { scene: 'Live', source: '', mark: 'perch' },
      { scene: 'Live', source: 'x'.repeat(513), mark: 'perch' },
      { scene: 7, source: 'Cam', mark: 'perch' },
      'perch',
    ];
    for (const sourceMark of bad) {
      let err: unknown;
      try { patchStreamerSetup(base, { sourceMark } as never); } catch (e) { err = e; }
      expect(String(err)).toContain('sourceMark');
      expect((err as { statusCode?: number }).statusCode).toBe(400);
    }
  });
});

describe('through the one writer', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-marks-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('a mark saved through the store reloads; a stale mark and a trimmed floor in the file load without error', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ streamerSetup: { overlayWorld: 'obs_stage_wood', sourceMarks: { Old: { Gone: 'perch', Bad: 'x' } } } }), 'utf8');
    const store = new SettingsStore(await loadSettings(dir));
    expect(store.get().streamerSetup?.overlayWorld).toBe(OBS_ENVIRONMENT_WORLD);
    await store.updateStreamerSetup((current) => patchStreamerSetup(current, { sourceMark: { scene: 'Live', source: 'Face Cam', mark: 'perch' } }));
    const again = await loadSettings(dir);
    expect(plain(normalizeStreamerSetup(again.streamerSetup)?.sourceMarks)).toEqual({ Old: { Gone: 'perch' }, Live: { 'Face Cam': 'perch' } });
  });
});
