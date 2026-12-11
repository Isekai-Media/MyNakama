/**
 * Thinking out loud (the "Hmm, let me think" filler before a slow reply) is OFF by default (no filler words
 * before replies). A missing value reads off, and a stored `true` (the old default written back on save,
 * never a choice) is turned off ONCE on load, with a marker so a later re-enable in Settings sticks.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings } from './defaults.js';
import { loadSettings } from './load.js';
import { SettingsStore } from './store.js';
import { fillerAcksOn, resetFillerAcksOnce } from './fillerAcks.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-filler-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const AT = new Date('2026-11-16T20:00:00.000Z');
const onDisk = async () => JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'));
const store = (conversation: object) => writeFile(join(dir, 'settings.json'), JSON.stringify({ port: 3799, conversation }), 'utf8');

describe('thinking out loud reads', () => {
  it('is off by default, and a missing value reads off', () => {
    expect(defaultSettings().conversation.fillerAcks).toBe(false);
    expect(fillerAcksOn({ conversation: { silenceMs: 3000 } as never })).toBe(false);
    expect(fillerAcksOn({} as never)).toBe(false);
    expect(fillerAcksOn({ conversation: { silenceMs: 3000, fillerAcks: false } })).toBe(false);
    expect(fillerAcksOn({ conversation: { silenceMs: 3000, fillerAcks: true } })).toBe(true);
  });
});

describe('the once-only reset of a stored on', () => {
  it('turns a stored true off once and records that it ran', () => {
    expect(resetFillerAcksOnce({ silenceMs: 3000, fillerAcks: true }, AT))
      .toEqual({ silenceMs: 3000, fillerAcks: false, fillerAcksResetAt: AT.toISOString() });
  });

  it('never re-flips once the marker is there: a deliberate re-enable sticks', () => {
    const kept = { silenceMs: 3000, fillerAcks: true, fillerAcksResetAt: '2026-11-16T19:00:00.000Z' };
    expect(resetFillerAcksOnce(kept, AT)).toBeNull();
  });

  it('marks an install whose value was already off or missing, so a later on is never taken back', () => {
    expect(resetFillerAcksOnce({ silenceMs: 3000, fillerAcks: false }, AT)).toEqual({ silenceMs: 3000, fillerAcks: false, fillerAcksResetAt: AT.toISOString() });
    expect(resetFillerAcksOnce(undefined, AT)).toEqual({ fillerAcks: false, fillerAcksResetAt: AT.toISOString() });
  });
});

describe('loading the settings file', () => {
  it('a stored true loads off, the file is written back with the marker, and the second load keeps a re-enable', async () => {
    await store({ silenceMs: 2500, fillerAcks: true });
    const first = await loadSettings(dir);
    expect(first.conversation.fillerAcks).toBe(false);
    expect(first.conversation.silenceMs).toBe(2500);
    const written = await onDisk();
    expect(written.conversation.fillerAcks).toBe(false);
    expect(typeof written.conversation.fillerAcksResetAt).toBe('string');
    expect(written.port).toBe(3799); // nothing else on disk changed shape

    // The streamer turns it back on in Settings: the next load leaves it on.
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ ...written, conversation: { ...written.conversation, fillerAcks: true } }), 'utf8');
    expect((await loadSettings(dir)).conversation.fillerAcks).toBe(true);
  });

  it('a fresh install is seeded off and already marked', async () => {
    const seeded = await loadSettings(dir);
    expect(seeded.conversation.fillerAcks).toBe(false);
    expect(typeof (await onDisk()).conversation.fillerAcksResetAt).toBe('string');
  });
});

describe('the migration write-back is atomic', () => {
  it('a failed write keeps the original bytes on disk, and the load still returns thinking out loud off', async () => {
    await store({ silenceMs: 2500, fillerAcks: true });
    const before = await readFile(join(dir, 'settings.json'), 'utf8');
    await mkdir(join(dir, 'settings.json.tmp')); // the temp path is a folder: the write fails before the original is touched
    const loaded = await loadSettings(dir);
    expect(loaded.conversation.fillerAcks).toBe(false);
    expect(loaded.conversation.silenceMs).toBe(2500);
    expect(await readFile(join(dir, 'settings.json'), 'utf8')).toBe(before);
  });
});

describe('the reset marker is not publicly writable', () => {
  it('a patch carrying an empty marker keeps the stored marker, and the next load keeps the deliberate on', async () => {
    await store({ silenceMs: 3000, fillerAcks: true });
    const settings = await loadSettings(dir); // the reset runs and marks the file
    const marker = settings.conversation.fillerAcksResetAt;
    expect(marker).toBeTruthy();
    const live = new SettingsStore(settings);
    const next = await live.update(JSON.parse('{"conversation":{"fillerAcks":true,"fillerAcksResetAt":""}}'));
    expect(next.conversation.fillerAcks).toBe(true);
    expect(next.conversation.fillerAcksResetAt).toBe(marker);
    expect((await onDisk()).conversation.fillerAcksResetAt).toBe(marker);
    expect((await loadSettings(dir)).conversation.fillerAcks).toBe(true);
  });
});
