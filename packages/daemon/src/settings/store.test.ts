import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import type { NakamaSettings } from './types.js';

let dir: string;
let base: NakamaSettings;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-settings-'));
  base = { ...defaultSettings(), dataDir: dir };
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('SettingsStore', () => {
  // Default OFF: posting requires explicit opt-in.
  it('defaults missing sendAsBot to false and persists voice-only without account names', async () => {
    delete base.streamerBot.sendAsBot;
    const store = new SettingsStore(base);
    expect(store.get().streamerBot.sendAsBot).toBe(false);
    await store.update({streamerBot:{sendAsBot:false}});
    expect(JSON.parse(await readFile(join(dir,'settings.json'),'utf8')).streamerBot.sendAsBot).toBe(false);
    expect(store.get().streamerBot.botUsernames).toEqual([]);
    await expect(store.update({streamerBot:{sendAsBot:'false' as never}})).rejects.toThrow('boolean');
  });
  it('deep-merges streamerBot without dropping untouched fields', async () => {
    const store = new SettingsStore(base);
    const next = await store.update({ streamerBot: { url: 'ws://127.0.0.1:8081/' } });
    expect(next.streamerBot.url).toBe('ws://127.0.0.1:8081/');
    expect(next.streamerBot.reconnectIntervalMs).toBe(base.streamerBot.reconnectIntervalMs); // preserved
    expect(next.streamerBot.botUsernames).toEqual([]); // preserved
  });

  it('persists to settings.json', async () => {
    const store = new SettingsStore(base);
    await store.update({ defaultCooldowns: { perPersonaSeconds: 99 } });
    const raw = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf-8')) as NakamaSettings;
    expect(raw.defaultCooldowns.perPersonaSeconds).toBe(99);
    expect(raw.defaultCooldowns.globalCapPerHour).toBe(base.defaultCooldowns.globalCapPerHour);
  });

  it('normalises bot usernames — trims, drops blanks, dedupes case-insensitively', async () => {
    const store = new SettingsStore(base);
    const next = await store.update({
      streamerBot: { botUsernames: [' StreamBot ', 'streambot', '', '  ', 'NightBot'] },
    });
    expect(next.streamerBot.botUsernames).toEqual(['StreamBot', 'NightBot']);
  });

  it('get() reflects the latest update', async () => {
    const store = new SettingsStore(base);
    await store.update({ theme: 'dark' });
    expect(store.get().theme).toBe('dark');
  });
});

