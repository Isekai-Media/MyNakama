/** The module registry: each module declares the profiles it belongs to; applying a profile
 *  stops the modules that leave and starts the ones that arrive. */
import { describe, expect, it, vi } from 'vitest';
import { ModuleRegistry, type ProfileModule } from './moduleRegistry.js';

function recorder() {
  const log: string[] = [];
  const mod = (id: string, profiles: ProfileModule['profiles'], extra: Partial<ProfileModule> = {}): ProfileModule => ({
    id,
    label: id,
    profiles,
    runtime: { start: () => { log.push(`start ${id}`); }, stop: () => { log.push(`stop ${id}`); } },
    ...extra,
  });
  return { log, mod };
}

describe('ModuleRegistry', () => {
  it('starts only the active profile\'s modules', async () => {
    const { log, mod } = recorder();
    const reg = new ModuleRegistry();
    reg.register(mod('chat', ['streamer']));
    reg.register(mod('presenter', ['desktop']));
    reg.register(mod('brain', ['streamer', 'desktop']));
    const result = await reg.apply('desktop');
    expect(log).toEqual(['start presenter', 'start brain']);
    expect(result).toEqual({ profile: 'desktop', started: ['presenter', 'brain'], stopped: [], failed: [] });
    expect(reg.isActive('chat')).toBe(false);
    expect(reg.isActive('presenter')).toBe(true);
  });

  it('a switch stops leaving modules (reverse order) and starts arriving ones, leaving shared ones running', async () => {
    const { log, mod } = recorder();
    const reg = new ModuleRegistry();
    reg.register(mod('sb', ['streamer']));
    reg.register(mod('chat', ['streamer']));
    reg.register(mod('presenter', ['desktop']));
    reg.register(mod('brain', ['streamer', 'desktop']));
    await reg.apply('streamer');
    log.length = 0;
    const result = await reg.apply('desktop');
    expect(log).toEqual(['stop chat', 'stop sb', 'start presenter']);
    expect(result.stopped).toEqual(['chat', 'sb']);
    expect(result.started).toEqual(['presenter']);
  });

  it('applying the same profile again is a no-op', async () => {
    const { log, mod } = recorder();
    const reg = new ModuleRegistry();
    reg.register(mod('sb', ['streamer']));
    await reg.apply('streamer');
    log.length = 0;
    await reg.apply('streamer');
    expect(log).toEqual([]);
  });

  it('no profile chosen yet runs only the modules every profile shares', async () => {
    const { log, mod } = recorder();
    const reg = new ModuleRegistry();
    reg.register(mod('sb', ['streamer']));
    reg.register(mod('presenter', ['desktop']));
    reg.register(mod('brain', ['streamer', 'desktop']));
    await reg.apply(null);
    expect(log).toEqual(['start brain']);
  });

  it('a module without a runtime is a gate: its state flips and consumers read isActive', async () => {
    const reg = new ModuleRegistry();
    reg.register({ id: 'alerts', label: 'Alerts', profiles: ['streamer'] });
    expect(reg.isActive('alerts')).toBe(false);
    await reg.apply('streamer');
    expect(reg.isActive('alerts')).toBe(true);
    await reg.apply('desktop');
    expect(reg.isActive('alerts')).toBe(false);
  });

  it('a module that fails to start is reported and does not stop the others', async () => {
    const { log, mod } = recorder();
    const reg = new ModuleRegistry();
    reg.register(mod('bad', ['streamer'], { runtime: { start: () => { throw new Error('boom'); }, stop: vi.fn() } }));
    reg.register(mod('brain', ['streamer', 'desktop']));
    const result = await reg.apply('streamer');
    expect(result.failed).toEqual([{ id: 'bad', error: 'boom' }]);
    expect(log).toEqual(['start brain']);
    expect(reg.status().find((s) => s.id === 'bad')?.state).toBe('failed');
  });

  it('serializes overlapping switches so they never interleave', async () => {
    const log: string[] = [];
    let release: () => void = () => undefined;
    const reg = new ModuleRegistry();
    reg.register({
      id: 'slow', label: 'slow', profiles: ['streamer'],
      runtime: {
        start: () => new Promise<void>((r) => { log.push('start slow'); release = () => { log.push('started slow'); r(); }; }),
        stop: () => { log.push('stop slow'); },
      },
    });
    const first = reg.apply('streamer');
    const second = reg.apply('desktop');
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    expect(log).toEqual(['start slow', 'started slow', 'stop slow']);
  });

  it('refuses a duplicate id or a module with no profile', () => {
    const reg = new ModuleRegistry();
    reg.register({ id: 'a', label: 'A', profiles: ['streamer'] });
    expect(() => reg.register({ id: 'a', label: 'A', profiles: ['desktop'] })).toThrow('already registered');
    expect(() => reg.register({ id: 'b', label: 'B', profiles: [] })).toThrow('profile');
  });

  it('stopAll stops every running module in reverse order', async () => {
    const { log, mod } = recorder();
    const reg = new ModuleRegistry();
    reg.register(mod('sb', ['streamer']));
    reg.register(mod('brain', ['streamer', 'desktop']));
    await reg.apply('streamer');
    log.length = 0;
    await reg.stopAll();
    expect(log).toEqual(['stop brain', 'stop sb']);
    expect(reg.status().every((s) => s.state === 'stopped')).toBe(true);
  });

  describe('a hold', () => {
    it('keeps a module that belongs to the profile from starting, and status says why', async () => {
      const { log, mod } = recorder();
      const reg = new ModuleRegistry();
      reg.register(mod('presenter', ['desktop']));
      reg.register(mod('brain', ['streamer', 'desktop']));
      const result = await reg.apply('desktop', (id) => (id === 'presenter' ? 'first-run' : null));
      expect(log).toEqual(['start brain']);
      expect(result.started).toEqual(['brain']);
      expect(reg.isActive('presenter')).toBe(false);
      expect(reg.status().find((s) => s.id === 'presenter')).toMatchObject({ state: 'stopped', held: 'first-run' });
      expect(reg.status().find((s) => s.id === 'brain')).not.toHaveProperty('held');
    });

    it('a released hold starts the module on the next apply; a new hold stops a running one', async () => {
      const { log, mod } = recorder();
      const reg = new ModuleRegistry();
      reg.register(mod('presenter', ['desktop']));
      await reg.apply('desktop', () => 'first-run');
      log.length = 0;
      await reg.apply('desktop', () => null);
      expect(log).toEqual(['start presenter']);
      expect(reg.status()[0]).not.toHaveProperty('held');
      log.length = 0;
      await reg.apply('desktop', () => 'first-run');
      expect(log).toEqual(['stop presenter']);
      expect(reg.status()[0]).toMatchObject({ state: 'stopped', held: 'first-run' });
    });

    it('a module outside the profile is never reported held', async () => {
      const { mod } = recorder();
      const reg = new ModuleRegistry();
      reg.register(mod('presenter', ['desktop']));
      await reg.apply('streamer', () => 'first-run');
      expect(reg.status()[0]).not.toHaveProperty('held');
    });
  });

  it('one profile at a time: no sequence of applies runs a streamer-only and a desktop-only module together', async () => {
    const { mod } = recorder();
    const reg = new ModuleRegistry();
    reg.register(mod('sb', ['streamer']));
    reg.register(mod('presenter', ['desktop']));
    reg.register(mod('brain', ['streamer', 'desktop']));
    for (const p of ['streamer', 'desktop', null, 'desktop', 'streamer', 'streamer', 'desktop'] as const) {
      await reg.apply(p);
      expect(reg.isActive('sb') && reg.isActive('presenter')).toBe(false);
    }
  });
});
