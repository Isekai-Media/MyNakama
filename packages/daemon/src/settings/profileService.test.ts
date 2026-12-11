/** Switching the profile is live and safe: modules change, and the companion's memory,
 *  personas and settings survive two switches byte for byte. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { ModuleRegistry } from './moduleRegistry.js';
import { MODULE_IDS, registerProfileModules } from './profileModules.js';
import { ProfileService, type ProfileServiceDeps } from './profileService.js';
import { PROFILE_AVAILABILITY } from './profile.js';
import type { NakamaSettings } from './types.js';
import type { HeldModuleStatus } from '@nakama/contracts/modules';
import { EventBus } from '../core/eventBus.js';
import type { DaemonEvent } from '../core/events.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-profile-switch-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function tree(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(at: string): Promise<void> {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) await walk(path);
      else out[relative(root, path)] = createHash('sha256').update(await readFile(path)).digest('hex');
    }
  }
  await walk(root);
  return out;
}

async function seedCompanionData(): Promise<void> {
  const files: Record<string, string> = {
    'personas/tovar/persona.json': JSON.stringify({ id: 'tovar', name: 'Tovar' }),
    'personas/tovar/CLAUDE.md': '# Tovar\nRemembers the viewers.',
    'viewers/someviewer.json': JSON.stringify({ name: 'someviewer', notes: ['likes tea'] }),
    'memory/people/mom.md': 'Calls on Sundays.',
    'sessions/2026-10-15/chat.jsonl': '{"text":"hi"}\n',
    'stream/SUMMARY.md': '# Summary\nA calm stream.',
    'entitlement.json': JSON.stringify({ tier: 'free' }),
  };
  for (const [name, body] of Object.entries(files)) {
    await mkdir(join(dir, name, '..'), { recursive: true });
    await writeFile(join(dir, name), body, 'utf8');
  }
}

const FIRST_RUN_DONE = { completedAt: '2026-11-30T00:00:00.000Z' };

/** `onboarding` defaults to a finished first run, so the presenter is not held unless a test says so. */
function setup(
  profile: 'streamer' | 'desktop' | null,
  { onboarding = FIRST_RUN_DONE, offered }: { onboarding?: NakamaSettings['onboarding']; offered?: ProfileServiceDeps['offered'] } = {},
) {
  const store = new SettingsStore({
    ...defaultSettings(),
    dataDir: dir,
    profile,
    companionCli: { cli: 'claude', model: 'sonnet', effort: 'low' },
    ...(onboarding ? { onboarding } : {}),
  });
  const bus = new EventBus();
  const events: DaemonEvent[] = [];
  bus.subscribe((e) => events.push(e));
  const deps = { streamerBot: { start: vi.fn(), stop: vi.fn() }, companionBrain: { start: vi.fn(), stop: vi.fn() }, desktopPresenter: { start: vi.fn(), stop: vi.fn() } };
  const modules = new ModuleRegistry();
  registerProfileModules(modules, deps);
  const service = new ProfileService({ settings: store, modules, bus, ...(offered ? { offered } : {}) });
  return { store, bus, events, deps, modules, service };
}

const presenter = (snap: { modules: { id: string }[] }) => snap.modules.find((m) => m.id === MODULE_IDS.desktopPresenter) as HeldModuleStatus;

describe('the first-run hold on the desktop presenter', () => {
  it('a folder that NEVER ran the first run, with desktop saved, boots with the companion held (gap 1)', async () => {
    const { service, modules, deps } = setup('desktop', { onboarding: null as never });
    expect(service.snapshot().profile).toBe('desktop');
    await service.boot();
    expect(modules.isActive(MODULE_IDS.desktopPresenter)).toBe(false);
    expect(deps.desktopPresenter.start).not.toHaveBeenCalled();
    expect(presenter(service.snapshot())).toMatchObject({ state: 'stopped', held: 'first-run' });
    expect(modules.isActive(MODULE_IDS.companionBrain)).toBe(true); // only the presenter is held
  });

  it('a first run in progress picks desktop: the switch keeps the presenter held', async () => {
    const { service, deps } = setup(null, { onboarding: { startedAt: '2026-12-01T00:00:00.000Z' } });
    await service.boot();
    const snap = await service.switchTo('desktop');
    expect(deps.desktopPresenter.start).not.toHaveBeenCalled();
    expect(presenter(snap).held).toBe('first-run');
  });

  it('refresh() after the first run completes releases the hold at once', async () => {
    const { service, store, deps } = setup('desktop', { onboarding: null as never });
    await service.boot();
    await store.completeOnboarding(new Date('2026-12-01T01:00:00.000Z'));
    await service.refresh();
    expect(deps.desktopPresenter.start).toHaveBeenCalledTimes(1);
    expect(presenter(service.snapshot())).toMatchObject({ state: 'running' });
    expect(presenter(service.snapshot())).not.toHaveProperty('held');
  });

  it('a finished first run is not held', async () => {
    const { service, deps } = setup('desktop');
    await service.boot();
    expect(deps.desktopPresenter.start).toHaveBeenCalledTimes(1);
    expect(presenter(service.snapshot())).not.toHaveProperty('held');
  });
});

