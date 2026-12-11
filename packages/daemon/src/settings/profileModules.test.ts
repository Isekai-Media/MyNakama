/** The module catalog: the seven modules, each declaring its profiles. */
import { describe, expect, it, vi } from 'vitest';
import { ModuleRegistry } from './moduleRegistry.js';
import { MODULE_IDS, moduleHolds, registerProfileModules, streamerBotRuntime } from './profileModules.js';
import { MODULE_IDS as CONTRACT_MODULE_IDS, STREAMER_MODULE_IDS, companionDrawnAt, isStreaming, moduleBelongs, moduleRunsFor, modulesFor, surfaceShown } from '@nakama/contracts/modules';
import { DEFAULT_STREAM_FACTS, STREAM_DRAW_IN, type StreamFacts } from '@nakama/contracts/settings';

function fakes() {
  return {
    streamerBot: { start: vi.fn(), stop: vi.fn() },
    companionBrain: { start: vi.fn(), stop: vi.fn() },
    desktopPresenter: { start: vi.fn(), stop: vi.fn() },
  };
}

describe('registerProfileModules', () => {
  it('declares every module with the profiles it belongs to', () => {
    const reg = new ModuleRegistry();
    registerProfileModules(reg, fakes());
    const table = Object.fromEntries(reg.status().map((s) => [s.id, s.profiles]));
    expect(table).toEqual({
      [MODULE_IDS.streamerBot]: ['streamer'],
      [MODULE_IDS.chatWatcher]: ['streamer'],
      [MODULE_IDS.alerts]: ['streamer'],
      [MODULE_IDS.obsOverlay]: ['streamer'],
      [MODULE_IDS.desktopPresenter]: ['desktop'],
      [MODULE_IDS.companionBrain]: ['streamer', 'desktop'],
      [MODULE_IDS.choreographer]: ['streamer'],
    });
  });

  it('the streamer profile connects Streamer.bot; the desktop profile never does', async () => {
    const deps = fakes();
    const reg = new ModuleRegistry();
    registerProfileModules(reg, deps);
    await reg.apply('desktop');
    expect(deps.streamerBot.start).not.toHaveBeenCalled();
    expect(deps.companionBrain.start).toHaveBeenCalledTimes(1);
    await reg.apply('streamer');
    expect(deps.streamerBot.start).toHaveBeenCalledTimes(1);
    await reg.apply('desktop');
    expect(deps.streamerBot.stop).toHaveBeenCalledTimes(1);
    expect(deps.companionBrain.stop).not.toHaveBeenCalled();
    expect(deps.companionBrain.start).toHaveBeenCalledTimes(1);
  });

  it('marks the modules whose code has not landed yet as pending', () => {
    const reg = new ModuleRegistry();
    registerProfileModules(reg, fakes());
    const pending = reg.status().filter((s) => s.pending).map((s) => s.id);
    expect(pending).toEqual([]);
  });

  it('has no memory analyst module (the brain topology folded it into the data scientist)', () => {
    const reg = new ModuleRegistry();
    registerProfileModules(reg, fakes());
    expect(reg.status().map((s) => s.id)).not.toContain('memory-analyst');
    expect(Object.values(MODULE_IDS)).not.toContain('memory-analyst');
  });

  it('the desktop presenter runs on the desktop profile only, through its runtime', async () => {
    const deps = fakes();
    const reg = new ModuleRegistry();
    registerProfileModules(reg, deps);
    await reg.apply('streamer');
    expect(deps.desktopPresenter.start).not.toHaveBeenCalled();
    await reg.apply('desktop');
    expect(deps.desktopPresenter.start).toHaveBeenCalledTimes(1);
    await reg.apply('streamer');
    expect(deps.desktopPresenter.stop).toHaveBeenCalledTimes(1);
  });

  it('the ids are the contract\'s own object, not a copy', () => {
    expect(MODULE_IDS).toBe(CONTRACT_MODULE_IDS);
  });
});

