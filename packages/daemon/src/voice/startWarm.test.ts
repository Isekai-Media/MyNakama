import { describe, expect, it, vi } from 'vitest';
import { VoiceService } from './service.js';
import { VoiceLibraryUnavailable, type PublishedVoiceLibrary } from './library.js';
import { warmInstalledVoices } from './startWarm.js';

const assets = { voices: [{ id: 'azelma', label: 'Azelma', reference: null }], sourceCommit: 'test' } as PublishedVoiceLibrary;
const packet = () => ({ sequence: 0, pcm: Buffer.from(new Float32Array([0.1, -0.1]).buffer).toString('base64'), sampleRate: 24000, duration: 2 / 24000 });
const log = () => ({ info: vi.fn(), warn: vi.fn() });
/** One fake worker per engine; `load` waits on `gate` so a test can hold the warm-up open. */
function engines(gate: Promise<void> = Promise.resolve()) {
  const made: Record<string, { request: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = {};
  const factory = (kind: string) => {
    const worker = { request: vi.fn(async (method: string, _params?: object, audio?: (v: unknown) => void) => {
      if (method === 'load') { await gate; return { ready: true }; }
      if (method === 'synth') { audio?.(packet()); return { streamed: true, parts: 1, duration: 2 / 24000 }; }
      return {};
    }), stop: vi.fn(async () => {}) };
    made[kind] = worker;
    return worker;
  };
  return { made, factory };
}
const loads = (worker?: { request: ReturnType<typeof vi.fn> }) => worker?.request.mock.calls.filter(call => call[0] === 'load').length ?? 0;

describe('warm the installed voice engines at start', () => {
  it('opens and warms the speech and the hearing engine in the background, without blocking the caller', async () => {
    let open!: () => void;
    const { made, factory } = engines(new Promise<void>(resolve => { open = resolve; }));
    const service = new VoiceService(async () => assets, factory), logs = log();
    const warming = warmInstalledVoices(service, logs);
    // The call returned while the load is still held: start never waits on it.
    expect(warming.done).toBeInstanceOf(Promise);
    await vi.waitFor(() => expect(loads(made.pocket)).toBe(1));
    expect(made.nemotron).toBeUndefined(); // one engine at a time: the speech engine first
    open();
    await warming.done;
    expect(loads(made.pocket)).toBe(1);
    expect(loads(made.nemotron)).toBe(1);
    expect(logs.warn).not.toHaveBeenCalled();
    await service.stop();
  });
  it('keeps the warmed engines: the first spoken line reuses the warm worker and loads nothing again', async () => {
    const { made, factory } = engines();
    const service = new VoiceService(async () => assets, factory);
    await warmInstalledVoices(service, log()).done;
    const owner = service.open(), heard: unknown[] = [];
    await service.synth(owner, 'Hello there', 'azelma', p => heard.push(p));
    await service.close(owner); // the page's session closing never drops the warm engines
    expect(heard).toHaveLength(1);
    expect(loads(made.pocket)).toBe(1);
    expect(made.pocket!.stop).not.toHaveBeenCalled();
    expect(made.nemotron!.stop).not.toHaveBeenCalled();
    await service.stop();
  });
  it('an engine that is not installed is skipped quietly: one info line, no worker, no warning', async () => {
    const factory = vi.fn();
    const service = new VoiceService(async () => { throw new VoiceLibraryUnavailable('missing'); }, factory), logs = log();
    await warmInstalledVoices(service, logs).done;
    expect(factory).not.toHaveBeenCalled();
    expect(logs.info).toHaveBeenCalledTimes(1);
    expect(logs.info).toHaveBeenCalledWith({ cause: 'missing' }, expect.stringContaining('nothing warmed'));
    expect(logs.warn).not.toHaveBeenCalled();
    await service.stop();
  });
  it('voice off warms nothing; muted warms only the hearing engine (a muted companion still listens)', async () => {
    const off = engines(), offService = new VoiceService(async () => assets, off.factory);
    await offService.setMode('off');
    await warmInstalledVoices(offService, log()).done;
    expect(off.made).toEqual({});
    const muted = engines(), mutedService = new VoiceService(async () => assets, muted.factory);
    await mutedService.setMode('muted');
    await warmInstalledVoices(mutedService, log()).done;
    expect(muted.made.pocket).toBeUndefined();
    expect(loads(muted.made.nemotron)).toBe(1);
    await offService.stop(); await mutedService.stop();
  });
  it('a warm-up that fails is one warning, and the first real line takes the cold path and still speaks', async () => {
    let failed = false;
    const made: { request: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
    const factory = () => {
      const worker = { request: vi.fn(async (method: string, _p?: object, audio?: (v: unknown) => void) => {
        if (method === 'load' && !failed) { failed = true; throw new Error('load blew up'); }
        if (method === 'synth') { audio?.(packet()); return { streamed: true, parts: 1, duration: 2 / 24000 }; }
        return {};
      }), stop: vi.fn(async () => {}) };
      made.push(worker); return worker;
    };
    const service = new VoiceService(async () => assets, factory), logs = log();
    await expect(warmInstalledVoices(service, logs).done).resolves.toBeUndefined();
    expect(logs.warn).toHaveBeenCalledWith(expect.objectContaining({ engine: 'pocket' }), expect.stringContaining('warm-up failed'));
    expect(made[0]!.stop).toHaveBeenCalled(); // the failed worker is gone, never reused
    const owner = service.open();
    await expect(service.synth(owner, 'Hello', 'azelma', () => {})).resolves.toMatchObject({ parts: 1 });
    await service.stop();
  });
  it('a daemon that stops mid warm-up ends the warm quietly, with no warning', async () => {
    let open!: () => void;
    const { made, factory } = engines(new Promise<void>(resolve => { open = resolve; }));
    const service = new VoiceService(async () => assets, factory), logs = log();
    const warming = warmInstalledVoices(service, logs);
    await vi.waitFor(() => expect(loads(made.pocket)).toBe(1));
    const stopped = service.stop(); open(); await stopped;
    await expect(warming.done).resolves.toBeUndefined();
    expect(made.nemotron).toBeUndefined(); // nothing more starts once the daemon is going down
    expect(logs.warn).not.toHaveBeenCalled();
  });
});
