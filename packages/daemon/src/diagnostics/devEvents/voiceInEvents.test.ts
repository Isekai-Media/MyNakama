/**
 * The voice-in subsystem's dev events (step 2): the hearing path and the spoken-turn route emit one
 * event per step under one trace, and with the flag off nothing is built, nothing listens and nothing is emitted.
 * Each test is named after the code it pins.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, connect } from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { DEV_EVENTS_PORT_ENV, type DevEventCode } from '@nakama/contracts/devEvents';
import { VoiceService } from '../../voice/service.js';
import type { PublishedVoiceLibrary } from '../../voice/library.js';
import { VoiceLibraryUnavailable } from '../../voice/library.js';
import { VOICE_LIBRARY_MISSING } from '@nakama/contracts/voice';
import { avatarRoutes } from '../../server/routes/avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';
import { DEFAULT_SECURITY_LAYER_CONFIG, type LayerDecision } from '../../security/layer/contract.js';
import { VoiceInTraces } from './voiceInTraces.js';
import { DevEventHub } from './hub.js';
import { devEventsFromEnv } from './compose.js';
import { voiceTurnTrigger } from './voiceTurnTrigger.js';

const assets = { voices: [], sourceCommit: 'test' } as unknown as PublishedVoiceLibrary;
const pcm = Buffer.from(new Float32Array([0.1, -0.1]).buffer).toString('base64');
const SAID = 'the dragon should wave at chat';
function worker(answer: () => Promise<unknown> = async () => ({ text: SAID, asrMs: 3 })) {
  return { request: vi.fn(async (method: string) => (method === 'transcribe' ? answer() : {})), stop: vi.fn(async () => {}) };
}
function recorder() {
  const events: { code: DevEventCode; trace: string }[] = [];
  return { events, sink: { emit: (code: DevEventCode, trace: string) => { events.push({ code, trace }); } } };
}

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); app = undefined; vi.clearAllMocks(); });

async function route(o: { devVoice?: { sink: { emit(code: DevEventCode, trace: string): void }; traces: VoiceInTraces }; result?: object; decision?: LayerDecision; noConversation?: boolean } = {}) {
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, {
    hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus(),
    ...(o.noConversation ? {} : { conversation: { converse: vi.fn(async () => o.result ?? { ok: true, reply: 'Hi.' }) } as never }),
    ...(o.decision ? { securityLayer: { check: () => o.decision!, config: () => DEFAULT_SECURITY_LAYER_CONFIG } } : {}),
    ...(o.devVoice ? { devVoice: o.devVoice as never } : {}),
  });
  await app.ready();
  return (text: string, trace?: string) => app!.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text, ...(trace ? { trace } : {}) } });
}

describe('the hearing path', () => {
  it('VOICE_LIBRARY_READ, NEMOTRON_HEARD and VOICE_SENTENCE_HEARD: a final sentence lights the library, the worker and the service under one new trace', async () => {
    const { events, sink } = recorder(), traces = new VoiceInTraces();
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink, traces } }), owner = service.open();
    await service.transcribe(owner, 'one', pcm, true);
    expect(events.map(e => e.code)).toEqual(['VOICE_LIBRARY_READ', 'NEMOTRON_HEARD', 'VOICE_SENTENCE_HEARD']);
    expect(new Set(events.map(e => e.trace)).size).toBe(1);
    expect(events[0]!.trace).toMatch(/^t-[0-9a-f]{12}$/);
    await service.stop();
  });
  it('a partial that goes through emits nothing', async () => {
    const { events, sink } = recorder();
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink, traces: new VoiceInTraces() } }), owner = service.open();
    await service.transcribe(owner, 'one', pcm, false);
    expect(events).toEqual([]);
    await service.stop();
  });
  it('VOICE_LIBRARY_UNAVAILABLE: a library that cannot be read lights the contract red', async () => {
    const { events, sink } = recorder();
    const service = new VoiceService(async () => { throw new VoiceLibraryUnavailable('missing'); }, () => worker(), { voiceIn: { sink, traces: new VoiceInTraces() } });
    await expect(service.transcribe(service.open(), 'one', pcm, true)).rejects.toThrow(VOICE_LIBRARY_MISSING);
    expect(events.map(e => e.code)).toEqual(['VOICE_LIBRARY_UNAVAILABLE']);
    await service.stop();
  });
  it('NEMOTRON_FAILED: a bad answer from the hearing worker lights the worker red', async () => {
    const { events, sink } = recorder();
    const service = new VoiceService(async () => assets, () => worker(async () => ({ nope: true })), { voiceIn: { sink, traces: new VoiceInTraces() } });
    await expect(service.transcribe(service.open(), 'one', pcm, true)).rejects.toThrow('Invalid Nemotron result');
    expect(events.map(e => e.code)).toEqual(['NEMOTRON_BAD_RESULT', 'NEMOTRON_FAILED']); // the point, and the node beside it
    await service.stop();
  });
  it('NEMOTRON_FAILED: a worker that fails to load lights the worker red', async () => {
    const { events, sink } = recorder();
    const w = worker(); w.request.mockImplementation(async (method: string) => { if (method === 'load') throw new Error('Voice worker failed'); return {}; });
    const service = new VoiceService(async () => assets, () => w, { voiceIn: { sink, traces: new VoiceInTraces() } });
    await expect(service.transcribe(service.open(), 'one', pcm, true)).rejects.toThrow('Voice worker failed');
    expect(events.map(e => e.code)).toEqual(['NEMOTRON_RESTARTED', 'NEMOTRON_FAILED']); // a failed worker retires every open thought
    await service.stop();
  });
  it('a failed partial emits nothing: only a final`s failure is an event', async () => {
    const { events, sink } = recorder();
    const service = new VoiceService(async () => assets, () => worker(async () => ({ nope: true })), { voiceIn: { sink, traces: new VoiceInTraces() } });
    await expect(service.transcribe(service.open(), 'one', pcm, false)).rejects.toThrow('Invalid Nemotron result');
    await expect(service.transcribe(service.open(), 'one', 'abc', false)).rejects.toThrow('Invalid recognition encoding');
    expect(events).toEqual([]);
    await service.stop();
  });
  it('VOICE_REQUEST_REFUSED: audio in the wrong shape lights the service red', async () => {
    const { events, sink } = recorder();
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink, traces: new VoiceInTraces() } });
    await expect(service.transcribe(service.open(), 'one', 'abc', true)).rejects.toThrow('Invalid recognition encoding');
    expect(events.map(e => e.code)).toEqual(['VOICE_REQUEST_REFUSED']);
    await service.stop();
  });
});

describe('the spoken turn', () => {
  it('TURN_RECEIVED, LAYER_NOT_COMPOSED, POOL_ANSWERED and TURN_ANSWERED: the turn joins the heard sentence; the whole chain is green under one trace', async () => {
    const { events, sink } = recorder(), traces = new VoiceInTraces();
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink, traces } });
    await service.transcribe(service.open(), 'one', pcm, true);
    const post = await route({ devVoice: { sink, traces } });
    expect((await post(`hey nakama ${SAID}`)).statusCode).toBe(200);
    expect(events.map(e => e.code)).toEqual(['VOICE_LIBRARY_READ', 'NEMOTRON_HEARD', 'VOICE_SENTENCE_HEARD',
      'TURN_RECEIVED', 'LAYER_NOT_COMPOSED', 'POOL_ANSWERED', 'TURN_ANSWERED']);
    expect(new Set(events.map(e => e.trace)).size).toBe(1);
    await service.stop();
  });
  it('TURN_RECEIVED by echo: a final`s result carries its trace, and a turn echoing it joins exactly', async () => {
    const { events, sink } = recorder(), traces = new VoiceInTraces();
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink, traces } });
    const heard = await service.transcribe(service.open(), 'one', pcm, true);
    expect(heard.trace).toBe(events[0]!.trace);
    const post = await route({ devVoice: { sink, traces } });
    // The page reworded nothing here, but the join no longer needs the words: the echo alone is exact.
    expect((await post('words the daemon never heard', heard.trace)).statusCode).toBe(200);
    expect(events.find(e => e.code === 'TURN_RECEIVED')?.trace).toBe(heard.trace);
    expect(events.map(e => e.code)).not.toContain('TURN_UNJOINED');
    await service.stop();
  });
  it('the same sentence said twice within a minute gives 2 distinct traces, each turn joined to its own', async () => {
    const { events, sink } = recorder(), traces = new VoiceInTraces();
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink, traces } }), owner = service.open();
    const first = await service.transcribe(owner, 'one', pcm, true);
    const second = await service.transcribe(owner, 'two', pcm, true);
    expect(first.trace).not.toBe(second.trace);
    const post = await route({ devVoice: { sink, traces } });
    await post(SAID, first.trace);
    await post(SAID, second.trace);
    expect(events.filter(e => e.code === 'TURN_RECEIVED').map(e => e.trace)).toEqual([first.trace, second.trace]);
    await service.stop();
  });
  it('a final`s result carries no trace with the flag off: the page has nothing to echo', async () => {
    const service = new VoiceService(async () => assets, () => worker());
    expect(await service.transcribe(service.open(), 'one', pcm, true)).toEqual({ text: SAID, asrMs: 3 });
    await service.stop();
  });
  it('TURN_UNJOINED: a turn with no heard sentence starts its own trace', async () => {
    const { events, sink } = recorder();
    const post = await route({ devVoice: { sink, traces: new VoiceInTraces() } });
    await post('typed, never heard');
    expect(events.map(e => e.code)).toEqual(['TURN_UNJOINED', 'LAYER_NOT_COMPOSED', 'POOL_ANSWERED', 'TURN_ANSWERED']);
  });
  it('POOL_NO_PERSONA: a turn with no persona On lights the pool and the conversation red', async () => {
    const { events, sink } = recorder();
    const post = await route({ devVoice: { sink, traces: new VoiceInTraces() }, result: { ok: false, error: 'no avatar-enabled persona' } });
    expect((await post('hello')).statusCode).toBe(502);
    expect(events.map(e => e.code).slice(-2)).toEqual(['POOL_NO_PERSONA', 'TURN_FAILED']);
  });
  it('LAYER_ALLOWED, LAYER_DROPPED and LAYER_HELD: a composed layer lights its own fate', async () => {
    for (const [decision, code] of [[{ kind: 'allow', text: 'hello' }, 'LAYER_ALLOWED'], [{ kind: 'drop', reason: 'injection' }, 'LAYER_DROPPED'],
      [{ kind: 'hold', reason: 'injection', text: 'hello' }, 'LAYER_HELD']] as const) {
      const { events, sink } = recorder();
      const post = await route({ devVoice: { sink, traces: new VoiceInTraces() }, decision: decision as unknown as LayerDecision });
      await post('hello');
      expect(events[1]!.code).toBe(code);
      await app!.close(); app = undefined;
    }
  });
  it('TURN_UNAVAILABLE: a turn with no conversation wired lights the route red', async () => {
    const { events, sink } = recorder();
    const post = await route({ devVoice: { sink, traces: new VoiceInTraces() }, noConversation: true });
    expect((await post('hello')).statusCode).toBe(503);
    expect(events.map(e => e.code)).toEqual(['TURN_UNAVAILABLE']);
  });
  it('no event carries the words: the hub log and the wire hold codes, ids and times only', async () => {
    const hub = new DevEventHub(), traces = new VoiceInTraces();
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink: hub, traces } });
    await service.transcribe(service.open(), 'one', pcm, true);
    const post = await route({ devVoice: { sink: hub, traces } });
    await post(SAID);
    const wire = JSON.stringify(hub.recent()) + JSON.stringify(log.info.mock.calls);
    expect(hub.recent()).toHaveLength(7);
    expect(wire).not.toMatch(/dragon|wave|chat\b|Hi\./);
    for (const event of hub.recent()) expect(Object.keys(event).sort()).toEqual(['at', 'code', 'service', 'state', 'trace', 'v']);
    await service.stop();
  });
});

describe('a reader that throws', () => {
  it('never reaches the hearing or the turn it watches: the hearing resolves and the turn replies', async () => {
    const hub = new DevEventHub(), traces = new VoiceInTraces();
    hub.subscribe(() => { throw new Error('reader broke'); });
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink: hub, traces } });
    await expect(service.transcribe(service.open(), 'one', pcm, true)).resolves.toEqual({ text: SAID, asrMs: expect.any(Number), trace: expect.stringMatching(/^t-[0-9a-f]{12}$/) });
    const post = await route({ devVoice: { sink: hub, traces } });
    const res = await post(SAID);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, reply: 'Hi.' });
    expect(hub.recent().map(e => e.code)).toEqual(['VOICE_LIBRARY_READ', 'NEMOTRON_HEARD', 'VOICE_SENTENCE_HEARD',
      'TURN_RECEIVED', 'LAYER_NOT_COMPOSED', 'POOL_ANSWERED', 'TURN_ANSWERED']);
    expect(log.warn).toHaveBeenCalledWith(expect.anything(), 'dev event reader failed');
    await service.stop();
  });
});

describe('the test trigger', () => {
  it('hears the fixture on its own session, posts the text as a turn, and reports the joined trace', async () => {
    const { events, sink } = recorder(), traces = new VoiceInTraces();
    const service = new VoiceService(async () => assets, () => worker(), { voiceIn: { sink, traces } });
    const post = await route({ devVoice: { sink, traces } });
    const fire = voiceTurnTrigger({ voice: service, converse: async (text, trace) => ({ status: (await post(text, trace)).statusCode }) });
    const out = await fire(pcm);
    expect(out).toEqual({ trace: events[0]!.trace, status: 200 });
    expect(events.every(e => e.trace === out.trace)).toBe(true);
    expect(events.map(e => e.code)).toContain('TURN_RECEIVED');
    await service.stop();
  });
});

describe('the flag', () => {
  it('reads only a whole port from 1024 to 65535', () => {
    for (const raw of [undefined, '', 'abc', '80', '0', '70000', '4711x']) expect(devEventsFromEnv({ [DEV_EVENTS_PORT_ENV]: raw })).toBeNull();
    expect(devEventsFromEnv({ [DEV_EVENTS_PORT_ENV]: '4711' })?.port).toBe(4711);
  });
  it('a taken dev port never stops the boot: one warning, no server, and the sink still writes the ring', async () => {
    const taken = createServer();
    const port = await new Promise<number>(resolve => taken.listen(0, '127.0.0.1', () => resolve((taken.address() as { port: number }).port)));
    try {
      const dev = devEventsFromEnv({ [DEV_EVENTS_PORT_ENV]: String(port) })!;
      await expect(dev.open(async () => ({ trace: null, status: 204 }))).resolves.toBeNull();
      expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ port }), `dev events off: port ${port} unavailable`);
      dev.voiceIn.sink.emit('TURN_RECEIVED', 't-000000000001');
      expect(dev.hub.recent()).toHaveLength(1);
    } finally { await new Promise<void>(resolve => taken.close(() => resolve())); }
  });
  it('off: nothing listens on the port and the voice-in path emits nothing', async () => {
    const port = await new Promise<number>(resolve => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => resolve(p)); }); });
    expect(devEventsFromEnv({})).toBeNull();
    const refused = await new Promise<boolean>(resolve => { const c = connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); resolve(false); }); c.on('error', () => resolve(true)); });
    expect(refused).toBe(true);
    const service = new VoiceService(async () => assets, () => worker());
    await service.transcribe(service.open(), 'one', pcm, true);
    await expect(service.transcribe(service.open(), 'one', 'abc', true)).rejects.toThrow();
    const post = await route();
    await post(SAID);
    expect(log.info.mock.calls.some(call => JSON.stringify(call).includes('devEvent'))).toBe(false);
    await service.stop();
  });
});