describe('moduleHolds: the companion stays off the desktop until its first run is done', () => {
  const done = { completedAt: '2026-12-01T00:00:00.000Z' };

  it('holds the desktop presenter, and only it, while the first run has not completed', () => {
    for (const onboarding of [undefined, {}, { startedAt: '2026-12-01T00:00:00.000Z' }]) {
      const held = moduleHolds({ onboarding });
      expect(held(MODULE_IDS.desktopPresenter)).toBe('first-run');
      for (const id of Object.values(MODULE_IDS).filter((m) => m !== MODULE_IDS.desktopPresenter)) expect(held(id)).toBeNull();
    }
  });

  it('releases it once the first run has completed', () => {
    expect(moduleHolds({ onboarding: done })(MODULE_IDS.desktopPresenter)).toBeNull();
  });

  it('applied through the registry, a held presenter never starts its runtime', async () => {
    const deps = fakes();
    const reg = new ModuleRegistry();
    registerProfileModules(reg, deps);
    await reg.apply('desktop', moduleHolds({ onboarding: undefined }));
    expect(deps.desktopPresenter.start).not.toHaveBeenCalled();
    expect(deps.companionBrain.start).toHaveBeenCalledTimes(1);
    await reg.apply('desktop', moduleHolds({ onboarding: done }));
    expect(deps.desktopPresenter.start).toHaveBeenCalledTimes(1);
  });
});

describe('streamerBotRuntime', () => {
  const cfg = (url: string) => ({ url, password: '', reconnectIntervalMs: 5000 });
  function client() {
    return { start: vi.fn(), stop: vi.fn(), applyConnectionConfig: vi.fn() };
  }

  it('applies connection settings live while the module runs', async () => {
    const sb = client();
    const mod = streamerBotRuntime(sb);
    await mod.runtime.start();
    mod.applyConnection(cfg('ws://a/'));
    expect(sb.applyConnectionConfig).toHaveBeenCalledWith(cfg('ws://a/'));
  });

  it('holds settings saved while off (no socket), and applies the latest at the next start', async () => {
    const sb = client();
    const mod = streamerBotRuntime(sb);
    mod.applyConnection(cfg('ws://a/'));
    mod.applyConnection(cfg('ws://b/'));
    expect(sb.applyConnectionConfig).not.toHaveBeenCalled();
    expect(sb.start).not.toHaveBeenCalled();
    await mod.runtime.start();
    expect(sb.applyConnectionConfig).toHaveBeenCalledTimes(1);
    expect(sb.applyConnectionConfig).toHaveBeenCalledWith(cfg('ws://b/'));
    expect(sb.start).toHaveBeenCalledTimes(1);
    await mod.runtime.stop();
    mod.applyConnection(cfg('ws://c/'));
    expect(sb.applyConnectionConfig).toHaveBeenCalledTimes(1);
  });
});

