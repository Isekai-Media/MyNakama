/**
 * The end-of-speech silence default: 1500 ms, the old stored 3000 moved once,
 * any other stored value kept, the clamp's fallback the new default.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings } from './defaults.js';
import { loadSettings } from './load.js';
import { SettingsStore } from './store.js';
import { SILENCE_MS, clampSilenceMs, migrateSilenceOnce } from './silence.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-silence-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const stored = async (conversation: Record<string, unknown>) =>
  writeFile(join(dir, 'settings.json'), JSON.stringify({ conversation }), 'utf-8');
const onDisk = async () => JSON.parse(await readFile(join(dir, 'settings.json'), 'utf-8')).conversation;

describe('the end-of-speech silence default', () => {
  it('is 1500 ms for a new install, and the new install is born marked', async () => {
    expect(defaultSettings().conversation.silenceMs).toBe(1500);
    const seeded = await loadSettings(dir);
    expect(seeded.conversation.silenceMs).toBe(1500);
    expect(typeof (await onDisk()).silenceMigratedAt).toBe('string');
  });

  it('a stored 3000 (the old default) moves to 1500 once, and the move is written back', async () => {
    await stored({ silenceMs: 3000, fillerAcks: false });
    expect((await loadSettings(dir)).conversation.silenceMs).toBe(1500);
    const disk = await onDisk();
    expect(disk.silenceMs).toBe(1500);
    expect(typeof disk.silenceMigratedAt).toBe('string');
  });

  it('any other stored value is the streamer`s and is kept', async () => {
    for (const ms of [500, 2000, 2900, 3100, 5000]) {
      await stored({ silenceMs: ms });
      expect((await loadSettings(dir)).conversation.silenceMs, `${ms}`).toBe(ms);
    }
  });

  it('a 3000 chosen after the move sticks: the move runs once', async () => {
    await stored({ silenceMs: 3000 });
    await loadSettings(dir);
    const store = new SettingsStore(await loadSettings(dir));
    await store.update({ conversation: { silenceMs: 3000 } });
    expect((await loadSettings(dir)).conversation.silenceMs).toBe(3000);
  });

  it('a patch cannot write the marker', async () => {
    await stored({ silenceMs: 2000, silenceMigratedAt: '2026-11-22T00:00:00.000Z' });
    const store = new SettingsStore(await loadSettings(dir));
    await store.update({ conversation: { silenceMs: 2000, silenceMigratedAt: 'x' } as never });
    expect((await onDisk()).silenceMigratedAt).toBe('2026-11-22T00:00:00.000Z');
  });

  it('the clamp keeps the slider`s range and falls back to the new default', () => {
    expect(clampSilenceMs(undefined)).toBe(SILENCE_MS.default);
    expect(clampSilenceMs(0)).toBe(1500);
    expect(clampSilenceMs(Number.NaN)).toBe(1500);
    expect(clampSilenceMs(100)).toBe(500);
    expect(clampSilenceMs(9000)).toBe(5000);
    expect(clampSilenceMs(1234.4)).toBe(1234);
    expect(migrateSilenceOnce({ silenceMs: 3000, silenceMigratedAt: 'done' } as never)).toBeNull();
  });
});
