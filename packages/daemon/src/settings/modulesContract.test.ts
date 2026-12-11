/**
 * The modules contract (`@nakama/contracts/modules`) and the Arrive rule (`@nakama/contracts/onboarding`), run
 * against the daemon's own registry so the contract and the catalog cannot drift apart before the catalog moves.
 */
import { describe, expect, it } from 'vitest';
import {
  MODULE_IDS,
  isModuleId,
  moduleHold,
  moduleRunning,
  moduleWanted,
  profileOffered,
  shownSurfaces,
  surfaceShown,
  type ModuleNeed,
  type ProfileSnapshotV2,
} from '@nakama/contracts/modules';
import { arrivalOwed } from '@nakama/contracts/onboarding';
import type { NakamaProfile, ProfileSnapshot } from '@nakama/contracts/settings';
import { ModuleRegistry } from './moduleRegistry.js';
import { MODULE_IDS as DAEMON_MODULE_IDS, registerProfileModules } from './profileModules.js';

const idle = { start: () => undefined, stop: () => undefined };

/** The real catalog, applied to a profile, as `GET /api/profile` serves it. */
async function snapshotOf(profile: NakamaProfile | null): Promise<ProfileSnapshot> {
  const registry = new ModuleRegistry();
  registerProfileModules(registry, { streamerBot: idle, companionBrain: idle, desktopPresenter: idle });
  if (profile) await registry.apply(profile);
  return { profile, profiles: ['streamer', 'desktop'], modules: registry.status() };
}

describe('the modules contract', () => {
  it('names exactly the modules the daemon registers', async () => {
    expect(MODULE_IDS).toEqual(DAEMON_MODULE_IDS);
    const registered = (await snapshotOf('streamer')).modules.map((m) => m.id).sort();
    expect(registered).toEqual(Object.values(MODULE_IDS).sort());
    expect(registered.every(isModuleId)).toBe(true);
    expect(isModuleId('plugin-door')).toBe(false);
  });

  it('a surface asks whether its module belongs to the profile, not which profile it is', async () => {
    const streamer = await snapshotOf('streamer');
    const desktop = await snapshotOf('desktop');
    const chat: ModuleNeed = { needs: MODULE_IDS.chatWatcher };
    expect(surfaceShown(streamer, chat)).toBe(true);
    expect(surfaceShown(desktop, chat)).toBe(false);
    expect(surfaceShown(desktop, { needs: MODULE_IDS.desktopPresenter })).toBe(true);
    expect(surfaceShown(streamer, { needs: MODULE_IDS.desktopPresenter })).toBe(false);
    // No need = every profile; a list = any of them.
    expect(surfaceShown(desktop, {})).toBe(true);
    expect(surfaceShown(desktop, { needs: [MODULE_IDS.obsOverlay, MODULE_IDS.companionBrain] })).toBe(true);
    expect(surfaceShown(desktop, { needs: [MODULE_IDS.obsOverlay, MODULE_IDS.alerts] })).toBe(false);
  });

  it('shows nothing gated before the daemon answers or before a profile is chosen', async () => {
    const chat: ModuleNeed = { needs: MODULE_IDS.chatWatcher };
    expect(surfaceShown(undefined, chat)).toBe(false);
    expect(surfaceShown(await snapshotOf(null), chat)).toBe(false);
    expect(surfaceShown(undefined, {})).toBe(true);
  });

  it('a module that failed still belongs: its surface stays so the user can fix it', async () => {
    const streamer = await snapshotOf('streamer');
    const failed: ProfileSnapshot = {
      ...streamer,
      modules: streamer.modules.map((m) => (m.id === MODULE_IDS.streamerBot ? { ...m, state: 'failed' } : m)),
    };
    expect(moduleWanted(failed, MODULE_IDS.streamerBot)).toBe(true);
    expect(moduleRunning(failed, MODULE_IDS.streamerBot)).toBe(false);
    expect(moduleRunning(streamer, MODULE_IDS.streamerBot)).toBe(true);
  });

  it('keeps the order of a surface list', async () => {
    const nav: ReadonlyArray<ModuleNeed & { id: string }> = [{ id: 'overview' }, { id: 'chat', needs: MODULE_IDS.chatWatcher }, { id: 'memory' }] as const;
    expect(shownSurfaces(nav, await snapshotOf('desktop')).map((n) => n.id)).toEqual(['overview', 'memory']);
    expect(shownSurfaces(nav, await snapshotOf('streamer')).map((n) => n.id)).toEqual(['overview', 'chat', 'memory']);
  });

  it('the daemon says which profiles are offered; an older daemon offers the streamer profile only', async () => {
    const old = await snapshotOf('streamer');
    expect(profileOffered(old, 'streamer')).toBe(true);
    expect(profileOffered(old, 'desktop')).toBe(false);
    expect(profileOffered(undefined, 'streamer')).toBe(false);
    const now: ProfileSnapshotV2 = { ...old, choices: [{ id: 'streamer', available: true }, { id: 'desktop', available: true }] };
    expect(profileOffered(now, 'desktop')).toBe(true);
    const off: ProfileSnapshotV2 = { ...old, choices: [{ id: 'streamer', available: true }, { id: 'desktop', available: false }] };
    expect(profileOffered(off, 'desktop')).toBe(false);
  });

  it('a held module belongs, is not running, and says why', async () => {
    const desktop = await snapshotOf('desktop');
    const held: ProfileSnapshotV2 = {
      ...desktop,
      modules: desktop.modules.map((m) => (m.id === MODULE_IDS.desktopPresenter ? { ...m, state: 'stopped', held: 'first-run' } : m)),
    };
    expect(moduleWanted(held, MODULE_IDS.desktopPresenter)).toBe(true);
    expect(moduleRunning(held, MODULE_IDS.desktopPresenter)).toBe(false);
    expect(moduleHold(held, MODULE_IDS.desktopPresenter)).toBe('first-run');
    expect(moduleHold(desktop, MODULE_IDS.desktopPresenter)).toBeNull();
  });
});

describe('the Arrive card is owed once per first run, on the desktop profile only', () => {
  const done = '2026-12-01T10:00:00.000Z';
  it('owed from completion until dismissed', () => {
    expect(arrivalOwed(undefined, 'desktop')).toBe(false);
    expect(arrivalOwed({}, 'desktop')).toBe(false);
    expect(arrivalOwed({ completedAt: done }, 'desktop')).toBe(true);
    expect(arrivalOwed({ completedAt: done, arrivedAt: '2026-12-01T10:00:05.000Z' }, 'desktop')).toBe(false);
  });
  it('owed again after a later re-run', () => {
    expect(arrivalOwed({ completedAt: '2026-12-02T09:00:00.000Z', arrivedAt: '2026-12-01T10:00:05.000Z' }, 'desktop')).toBe(true);
  });
  it('never for a streamer or before a choice', () => {
    expect(arrivalOwed({ completedAt: done }, 'streamer')).toBe(false);
    expect(arrivalOwed({ completedAt: done }, null)).toBe(false);
  });
});
