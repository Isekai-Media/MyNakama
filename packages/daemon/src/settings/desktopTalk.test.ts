// Desktop mode: the wake switch and "Save everything heard" are unset by default and the profile decides (the
// ENERGY_BY_PROFILE pattern): wake on at a desk and off on a stream; everything heard kept on a stream, only what is
// said to the companion at a desk. A stored boolean wins; the stream's behaviour does not move.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSaveHeard, resolveWakeOn } from '@nakama/contracts/settings';
import { defaultSettings } from './defaults.js';
import { SettingsStore } from './store.js';
import type { NakamaSettings } from './types.js';
import { heardSaving } from '../memory/record/location.js';

describe('the profile decides an unset switch', () => {
  it('wake: off at a desk, on a stream and before a profile is chosen; a stored boolean wins', () => {
    expect(resolveWakeOn(undefined, 'desktop')).toBe(false);
    expect(resolveWakeOn({}, 'desktop')).toBe(false);
    expect(resolveWakeOn({ on: true }, 'desktop')).toBe(true);
    expect(resolveWakeOn({}, 'streamer')).toBe(false);
    expect(resolveWakeOn({}, null)).toBe(false);
    expect(resolveWakeOn({}, undefined)).toBe(false);
    expect(resolveWakeOn({ on: false }, 'desktop')).toBe(false);
    expect(resolveWakeOn({ on: true }, 'streamer')).toBe(true);
  });
  it('save everything heard: off at a desk, on on a stream and before a profile is chosen; a stored boolean wins', () => {
    expect(resolveSaveHeard(undefined, 'desktop')).toBe(false);
    expect(resolveSaveHeard(undefined, 'streamer')).toBe(true);
    expect(resolveSaveHeard(undefined, null)).toBe(true);
    expect(resolveSaveHeard('yes', 'desktop')).toBe(false);
    expect(resolveSaveHeard(true, 'desktop')).toBe(true);
    expect(resolveSaveHeard(false, 'streamer')).toBe(false);
  });
});

describe('a fresh install and the store', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-desktop-talk-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  const store = (over: Partial<NakamaSettings> = {}) => new SettingsStore({ ...defaultSettings(), dataDir: dir, ...over } as NakamaSettings);

  it('the defaults store no wake choice and no save-heard choice, so a fresh desktop reads wake off (it answers without being named) and save-heard off', () => {
    const d = defaultSettings();
    expect(d.conversation.wake?.on).toBeUndefined();
    expect(d.conversation.saveHeard).toBeUndefined();
    const desk = store({ profile: 'desktop' }).get();
    expect(resolveWakeOn(desk.conversation.wake, desk.profile)).toBe(false);
    expect(heardSaving(desk)).toBe(false);
    const stream = store({ profile: 'streamer' }).get();
    expect(resolveWakeOn(stream.conversation.wake, stream.profile)).toBe(false);
    expect(heardSaving(stream)).toBe(true);
  });

  it('a patch saves the switch beside memory.save, never in it; a non-boolean is refused and nothing is written', async () => {
    const s = store({ profile: 'desktop' });
    const next = await s.update({ conversation: { saveHeard: true } });
    expect(next.conversation.saveHeard).toBe(true);
    expect(next.memory?.save).not.toBe(false);
    expect(heardSaving(next)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).conversation.saveHeard).toBe(true);
    await expect(s.update({ conversation: { saveHeard: 'on' as never } })).rejects.toThrow(/saveHeard must be a boolean/);
    expect(s.get().conversation.saveHeard).toBe(true);
  });
});

describe('index.ts reads the switch, never memory.save alone, for what is kept of what is heard', () => {
  const index = readFileSync(fileURLToPath(new URL('../index.ts', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
  it('the session transcript\'s scope and the recorder\'s heard rows follow heardSaving', () => {
    expect(index).toContain("scope: () => (heardSaving(settingsStore.get()) ? 'everything' : 'said'),");
    expect(index).toContain('savingHeard: () => heardSaving(settingsStore.get()),');
  });
});
