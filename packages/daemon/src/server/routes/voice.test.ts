import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { voiceRoutes } from './voice.js';
import { VoiceService } from '../../voice/service.js';
import { VoiceLibraryUnavailable } from '../../voice/library.js';
import { VOICE_INSTALL_DOWNLOAD_BYTES, VOICE_LIBRARY_MISSING, VOICE_NOT_INSTALLED_ACTION, VOICE_NOT_INSTALLED_REASON, type VoiceInstallSnapshot } from '@nakama/contracts/voice';
import { installLocalControlGuard } from '../localControl.js';
import { LatencyTracker } from '../../avatar/latencyTracker.js';
import { logger } from '../../core/logger.js';
import { MIC_EVENT_BURST, MIC_EVENT_REFILL_MS, MIC_SENTENCE } from '../../voice/micEvents.js';

const snapshot = (over: Partial<VoiceInstallSnapshot> = {}): VoiceInstallSnapshot => ({
  installed: true, source: 'nakama', state: 'done', bytesDone: 1, bytesTotal: 1, downloadBytes: VOICE_INSTALL_DOWNLOAD_BYTES, diskBytes: 2, question: 'q', ...over,
});
async function setup(latency = new LatencyTracker(), installed = true) {
  const app = Fastify();
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3747, panelPort: 1447 });
  await app.register(websocket);
  const service = new VoiceService(undefined, undefined, { latency });
  vi.spyOn(service, 'installSnapshot').mockResolvedValue(snapshot(installed ? {} : { installed: false, source: 'none', state: 'idle', bytesDone: 0 }));
  vi.spyOn(service, 'installVoice').mockResolvedValue(undefined);
  vi.spyOn(service, 'catalog').mockResolvedValue({ sourceCommit: 'test', voices: [{ id: 'azelma', label: 'Azelma' }] } as never);
  vi.spyOn(service, 'synth').mockImplementation(async (_owner, _text, _voice, emit) => {
    emit({ sequence: 0, pcm: 'AAAAAA==', sampleRate: 24000, duration: 1 / 24000 });
    return { parts: 1, duration: 1 / 24000 } as never;
  });
  await voiceRoutes(app, { service }); await app.ready();
  return { app, service, latency };
}
describe('voice routes', () => {
  it('streams PCM only to the requesting socket and releases each owner on disconnect', async () => {
    const { app, service } = await setup();
    const closed = vi.spyOn(service, 'close');
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const a = new WebSocket(address.replace('http:', 'ws:') + '/api/voice/session', { origin: 'http://127.0.0.1:1447' });
    const b = new WebSocket(address.replace('http:', 'ws:') + '/api/voice/session', { origin: 'http://127.0.0.1:1447' });
    await Promise.all([once(a, 'open'), once(b, 'open')]);
    const received: unknown[] = [], other: unknown[] = [];
    a.on('message', raw => received.push(JSON.parse(raw.toString())));
    b.on('message', raw => other.push(JSON.parse(raw.toString())));
    a.send(JSON.stringify({ id: 1, method: 'synth', text: 'Hi', voice: 'azelma' }));
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(received[0]).toMatchObject({ id: 1, event: 'audio' });
    expect(other).toEqual([]);
    a.close(); b.close();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(2));
    await app.close();
  });
  it('returns a named unavailable-library error and validates timing inputs', async () => {
    const { app, service } = await setup();
    vi.mocked(service.catalog).mockRejectedValue(new VoiceLibraryUnavailable('missing'));
    const response = await app.inject('/api/voice/catalog');
    expect(response.statusCode).toBe(503); expect(response.json().error).toBe(VOICE_LIBRARY_MISSING);
    const timing = await app.inject({ method: 'POST', url: '/api/voice/timing', payload: { run: 'x', step: 'unknown' } });
    expect(timing.statusCode).toBe(400);
    await app.close();
  });
  it('lands a page timing POST on the shared latency tracker and refuses any other metric', async () => {
    const { app, latency } = await setup();
    const post = (step: string, durationMs = 245) => app.inject({ method: 'POST', url: '/api/voice/timing', payload: { run: 'page-1', step, startEpochMs: 1_700_000_000_000, durationMs } });
    expect((await post('tts.firstPlayback')).statusCode).toBe(200);
    expect((await post('tts.firstPcm')).statusCode).toBe(400); // the daemon times its own; a page cannot post it
    expect((await post('voice.pocket.load')).statusCode).toBe(400);
    expect((await post('tts.playbackEnd', -5)).statusCode).toBe(400);
    expect(Object.keys(latency.all())).toEqual(['tts.firstPlayback']);
    expect(latency.stats('tts.firstPlayback')).toMatchObject({ count: 1, max: 245 });
    await app.close();
  });
  it('writes one daemon log line per mic event, in the frozen shape, and refuses free text', async () => {
    const { app } = await setup();
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined as never);
    const post = (payload: object) => app.inject({ method: 'POST', url: '/api/voice/event', payload });
    expect((await post({ evt: 'speech.lost', why: 'playback', persona: 'tovar', text: 'never logged' })).statusCode).toBe(200);
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0]).toEqual([{ evt: 'speech.lost', why: 'playback', persona: 'tovar' }, MIC_SENTENCE['speech.lost']]);
    expect((await post({ evt: 'mic.closed', why: 'the dragon said hello' })).statusCode).toBe(400);
    expect(info).toHaveBeenCalledTimes(1);
    info.mockRestore(); await app.close();
  });
  it('caps accepted mic event lines: sustained repetition logs one burst, then one warning, then refuses', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { app } = await setup();
      const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined as never);
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined as never);
      const post = () => app.inject({ method: 'POST', url: '/api/voice/event', payload: { evt: 'mic.closed', why: 'streamer' } });
      const codes: number[] = [];
      for (let i = 0; i < MIC_EVENT_BURST + 200; i++) codes.push((await post()).statusCode);
      expect(codes.filter(code => code === 200)).toHaveLength(MIC_EVENT_BURST);
      expect(codes.slice(MIC_EVENT_BURST).every(code => code === 429)).toBe(true);
      expect(info).toHaveBeenCalledTimes(MIC_EVENT_BURST);
      expect(warn).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(MIC_EVENT_REFILL_MS);
      expect((await post()).statusCode).toBe(200); expect(info).toHaveBeenCalledTimes(MIC_EVENT_BURST + 1);
      expect((await post()).statusCode).toBe(429); expect(warn).toHaveBeenCalledTimes(2);
      info.mockRestore(); warn.mockRestore(); await app.close();
    } finally { vi.useRealTimers(); }
  });
  it('the mic wanted state (C7b): read, set, a 400 for a bad body, and every change on the socket', async () => {
    const { app } = await setup();
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined as never);
    expect((await app.inject({ url: '/api/voice/mic' })).json()).toEqual({ on: false, seq: 0 });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const ws = new WebSocket(address.replace('http:', 'ws:') + '/ws/voice-mic', { origin: 'http://127.0.0.1:1447' });
    const seen: unknown[] = [];
    ws.on('message', raw => seen.push(JSON.parse(raw.toString())));
    await vi.waitFor(() => expect(seen).toEqual([{ on: false, seq: 0 }]));
    const put = (payload: unknown) => app.inject({ method: 'PUT', url: '/api/voice/mic', payload: payload as object });
    expect((await put({ on: true })).json()).toEqual({ on: true, seq: 1 });
    expect((await put({ on: true, origin: 'page-1' })).json()).toEqual({ on: true, seq: 1 });
    expect((await put({ on: false, origin: 'page-1' })).json()).toEqual({ on: false, seq: 2, origin: 'page-1' });
    for (const bad of [{}, { on: 'yes' }, { on: true, origin: 'not plain!' }]) expect((await put(bad)).statusCode).toBe(400);
    await vi.waitFor(() => expect(seen).toEqual([{ on: false, seq: 0 }, { on: true, seq: 1 }, { on: false, seq: 2, origin: 'page-1' }]));
    expect(info.mock.calls.filter(([line]) => (line as { evt?: string }).evt === 'mic.wanted')).toEqual([
      [{ evt: 'mic.wanted', on: true, by: 'tray' }, 'The mic was asked on.'],
      [{ evt: 'mic.wanted', on: false, by: 'page' }, 'The mic was asked off.'],
    ]);
    ws.close(); info.mockRestore(); await app.close();
  });
  it('answers the "voice is installed" fact and starts the install on POST, at once, with its size', async () => {
    const { app, service } = await setup(undefined, false);
    const got = (await app.inject({ url: '/api/voice/install' })).json();
    expect(got).toMatchObject({ installed: false, source: 'none', state: 'idle', downloadBytes: VOICE_INSTALL_DOWNLOAD_BYTES });
    expect(service.installVoice).not.toHaveBeenCalled();
    const posted = await app.inject({ method: 'POST', url: '/api/voice/install' });
    expect(posted.statusCode).toBe(200); expect(service.installVoice).toHaveBeenCalledTimes(1);
    await app.close();
  });
  it('refuses to turn the mic on while the voice is not installed, with the plain reason; off stays allowed', async () => {
    const { app } = await setup(undefined, false);
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined as never);
    const on = await app.inject({ method: 'PUT', url: '/api/voice/mic', payload: { on: true } });
    expect(on.statusCode).toBe(409);
    expect(on.json()).toEqual({ error: VOICE_NOT_INSTALLED_REASON, action: VOICE_NOT_INSTALLED_ACTION, installed: false });
    expect((await app.inject({ url: '/api/voice/mic' })).json()).toEqual({ on: false, seq: 0 });
    expect((await app.inject({ method: 'PUT', url: '/api/voice/mic', payload: { on: false } })).statusCode).toBe(200);
    expect(VOICE_NOT_INSTALLED_ACTION).toBe('Install voice engine');
    info.mockRestore(); await app.close();
  });
  it('rejects a foreign browser origin before opening a voice session', async () => {
    const { app, service } = await setup(); const open = vi.spyOn(service, 'open');
    const response = await app.inject({ url: '/api/voice/catalog', headers: { origin: 'https://untrusted.example' } });
    expect(response.statusCode).toBe(403); expect(open).not.toHaveBeenCalled(); await app.close();
  });
});