describe('the three facts\' rules (@nakama/contracts/modules): pure and in one place', () => {
  const ALL_FACTS: StreamFacts[] = [];
  for (const streamerSetUp of [false, true]) for (const streamingNow of [false, true]) for (const streamDrawIn of STREAM_DRAW_IN) {
    ALL_FACTS.push({ streamerSetUp, streamingNow, streamDrawIn });
  }
  const live = (streamDrawIn: StreamFacts['streamDrawIn']): StreamFacts => ({ streamerSetUp: true, streamingNow: true, streamDrawIn });

  it('the companion is drawn in exactly one place, never two, under every combination of the facts', () => {
    for (const facts of ALL_FACTS) {
      const drawn = [MODULE_IDS.obsOverlay, MODULE_IDS.desktopPresenter].filter((id) => moduleRunsFor(facts, id));
      expect(drawn, JSON.stringify(facts)).toEqual([companionDrawnAt(facts)]);
    }
  });

  it('streaming now in the OBS scene = the OBS overlay; anything else = the desktop presenter', () => {
    expect(companionDrawnAt(live('obs-scene'))).toBe(MODULE_IDS.obsOverlay);
    expect(companionDrawnAt(live('desktop'))).toBe(MODULE_IDS.desktopPresenter);
    expect(companionDrawnAt({ ...live('obs-scene'), streamingNow: false })).toBe(MODULE_IDS.desktopPresenter);
    expect(companionDrawnAt({ streamerSetUp: false, streamingNow: false, streamDrawIn: 'obs-scene' })).toBe(MODULE_IDS.desktopPresenter);
  });

  it('a streamer live in the OBS scene runs what the streamer profile ran, the same set', () => {
    expect(modulesFor(live('obs-scene')).sort()).toEqual(
      [MODULE_IDS.streamerBot, MODULE_IDS.chatWatcher, MODULE_IDS.alerts, MODULE_IDS.obsOverlay, MODULE_IDS.companionBrain, MODULE_IDS.choreographer].sort(),
    );
  });

  it('live but drawn on the desktop: the stream connections run, the overlay does not, the presenter does', () => {
    expect(modulesFor(live('desktop')).sort()).toEqual(
      [MODULE_IDS.streamerBot, MODULE_IDS.chatWatcher, MODULE_IDS.alerts, MODULE_IDS.desktopPresenter, MODULE_IDS.companionBrain, MODULE_IDS.choreographer].sort(),
    );
  });

  it('not streaming (set up or not): no Streamer.bot, no chat helper, no alerts, no overlay; only the desktop and the brain', () => {
    for (const facts of ALL_FACTS.filter((f) => !(f.streamerSetUp && f.streamingNow))) {
      expect(modulesFor(facts).sort(), JSON.stringify(facts)).toEqual([MODULE_IDS.desktopPresenter, MODULE_IDS.companionBrain].sort());
    }
  });

  it('streaming now without the setup counts as not streaming', () => {
    expect(isStreaming({ streamerSetUp: false, streamingNow: true })).toBe(false);
    expect(moduleRunsFor({ streamerSetUp: false, streamingNow: true, streamDrawIn: 'obs-scene' }, MODULE_IDS.streamerBot)).toBe(false);
  });

  it('a streamer module BELONGS (is shown) once the streamer is set up, live or not; every other module always', () => {
    for (const id of STREAMER_MODULE_IDS) {
      expect(moduleBelongs({ streamerSetUp: true }, id)).toBe(true);
      expect(moduleBelongs({ streamerSetUp: false }, id)).toBe(false);
    }
    expect(moduleBelongs({ streamerSetUp: false }, MODULE_IDS.desktopPresenter)).toBe(true);
    expect(moduleBelongs({ streamerSetUp: false }, MODULE_IDS.companionBrain)).toBe(true);
  });

  it('surfaceShown reads the facts when the daemon serves them, and the profile when it does not (an older daemon)', () => {
    const modules = Object.values(MODULE_IDS).map((id) => ({ id, label: id, profiles: STREAMER_MODULE_IDS.includes(id) ? ['streamer' as const] : ['streamer' as const, 'desktop' as const], state: 'stopped' as const, pending: false }));
    const offAir = { profile: 'desktop' as const, profiles: ['streamer', 'desktop'] as const, modules };
    expect(surfaceShown(offAir, { needs: MODULE_IDS.streamerBot })).toBe(false);
    expect(surfaceShown({ ...offAir, facts: { streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' } }, { needs: MODULE_IDS.streamerBot })).toBe(true);
    expect(surfaceShown({ ...offAir, facts: { ...DEFAULT_STREAM_FACTS } }, { needs: MODULE_IDS.streamerBot })).toBe(false);
    expect(surfaceShown({ ...offAir, profile: null, facts: live('obs-scene') }, { needs: MODULE_IDS.streamerBot })).toBe(false);
  });
});

describe('moduleHolds and the three facts: a set-up streamer is never held for a first run it never began', () => {
  it('releases the presenter for a set-up streamer with no first run begun (off air, or drawn on the desktop)', () => {
    expect(moduleHolds({ onboarding: undefined, streamerSetUp: true })(MODULE_IDS.desktopPresenter)).toBeNull();
  });

  it('still holds a first run that was started and not finished, set up or not', () => {
    const started = { startedAt: '2026-12-01T00:00:00.000Z' };
    expect(moduleHolds({ onboarding: started, streamerSetUp: true })(MODULE_IDS.desktopPresenter)).toBe('first-run');
    expect(moduleHolds({ onboarding: undefined, streamerSetUp: false })(MODULE_IDS.desktopPresenter)).toBe('first-run');
  });
});