describe('SettingsStore: the three facts', () => {
  const onDisk = async () => JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
  const writeFile_ = async (body: Record<string, unknown>) => {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(join(dir, 'settings.json'), JSON.stringify(body), 'utf8');
  };

  it('a file older than profiles (no profile key, no facts) loads as set up and streaming, never owed a first run, and keeps profile on disk', async () => {
    const { loadSettings } = await import('./load.js');
    const { onboardingNeeded } = await import('./onboarding.js');
    const { streamerBot, defaultCooldowns, conversation, dataDir: _d, ...rest } = base;
    await writeFile_({ ...rest, streamerBot, defaultCooldowns, conversation });
    const store = new SettingsStore(await loadSettings(dir));
    expect(store.get()).toMatchObject({ profile: 'streamer', streamerSetUp: true, streamingNow: true, streamDrawIn: 'obs-scene', userName: null, defaultPersona: null });
    expect(onboardingNeeded(store.get())).toBe(false);
    await store.update({ theme: 'dark' }); // the migration is written at the next save
    expect(await onDisk()).toMatchObject({ profile: 'streamer', streamerSetUp: true, streamingNow: true, streamDrawIn: 'obs-scene', theme: 'dark' });
  });

  it('a profile: desktop file loads as not set up, not streaming; a profile: null file stays a fresh install', async () => {
    expect(new SettingsStore({ ...base, profile: 'desktop' }).get()).toMatchObject({ profile: 'desktop', streamerSetUp: false, streamingNow: false });
    expect(new SettingsStore({ ...base, profile: null }).get()).toMatchObject({ profile: null, streamerSetUp: false, streamingNow: false });
  });

  it('every other key survives the migration untouched', async () => {
    const before = { ...base, profile: 'streamer' as const, obs: { port: 4455 }, cliProofs: { claude: '1.0' }, onboarding: { completedAt: '2026-11-01T00:00:00.000Z' } };
    const after = new SettingsStore(before).get();
    expect(after.obs).toEqual({ port: 4455 });
    expect(after.cliProofs).toEqual({ claude: '1.0' });
    expect(after.onboarding).toEqual({ completedAt: '2026-11-01T00:00:00.000Z' });
  });

  it('setStreamFacts writes profile through in the same save: off air = desktop, live = streamer', async () => {
    const store = new SettingsStore({ ...base, profile: 'streamer' });
    expect(await store.setStreamFacts({ streamingNow: false })).toMatchObject({ streamerSetUp: true, streamingNow: false, profile: 'desktop' });
    expect(await onDisk()).toMatchObject({ streamerSetUp: true, streamingNow: false, profile: 'desktop' });
    expect(await store.setStreamFacts({ streamingNow: true, streamDrawIn: 'desktop' })).toMatchObject({ streamingNow: true, streamDrawIn: 'desktop', profile: 'streamer' });
  });

  it('setStreamFacts refuses streaming without the setup (409) and a bad patch (400), writing nothing', async () => {
    const store = new SettingsStore({ ...base, profile: 'desktop' });
    await expect(store.setStreamFacts({ streamingNow: true })).rejects.toMatchObject({ statusCode: 409 });
    await expect(store.setStreamFacts({ streamDrawIn: 'both' })).rejects.toMatchObject({ statusCode: 400 });
    expect(store.get()).toMatchObject({ streamerSetUp: false, streamingNow: false, profile: 'desktop' });
  });

  it('setting the streamer up makes the streamer setup due once, as choosing the streamer profile does', async () => {
    const store = new SettingsStore({ ...base, profile: 'desktop' });
    const next = await store.setStreamFacts({ streamerSetUp: true });
    expect(next.streamerSetup).toBeDefined();
    expect(next).toMatchObject({ streamerSetUp: true, streamingNow: false, profile: 'desktop' });
  });

  it('chooseProfile from Settings keeps the facts in step: streamer = set up and streaming; desktop = off air, setup kept', async () => {
    const store = new SettingsStore({ ...base, profile: 'desktop', onboarding: { completedAt: '2026-11-01T00:00:00.000Z' } });
    expect(await store.chooseProfile('streamer')).toMatchObject({ profile: 'streamer', streamerSetUp: true, streamingNow: true });
    expect(await store.chooseProfile('desktop')).toMatchObject({ profile: 'desktop', streamerSetUp: true, streamingNow: false });
  });

  it('during an owed first run, chooseProfile records the answer only: a yes to streamer sets up nothing (amendment 2)', async () => {
    const store = new SettingsStore({ ...base, profile: null, onboarding: { startedAt: '2026-12-01T00:00:00.000Z' } });
    expect(await store.chooseProfile('streamer')).toMatchObject({ profile: 'streamer', streamerSetUp: false, streamingNow: false });
  });

  it('finishing the first run writes streamingNow false whatever was answered; setup done = set up, skipped = not (amendment 2)', async () => {
    const started = { startedAt: '2026-12-01T00:00:00.000Z' };
    const at = new Date('2026-12-07T00:00:00.000Z');
    // A yes, with the Streamer.bot and OBS setup completed (the first run writes the fact when it completes).
    const done = new SettingsStore({ ...base, profile: null, onboarding: started });
    await done.chooseProfile('streamer');
    expect(await done.setStreamFacts({ streamerSetUp: true })).toMatchObject({ profile: 'streamer', streamerSetUp: true, streamingNow: false });
    expect(await done.completeOnboarding(at)).toMatchObject({ profile: 'desktop', streamerSetUp: true, streamingNow: false });
    expect(await onDisk()).toMatchObject({ profile: 'desktop', streamerSetUp: true, streamingNow: false });
    // A yes with the setup skipped: not set up, not streaming, the Streamer tab's offer still due.
    const skipped = new SettingsStore({ ...base, profile: null, onboarding: started });
    await skipped.chooseProfile('streamer');
    const after = await skipped.completeOnboarding(at);
    expect(after).toMatchObject({ profile: 'desktop', streamerSetUp: false, streamingNow: false });
    expect(after.streamerSetup).toBeDefined();
  });

  it('a re-run from Settings by an install older than profiles (no first run owed) changes no fact', async () => {
    const store = new SettingsStore({ ...base, profile: 'streamer' });
    expect(await store.completeOnboarding(new Date())).toMatchObject({ profile: 'streamer', streamerSetUp: true, streamingNow: true });
  });

  it('the generic patch never writes a fact, the name or the default persona', async () => {
    const store = new SettingsStore({ ...base, profile: 'desktop' });
    await store.update({ streamerSetUp: true, streamingNow: true, userName: 'x', defaultPersona: 'y', profile: 'streamer' } as never);
    expect(store.get()).toMatchObject({ streamerSetUp: false, streamingNow: false, userName: null, defaultPersona: null, profile: 'desktop' });
  });

  it('setUserName cleans and stores the name; null clears it; a non-string is a 400', async () => {
    const store = new SettingsStore(base);
    expect((await store.setUserName('  Mom  ')).userName).toBe('Mom');
    expect((await onDisk()).userName).toBe('Mom');
    expect((await store.setUserName(null)).userName).toBeNull();
    await expect(store.setUserName(42)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('setDefaultPersona stores a persona id; null clears it; anything else is a 400', async () => {
    const store = new SettingsStore(base);
    expect((await store.setDefaultPersona('nakama')).defaultPersona).toBe('nakama');
    expect((await store.setDefaultPersona(null)).defaultPersona).toBeNull();
    await expect(store.setDefaultPersona('__proto__')).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('SettingsStore: the data CLI timers (phase B)', () => {
  it('absent is the defaults; a patch merges one timer, clamps on the way in, and persists; 0 is off', async () => {
    const store = new SettingsStore(base);
    expect(store.get().dataCli).toBeUndefined(); // absent means the defaults (readDataCliTimers)
    await store.update({ dataCli: { digestEveryMin: 20 } });
    expect(store.get().dataCli).toEqual({ digestEveryMin: 20, passEveryMin: 10 });
    await store.update({ dataCli: { passEveryMin: 0 } });
    expect(store.get().dataCli).toEqual({ digestEveryMin: 20, passEveryMin: 0 });
    await store.update({ dataCli: { digestEveryMin: 2 } }); // under the floor: the floor
    expect(store.get().dataCli).toEqual({ digestEveryMin: 10, passEveryMin: 0 });
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).dataCli).toEqual({ digestEveryMin: 10, passEveryMin: 0 });
    await store.update({ theme: 'dark' } as never);
    expect(store.get().dataCli).toEqual({ digestEveryMin: 10, passEveryMin: 0 }); // untouched by another patch
  });

  it('a dataCli that is not an object is refused whole', async () => {
    const store = new SettingsStore(base);
    await expect(store.update({ dataCli: 15 as never })).rejects.toThrow('dataCli must be an object');
    expect(store.get().dataCli).toBeUndefined();
  });
});
