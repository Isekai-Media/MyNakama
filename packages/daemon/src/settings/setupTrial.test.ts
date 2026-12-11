/** Setting up streamer mode after the first run (A2's Q3): while the user is in the setup, the daemon opens the
 *  Streamer.bot connection for the test alone, and closes it again when the setup is left or finished. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { ModuleRegistry } from './moduleRegistry.js';
import { MODULE_IDS, registerProfileModules } from './profileModules.js';
import { ProfileService } from './profileService.js';
import { SetupTrial, SETUP_TRIAL_LEASE_MS } from './setupTrial.js';
import { EventBus } from '../core/eventBus.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-setup-trial-')); });
afterEach(async () => { vi.useRealTimers(); await rm(dir, { recursive: true, force: true }); });

function desktopUser() {
  const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, profile: 'desktop', streamerSetUp: false, streamingNow: false, onboarding: { completedAt: '2026-12-01T00:00:00.000Z' } } as never);
  const deps = { streamerBot: { start: vi.fn(), stop: vi.fn() }, companionBrain: { start: vi.fn(), stop: vi.fn() }, desktopPresenter: { start: vi.fn(), stop: vi.fn() } };
  const modules = new ModuleRegistry();
  registerProfileModules(modules, deps);
  const service = new ProfileService({ settings: store, modules, bus: new EventBus() });
  return { store, deps, modules, service };
}

it('opening the trial starts Streamer.bot for the test alone; closing it stops it again', async () => {
  const { store, deps, modules, service } = desktopUser();
  await service.boot();
  expect(modules.isActive(MODULE_IDS.streamerBot)).toBe(false);
  await store.setupTrial.open();
  expect(modules.isActive(MODULE_IDS.streamerBot)).toBe(true);
  expect(deps.streamerBot.start).toHaveBeenCalledTimes(1);
  // For the test alone: chat is not read by the companion, nothing moves to OBS, the desktop companion stays.
  expect(modules.isActive(MODULE_IDS.chatWatcher)).toBe(false);
  expect(modules.isActive(MODULE_IDS.alerts)).toBe(false);
  expect(modules.isActive(MODULE_IDS.desktopPresenter)).toBe(true);
  expect(service.streaming()).toBe(false);
  expect(store.get().streamerSetUp).toBe(false);
  await store.setupTrial.close();
  expect(modules.isActive(MODULE_IDS.streamerBot)).toBe(false);
  expect(deps.streamerBot.stop).toHaveBeenCalledTimes(1);
});

it('a proof counts only while the trial is open, and closing forgets it', async () => {
  const trial = new SetupTrial();
  trial.prove('chat');
  expect(trial.passed()).toEqual([]);
  await trial.open();
  trial.prove('obs');
  expect(trial.passed()).toEqual(['obs']);
  await trial.close();
  expect(trial.isOpen()).toBe(false);
  expect(trial.passed()).toEqual([]);
});

it('a setup left without a word (the window closed) closes on its own once the lease runs out', async () => {
  vi.useFakeTimers();
  const trial = new SetupTrial();
  const changes: boolean[] = [];
  trial.onChange((open) => { changes.push(open); });
  await trial.open();
  await vi.advanceTimersByTimeAsync(SETUP_TRIAL_LEASE_MS - 1000);
  trial.touch(); // the setup is still asking: the lease starts again
  await vi.advanceTimersByTimeAsync(SETUP_TRIAL_LEASE_MS - 1000);
  expect(trial.isOpen()).toBe(true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(trial.isOpen()).toBe(false);
  expect(changes).toEqual([true, false]);
});
