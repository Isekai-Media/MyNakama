/** The daemon obeys the three facts, at once, and the companion is drawn in one place. Real store, real
 *  registry, real profile modules; only the runtimes' start and stop are spies. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { loadSettings } from './load.js';
import { ModuleRegistry } from './moduleRegistry.js';
import { MODULE_IDS, moduleHolds, registerProfileModules } from './profileModules.js';
import { ProfileService, moduleSetInput, streamerConnectionsWanted } from './profileService.js';
import { STREAMER_MODULE_IDS, type ModuleId } from '@nakama/contracts/modules';
import type { NakamaSettings } from './types.js';
import { EventBus } from '../core/eventBus.js';
import type { DaemonEvent } from '../core/events.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-three-facts-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const DONE = { completedAt: '2026-12-01T00:00:00.000Z' };
const DRAWN: ModuleId[] = [MODULE_IDS.obsOverlay, MODULE_IDS.desktopPresenter];

function runtimes() {
  return {
    streamerBot: { start: vi.fn(), stop: vi.fn() },
    companionBrain: { start: vi.fn(), stop: vi.fn() },
    desktopPresenter: { start: vi.fn(), stop: vi.fn() },
    choreographer: { start: vi.fn(), stop: vi.fn() },
  };
}

function wire(settings: Partial<NakamaSettings>) {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, ...settings } as NakamaSettings);
  const bus = new EventBus();
  const events: DaemonEvent[] = [];
  bus.subscribe((e) => events.push(e));
  const deps = runtimes();
  const modules = new ModuleRegistry();
  registerProfileModules(modules, deps);
  const service = new ProfileService({ settings: store, modules, bus });
  const active = () => modules.status().filter((m) => m.state === 'running').map((m) => m.id);
  const drawnAt = () => active().filter((id) => DRAWN.includes(id as ModuleId));
  return { store, bus, events, deps, modules, service, active, drawnAt };
}

describe('criterion 1: a non-streamer starts nothing streamer-related', () => {
  it('a desktop install past its first run attempts no Streamer.bot connection and runs no chat, alerts or OBS module', async () => {
    const w = wire({ profile: 'desktop', onboarding: DONE });
    await w.service.boot();
    expect(w.deps.streamerBot.start).not.toHaveBeenCalled();
    expect(w.deps.choreographer.start).not.toHaveBeenCalled();
    for (const id of STREAMER_MODULE_IDS) expect(w.modules.isActive(id)).toBe(false);
    expect(w.service.streaming()).toBe(false); // the OBS scene reader's `enabled` and the chat seat read this
    expect(w.drawnAt()).toEqual([MODULE_IDS.desktopPresenter]);
  });

  it('a fresh install that has not answered starts no streamer module either', async () => {
    const w = wire({ profile: null, onboarding: { startedAt: '2026-12-07T00:00:00.000Z' } });
    await w.service.boot();
    expect(w.deps.streamerBot.start).not.toHaveBeenCalled();
    expect(w.service.streaming()).toBe(false);
  });

  it('a streamer set up but off air connects nothing: set up alone is not streaming', async () => {
    const w = wire({ profile: 'desktop', onboarding: DONE, streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' });
    await w.service.boot();
    expect(w.deps.streamerBot.start).not.toHaveBeenCalled();
    for (const id of STREAMER_MODULE_IDS) expect(w.modules.isActive(id)).toBe(false);
    expect(w.service.streaming()).toBe(false);
  });
});

describe('criterion 2: streaming now flips the connections at once, and the companion stays in one place', () => {
  it('off closes Streamer.bot, the chat module, alerts and the OBS overlay with no restart; on opens them again', async () => {
    const w = wire({ profile: 'streamer', onboarding: DONE, streamerSetUp: true, streamingNow: true, streamDrawIn: 'obs-scene' });
    await w.service.boot();
    expect(w.deps.streamerBot.start).toHaveBeenCalledTimes(1);
    expect(w.modules.isActive(MODULE_IDS.chatWatcher)).toBe(true);
    expect(w.service.streaming()).toBe(true);
    expect(w.drawnAt()).toEqual([MODULE_IDS.obsOverlay]);

    const off = await w.service.setFacts({ streamingNow: false });
    expect(w.deps.streamerBot.stop).toHaveBeenCalledTimes(1);
    expect(w.deps.choreographer.stop).toHaveBeenCalledTimes(1);
    for (const id of STREAMER_MODULE_IDS) expect(w.modules.isActive(id)).toBe(false);
    expect(w.service.streaming()).toBe(false); // the OBS reader closes on the event below; the chat seat is dropped
    expect(w.events.filter((e) => e.type === 'profile.changed')).toHaveLength(1);
    expect(w.drawnAt()).toEqual([MODULE_IDS.desktopPresenter]);
    expect(w.deps.desktopPresenter.start).toHaveBeenCalledTimes(1);
    expect(off.facts).toEqual({ streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' });
    // The event carries the facts it changed to, so the panel follows with no re-read.
    expect(w.events.filter((e) => e.type === 'profile.changed').at(-1)).toEqual({ type: 'profile.changed', profile: 'desktop', facts: off.facts });

    await w.service.setFacts({ streamingNow: true });
    expect(w.deps.streamerBot.start).toHaveBeenCalledTimes(2);
    expect(w.modules.isActive(MODULE_IDS.chatWatcher)).toBe(true);
    expect(w.deps.desktopPresenter.stop).toHaveBeenCalledTimes(1);
    expect(w.drawnAt()).toEqual([MODULE_IDS.obsOverlay]);
    expect(w.events.filter((e) => e.type === 'profile.changed')).toHaveLength(2);
    expect(w.events.filter((e) => e.type === 'profile.changed').at(-1)).toMatchObject({ profile: 'streamer', facts: { streamerSetUp: true, streamingNow: true } });
  });

  it('streaming now without the setup is refused (409) and nothing moves', async () => {
    const w = wire({ profile: 'desktop', onboarding: DONE });
    await w.service.boot();
    await expect(w.service.setFacts({ streamingNow: true })).rejects.toMatchObject({ statusCode: 409 });
    expect(w.deps.streamerBot.start).not.toHaveBeenCalled();
    expect(w.drawnAt()).toEqual([MODULE_IDS.desktopPresenter]);
  });
});

describe('criterion 3: the companion is never drawn twice', () => {
  const cases = [true, false].flatMap((streamerSetUp) => [true, false].flatMap((streamingNow) =>
    (['obs-scene', 'desktop'] as const).map((streamDrawIn) => ({ streamerSetUp, streamingNow, streamDrawIn }))));
  it.each(cases)('set up %#: exactly one of the OBS overlay and the desktop presenter runs', async (facts) => {
    const w = wire({ profile: facts.streamerSetUp && facts.streamingNow ? 'streamer' : 'desktop', onboarding: DONE, ...facts });
    await w.service.boot();
    const streaming = facts.streamerSetUp && facts.streamingNow;
    expect(w.drawnAt()).toEqual([streaming && facts.streamDrawIn === 'obs-scene' ? MODULE_IDS.obsOverlay : MODULE_IDS.desktopPresenter]);
  });

  it('streaming drawn on the desktop runs the presenter, not the overlay', async () => {
    const w = wire({ profile: 'streamer', onboarding: DONE, streamerSetUp: true, streamingNow: true, streamDrawIn: 'desktop' });
    await w.service.boot();
    expect(w.drawnAt()).toEqual([MODULE_IDS.desktopPresenter]);
    expect(w.modules.isActive(MODULE_IDS.streamerBot)).toBe(true);
  });
});

describe('the first run keeps its own answer while it is owed', () => {
  it('an owed first run that answered streamer runs the streamer modules so its setup can connect', async () => {
    const w = wire({ profile: 'streamer', onboarding: { startedAt: '2026-12-07T00:00:00.000Z' } });
    expect(moduleSetInput(w.store.get())).toEqual({ by: 'profile', profile: 'streamer' });
    expect(streamerConnectionsWanted(w.store.get())).toBe(true);
  });

  it('refresh after the first run completes announces the close of the streamer connections once', async () => {
    const w = wire({ profile: 'streamer', onboarding: { startedAt: '2026-12-07T00:00:00.000Z' } });
    await w.service.boot();
    expect(w.service.streaming()).toBe(true);
    await w.store.completeOnboarding(new Date());
    await w.service.refresh();
    expect(w.service.streaming()).toBe(false);
    expect(w.deps.streamerBot.stop).toHaveBeenCalledTimes(1);
    expect(w.events.filter((e) => e.type === 'profile.changed')).toHaveLength(1);
    await w.service.refresh();
    expect(w.events.filter((e) => e.type === 'profile.changed')).toHaveLength(1);
  });
});

describe("criterion 8: an install older than profiles starts exactly what it starts today", () => {
  it('a settings file with profile streamer and no onboarding key boots the same modules as the profile rule', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ profile: 'streamer', streamerBot: { host: '127.0.0.1', port: 8080 } }), 'utf-8');
    const loaded = await loadSettings(dir);
    expect(loaded.onboarding).toBeUndefined();

    const w = wire(loaded);
    await w.service.boot();

    // main 05b180c6's ProfileService.applyCurrent, on the same file: modules.apply(profile, holds).
    const mainRegistry = new ModuleRegistry();
    const mainDeps = runtimes();
    registerProfileModules(mainRegistry, mainDeps);
    await mainRegistry.apply(loaded.profile ?? null, moduleHolds(loaded));
    const mainActive = mainRegistry.status().filter((m) => m.state === 'running').map((m) => m.id);

    expect(w.active()).toEqual(mainActive);
    expect(w.active()).toEqual([
      MODULE_IDS.streamerBot, MODULE_IDS.chatWatcher, MODULE_IDS.alerts, MODULE_IDS.obsOverlay,
      MODULE_IDS.companionBrain, MODULE_IDS.choreographer,
    ]);
    expect(w.deps.streamerBot.start).toHaveBeenCalledTimes(1);
    expect(w.deps.desktopPresenter.start).not.toHaveBeenCalled();
    expect(w.service.streaming()).toBe(true);
    expect(moduleSetInput(w.store.get()).by).toBe('facts');
    expect(w.store.get().onboarding?.startedAt).toBeUndefined(); // never sent through the first run
  });
});
