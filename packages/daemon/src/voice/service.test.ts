import { describe, expect, it, vi } from 'vitest';
import { MISSING_VOICE_ID_LOG_CHARS, MISSING_VOICE_LOG_PAIRS, VoiceService, validatePacket } from './service.js';
import { logger } from '../core/logger.js';
import { VOICE_LIBRARY_BROKEN } from '@nakama/contracts/voice';
import type { PublishedVoiceLibrary } from './library.js';
const assets = { voices: [{ id: 'azelma', label: 'Azelma', reference: null }], sourceCommit: 'test' } as PublishedVoiceLibrary;
const CLIP = 'C:\\VoiceModels\\profiles\\my-voice.wav';
/** Two stock voices and one custom profile, as the discovery contract lists them. */
const library = { ...assets, voices: [{ id: 'azelma', label: 'Azelma', license: 'CC-BY-4.0', reference: null },
  { id: 'marius', label: 'Marius', reference: null }, { id: 'voice_custom', label: 'My voice', reference: CLIP }] } as PublishedVoiceLibrary;
const packet = () => ({ sequence: 0, pcm: Buffer.from(new Float32Array([0.1, -0.1]).buffer).toString('base64'), sampleRate: 24000, duration: 2 / 24000 });
const complete = { streamed: true, parts: 1, duration: 2 / 24000 };
function worker() { return { request: vi.fn(async (method: string, _params?: object, audio?: (v: unknown) => void) => {
  if (method === 'synth') { audio?.(packet()); return complete; }
  return {};
}), stop: vi.fn(async () => {}) }; }
describe('shared voice lifecycle', () => {
  it('seals an abandoned partial recognition stream without resetting another owner', async () => {
    const w = worker(); w.request.mockImplementation(async method => method === 'transcribe' ? { text: 'word', asrMs: 1 } : {});
    const service = new VoiceService(async () => assets, () => w), a = service.open(), b = service.open();
    await service.transcribe(a, 'one', packet().pcm, false);
    await service.transcribe(b, 'two', packet().pcm, false);
    await service.close(a);
    expect(w.request.mock.calls.at(-1)?.[1]).toMatchObject({ streamId: `${a}-one`, pcm: '', final: true });
    expect(w.stop).not.toHaveBeenCalled();
    await service.transcribe(b, 'two', '', true); await service.close(b);
  });
  it('a voice the library lacks is spoken in the fallback, on the warm worker, and the result names the voice used', async () => {
    const w = worker(), service = new VoiceService(async () => library, () => w), owner = service.open();
    await service.warm(owner, 'pocket');
    await expect(service.synth(owner, 'Hello', 'missing', () => {}, 'marius')).resolves.toMatchObject({ parts: 1, voice: 'marius', missing: 'missing' });
    expect(w.request.mock.calls.at(-1)?.[1]).toMatchObject({ voice: 'marius', reference: null });
    expect(w.stop).not.toHaveBeenCalled(); await service.stop();
  });
  it('with no usable fallback named, a missing voice is spoken in the first stock voice', async () => {
    const w = worker(), service = new VoiceService(async () => library, () => w), owner = service.open();
    await expect(service.synth(owner, 'Hello', 'missing', () => {})).resolves.toMatchObject({ voice: 'azelma', missing: 'missing' });
    await expect(service.synth(owner, 'Hello', 'missing', () => {}, 'gone-too')).resolves.toMatchObject({ voice: 'azelma' });
    await service.stop();
  });
  it('a custom voice the library has is spoken with its own reference clip, and nothing is reported missing', async () => {
    const w = worker(), service = new VoiceService(async () => library, () => w), owner = service.open();
    const result = await service.synth(owner, 'Hello', 'voice_custom', () => {}, 'marius');
    expect(result).toMatchObject({ voice: 'voice_custom' }); expect(result).not.toHaveProperty('missing');
    expect(w.request.mock.calls.at(-1)?.[1]).toMatchObject({ voice: 'voice_custom', reference: CLIP });
    await service.stop();
  });
  it('an empty library is a plain error, never a silent line; the detail goes to the log', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const service = new VoiceService(async () => ({ ...library, voices: [] }), () => worker()), owner = service.open();
    await expect(service.synth(owner, 'Hello', 'azelma', () => {}, 'azelma')).rejects.toThrow(VOICE_LIBRARY_BROKEN);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ detail: expect.stringContaining('no Pocket voices') }), expect.any(String));
    warn.mockRestore();
    await service.stop();
  });
  it('the catalog flags custom voices and never carries a reference path', async () => {
    const catalog = await new VoiceService(async () => library, () => worker()).catalog();
    expect(catalog.voices).toEqual([
      { id: 'azelma', label: 'Azelma', license: 'CC-BY-4.0', custom: false },
      { id: 'marius', label: 'Marius', custom: false },
      { id: 'voice_custom', label: 'My voice', custom: true },
    ]);
    expect(JSON.stringify(catalog)).not.toMatch(/reference|my-voice\.wav/);
  });
  it('a conversation in a missing voice warns once, through the daemon logger, with the ids as fields and never in the message', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {}), console_ = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const service = new VoiceService(async () => library, () => worker()), owner = service.open(), other = service.open();
    for (const phrase of ['One.', 'Two.', 'Three.']) await service.synth(owner, phrase, 'voice_gone', () => {}, 'marius');
    await service.synth(other, 'Another session, same pair.', 'voice_gone', () => {}, 'marius');
    expect(warn).toHaveBeenCalledTimes(1);
    const [fields, message] = warn.mock.calls[0] as unknown as [object, string];
    expect(fields).toEqual({ wanted: 'voice_gone', spokenWith: 'marius' });
    expect(message).not.toMatch(/voice_gone|marius/);
    // A different pair is its own line; a voice the library has is none.
    await service.synth(owner, 'Four.', 'voice_gone', () => {}, 'azelma');
    await service.synth(owner, 'Five.', 'marius', () => {}, 'azelma');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[1]![0]).toEqual({ wanted: 'voice_gone', spokenWith: 'azelma' });
    expect(console_).not.toHaveBeenCalled();
    await service.stop(); warn.mockRestore(); console_.mockRestore();
  });
  it('the warning is bounded: an over-long wanted id is cut, and past the cap of distinct pairs nothing more is logged', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const service = new VoiceService(async () => library, () => worker()), owner = service.open();
    await service.synth(owner, 'Long.', 'x'.repeat(500), () => {}, 'marius');
    expect((warn.mock.calls[0]![0] as unknown as { wanted: string }).wanted).toHaveLength(MISSING_VOICE_ID_LOG_CHARS);
    for (let i = 0; i < MISSING_VOICE_LOG_PAIRS + 5; i++) await service.synth(owner, 'Next.', `gone-${i}`, () => {}, 'marius');
    expect(warn).toHaveBeenCalledTimes(MISSING_VOICE_LOG_PAIRS);
    await service.stop(); warn.mockRestore();
  });
  it('waits for an exiting worker before loading a replacement for a new owner', async () => {
    const first = worker(), second = worker();
    let release!: () => void;
    first.stop.mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    const factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const service = new VoiceService(async () => assets, factory);
    const a = service.open(); await service.warm(a, 'pocket');
    const closing = service.close(a);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const b = service.open(), warming = service.warm(b, 'pocket');
    await Promise.resolve(); expect(factory).toHaveBeenCalledTimes(1);
    release(); await closing; await warming;
    expect(factory).toHaveBeenCalledTimes(2); await service.stop();
  });
  it('serializes two speakers on one warm worker, with request-scoped packets', async () => {
    const w = worker(), factory = vi.fn(() => w), service = new VoiceService(async () => assets, factory);
    const a = service.open(), b = service.open(), first = vi.fn(), second = vi.fn();
    await Promise.all([service.synth(a, 'First.', 'azelma', first), service.synth(b, 'Second.', 'azelma', second)]);
    expect(factory).toHaveBeenCalledTimes(1); expect(first).toHaveBeenCalledTimes(1); expect(second).toHaveBeenCalledTimes(1);
    expect(w.request.mock.calls.map(call => call[0])).toEqual(['load', 'synth', 'synth']);
    await service.close(a); expect(w.stop).not.toHaveBeenCalled(); await service.close(b); expect(w.stop).toHaveBeenCalledTimes(1);
  });
  it('rejects missing final duration and releases failed workers before retry', async () => {
    const w = worker(); w.request.mockImplementation(async (method, _params, audio) => {
      if (method === 'synth') { audio?.(packet()); return { streamed: true, parts: 1 } as never; } return {};
    });
    const service = new VoiceService(async () => assets, () => w), owner = service.open();
    await expect(service.synth(owner, 'Hello.', 'azelma', () => {})).rejects.toThrow('Incomplete');
    expect(w.stop).toHaveBeenCalledTimes(1); await service.stop();
  });
  it('closing an owner interrupts inference and queued work never enters that worker', async () => {
    const w = worker(); let rejectActive!: (error: Error) => void;
    w.request.mockImplementation(async method => method === 'synth' ? new Promise((_resolve, reject) => { rejectActive = reject; }) : {});
    w.stop.mockImplementation(async () => { rejectActive?.(new Error('stopped')); });
    const service = new VoiceService(async () => assets, () => w), owner = service.open();
    const first = service.synth(owner, 'First.', 'azelma', () => {}).catch(String);
    const second = service.synth(owner, 'Second.', 'azelma', () => {}).catch(String);
    await vi.waitFor(() => expect(rejectActive).toBeTypeOf('function'));
    await service.close(owner); await Promise.all([first, second]);
    expect(w.request.mock.calls.filter(call => call[0] === 'synth')).toHaveLength(1);
  });
  it('keeps final empty audio meaningful and refuses reusing a finalized thought', async () => {
    const w = worker(); w.request.mockImplementation(async method => method === 'transcribe' ? { text: 'go', asrMs: 1 } : {});
    const service = new VoiceService(async () => assets, () => w), owner = service.open();
    await service.transcribe(owner, 'one', packet().pcm, false);
    await service.transcribe(owner, 'one', '', true);
    await expect(service.transcribe(owner, 'one', packet().pcm, false)).rejects.toThrow('retired');
    expect(w.request.mock.calls.filter(call => call[0] === 'transcribe')).toHaveLength(2); await service.stop();
  });
  it('surfaces discovery failure without starting another engine', async () => {
    const factory = vi.fn(), service = new VoiceService(async () => { throw new Error('contract not published'); }, factory);
    await expect(service.synth(service.open(), 'Hello', 'azelma', () => {})).rejects.toThrow('not published');
    expect(factory).not.toHaveBeenCalled(); await service.stop();
  });
  it('rejects bad sequence, non-finite samples and oversized packets', () => {
    expect(() => validatePacket(packet(), 1)).toThrow('out-of-order');
    expect(() => validatePacket({ ...packet(), pcm: Buffer.from(new Float32Array([NaN, 0]).buffer).toString('base64') }, 0)).toThrow('Non-finite');
    expect(() => validatePacket({ ...packet(), pcm: Buffer.alloc(96004).toString('base64') }, 0)).toThrow();
  });
});
describe('speech timing (ruling V-T)', () => {
  it('records one LT1 voice.pocket.load step per worker spawn, never per phrase', async () => {
    const first = worker(), second = worker();
    first.request.mockImplementation(async (method: string) => { if (method === 'synth') throw new Error('worker died'); return {}; });
    const loadStep = vi.fn(), factory = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const service = new VoiceService(async () => assets, factory, { loadStep }), owner = service.open();
    await expect(service.synth(owner, 'Hello', 'azelma', () => {})).rejects.toThrow('worker died');
    await service.synth(owner, 'Hello', 'azelma', () => {});
    await service.synth(owner, 'Hello again', 'azelma', () => {});
    expect(factory).toHaveBeenCalledTimes(2);
    expect(loadStep).toHaveBeenCalledTimes(2);
    for (const [step] of loadStep.mock.calls) {
      expect(step).toMatchObject({ v: 1, evt: 'loadStep', source: 'daemon', step: 'voice.pocket.load' });
      expect(step.run).toMatch(/^daemon-[0-9a-z]+\.voice\.pocket$/);
      expect(step.durationMs).toBeGreaterThanOrEqual(0);
    }
    await service.stop();
  });
  it('records no load step when the worker never loads', async () => {
    const w = worker(); w.request.mockImplementation(async (method: string) => { if (method === 'load') throw new Error('no runtime'); return {}; });
    const loadStep = vi.fn(), service = new VoiceService(async () => assets, () => w, { loadStep }), owner = service.open();
    await expect(service.warm(owner, 'nemotron')).rejects.toThrow('no runtime');
    expect(loadStep).not.toHaveBeenCalled(); await service.stop();
  });
  it('puts the per-phrase and per-append latencies on the shared tracker', async () => {
    const w = worker();
    w.request.mockImplementation(async (method: string, _params?: object, audio?: (v: unknown) => void) => {
      if (method === 'synth') { audio?.(packet()); return complete; }
      if (method === 'transcribe') return { text: 'word', asrMs: 1 };
      return {};
    });
    const latency = { record: vi.fn() }, service = new VoiceService(async () => assets, () => w, { latency }), owner = service.open();
    await service.synth(owner, 'Hello', 'azelma', () => {});
    await service.transcribe(owner, 'one', packet().pcm, true);
    expect(latency.record.mock.calls.map(([metric]) => metric)).toEqual(['tts.firstPcm', 'tts.fullSynthesis', 'asr.recognition']);
    for (const [, ms] of latency.record.mock.calls) expect(ms).toBeGreaterThanOrEqual(0);
    await service.stop();
  });
  it('takes a recorded latency only under the closed metric list', () => {
    const latency = { record: vi.fn() }, service = new VoiceService(async () => assets, () => worker(), { latency });
    expect(service.recordLatency('tts.firstPlayback', 245)).toBe(true);
    expect(service.recordLatency('model.load', 10)).toBe(false);
    expect(service.recordLatency('tts.playbackEnd', -1)).toBe(false);
    expect(service.recordLatency('tts.playbackEnd', Number.NaN)).toBe(false);
    expect(latency.record.mock.calls).toEqual([['tts.firstPlayback', 245]]);
  });
});