describe('the choices: the daemon says which profiles this build offers', () => {
  it('on this branch both profiles are offered', async () => {
    const { service } = setup('streamer');
    expect(service.snapshot().choices).toEqual([{ id: 'streamer', available: true }, { id: 'desktop', available: true }]);
    expect(PROFILE_AVAILABILITY).toEqual({ streamer: true, desktop: true });
  });

  it('a profile not offered is refused and nothing changes', async () => {
    const { service, store, deps } = setup('streamer', { offered: { streamer: true, desktop: false } });
    await service.boot();
    expect(service.snapshot().choices).toEqual([{ id: 'streamer', available: true }, { id: 'desktop', available: false }]);
    await expect(service.switchTo('desktop')).rejects.toMatchObject({ statusCode: 409 });
    expect(store.get().profile).toBe('streamer');
    expect(deps.streamerBot.stop).not.toHaveBeenCalled();
  });

  it('a profile already saved keeps running whatever the offer says', async () => {
    const { service, modules } = setup('desktop', { offered: { streamer: true, desktop: false } });
    await service.boot();
    expect(modules.isActive(MODULE_IDS.desktopPresenter)).toBe(true);
    await expect(service.switchTo('desktop')).resolves.toMatchObject({ profile: 'desktop' });
  });
});

describe('ProfileService', () => {
  it('boots the saved profile\'s modules', async () => {
    const { service, modules, deps } = setup('desktop');
    await service.boot();
    expect(modules.isActive(MODULE_IDS.desktopPresenter)).toBe(true);
    expect(modules.isActive(MODULE_IDS.chatWatcher)).toBe(false);
    expect(deps.streamerBot.start).not.toHaveBeenCalled();
  });

  it('switching twice leaves memory, personas and settings untouched', async () => {
    await seedCompanionData();
    const { service, store, deps, modules } = setup('streamer');
    await store.chooseProfile('streamer'); // settings.json on disk, with the profile in it
    await service.boot();
    const before = await tree(dir);
    const settingsBefore = structuredClone(store.get());

    await service.switchTo('desktop');
    expect(modules.isActive(MODULE_IDS.streamerBot)).toBe(false);
    expect(modules.isActive(MODULE_IDS.desktopPresenter)).toBe(true);
    const { profile: mid, streamerSetUp: _ms, streamingNow: midStreaming, streamDrawIn: _md, ...midRest } = store.get();
    const { profile: _orig, streamerSetUp: _os, streamingNow: _on, streamDrawIn: _od, ...origRest } = settingsBefore;
    expect(midStreaming).toBe(false); // the profile's own fact moves with it; nothing else does
    expect(mid).toBe('desktop');
    expect(midRest).toEqual(origRest);

    await service.switchTo('streamer');
    expect(store.get()).toEqual(settingsBefore);
    expect(await tree(dir)).toEqual(before);
    expect(deps.streamerBot.start).toHaveBeenCalledTimes(2);
    expect(deps.streamerBot.stop).toHaveBeenCalledTimes(1);
    expect(deps.companionBrain.start).toHaveBeenCalledTimes(1);
    expect(deps.companionBrain.stop).not.toHaveBeenCalled();
  });

  it('announces the switch on the bus', async () => {
    const { service, events } = setup(null);
    await service.boot();
    await service.switchTo('desktop');
    expect(events).toContainEqual({ type: 'profile.changed', profile: 'desktop', facts: service.facts() });
  });

  it('refuses something that is not a profile and changes nothing', async () => {
    const { service, store, deps } = setup('streamer');
    await service.boot();
    await expect(service.switchTo('mascot' as never)).rejects.toThrow('profile');
    expect(store.get().profile).toBe('streamer');
    expect(deps.streamerBot.stop).not.toHaveBeenCalled();
  });

  it('the snapshot carries the profile, the choices and every module\'s state', async () => {
    const { service } = setup(null);
    await service.boot();
    const snap = service.snapshot();
    expect(snap.profile).toBeNull();
    expect(snap.profiles).toEqual(['streamer', 'desktop']);
    expect(snap.modules.find((m) => m.id === MODULE_IDS.companionBrain)?.state).toBe('running');
    expect(snap.modules.find((m) => m.id === MODULE_IDS.streamerBot)?.state).toBe('stopped');
  });
});
