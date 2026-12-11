/**
 * The voice-chat pipeline's dev events (Dev Suite v1, step 2): each failure point the daemon notices on the voice-in
 * and voice-out lines is forced here through the real code and lights its own code, under the turn's trace where a
 * turn owns it. Each test is named after the code it pins; the last block proves every code in the table has one.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { DEV_EVENT_CODES, type DevEventCode } from '@nakama/contracts/devEvents';
import { MIC_EVENT_ROUTE } from '@nakama/contracts/voice';
import { VoiceService, voiceFailureCodes } from '../../voice/service.js';
import { VoiceLibraryUnavailable, type PublishedVoiceLibrary } from '../../voice/library.js';
import { WORKER_TIMED_OUT } from '../../voice/worker.js';
import { voiceRoutes, micDevCode } from '../../server/routes/voice.js';
import { avatarRoutes } from '../../server/routes/avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { AvatarChannel } from '../../avatar/avatarChannel.js';
import { EventBus } from '../../core/eventBus.js';
import { DEFAULT_SECURITY_LAYER_CONFIG } from '../../security/layer/contract.js';
import { VoiceInTraces } from './voiceInTraces.js';
import { SayTraces, sayObserver, SAY_TRACES_KEPT } from './voiceOut.js';

const assets = { voices: [{ id: 'azelma', label: 'Azelma', reference: null }], sourceCommit: 'test' } as unknown as PublishedVoiceLibrary;
const pcm = Buffer.from(new Float32Array([0.1, -0.1]).buffer).toString('base64');
const packet = () => ({ sequence: 0, pcm, sampleRate: 24000, duration: 2 / 24000 });
const complete = { streamed: true, parts: 1, duration: 2 / 24000 };
const TRACE = 't-00000000beef';
function recorder() {
  const events: { code: DevEventCode; trace: string }[] = [];
  return { events, codes: () => events.map(e => e.code), sink: { emit: (code: DevEventCode, trace: string) => { events.push({ code, trace }); } } };
}
type Answer = (method: string, params?: { voice?: string }, audio?: (v: unknown) => void) => Promise<unknown>;
const worker = (answer: Answer) => ({ request: vi.fn(answer), stop: vi.fn(async () => {}) });
const speaks: Answer = async (method, _p, audio) => { if (method === 'synth') { audio?.(packet()); return complete; } return {}; };
/** A service with dev events on, and reply line `c-1` of a traced turn (as the converse route ties it). */
function devService(answer: Answer, library: () => Promise<PublishedVoiceLibrary> = async () => assets) {
  const r = recorder(), says = new SayTraces();
  says.link('c-1', TRACE);
  const service = new VoiceService(library, () => worker(answer), { voiceIn: { sink: r.sink, traces: new VoiceInTraces(), says } });
  return { ...r, says, service, owner: service.open() };
}
const hearing = (answer: Answer) => devService(answer);

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); app = undefined; vi.clearAllMocks(); });

describe('voice in: the hearing line, each failure point', () => {
  it('NEMOTRON_LOAD_SLOW: a load that runs out of time lights the engine`s load-slow point', async () => {
    const t = hearing(async method => { if (method === 'load') throw new Error(`load${WORKER_TIMED_OUT}`); return {}; });
    await expect(t.service.transcribe(t.owner, 'one', pcm, true)).rejects.toThrow('timed out');
    expect(t.codes()).toEqual(['NEMOTRON_LOAD_SLOW', 'NEMOTRON_FAILED']);
    await t.service.stop();
  });
  it('NEMOTRON_BAD_RESULT: an answer that is not text with a time', async () => {
    const t = hearing(async method => (method === 'transcribe' ? { text: 5 } : {}));
    await expect(t.service.transcribe(t.owner, 'one', pcm, true)).rejects.toThrow('Invalid Nemotron result');
    expect(t.codes()).toEqual(['NEMOTRON_BAD_RESULT', 'NEMOTRON_FAILED']);
    await t.service.stop();
  });
  it('NEMOTRON_RESTARTED: a worker that fails mid-sentence retires the thought', async () => {
    const t = hearing(async method => { if (method === 'transcribe') throw new Error('Voice worker closed'); return {}; });
    await expect(t.service.transcribe(t.owner, 'one', pcm, true)).rejects.toThrow('Voice worker closed');
    expect(t.codes()).toEqual(['NEMOTRON_RESTARTED', 'NEMOTRON_FAILED']);
    await t.service.stop();
  });
  it('VOICE_SESSION_LIMIT: a connection that opened too many thoughts', async () => {
    const t = hearing(async () => ({ text: 'x', asrMs: 1 }));
    const retired = (t.service as unknown as { retired: Set<string> }).retired;
    for (let i = 0; i < 4096; i++) retired.add(`old-${i}`); // the state a long session reaches
    await expect(t.service.transcribe(t.owner, 'one', pcm, true)).rejects.toThrow('session limit');
    expect(t.codes()).toEqual(['VOICE_SESSION_LIMIT', 'VOICE_REQUEST_REFUSED']);
    await t.service.stop();
  });
  it('VOICE_QUEUE_FULL: the seventeenth waiting request of one kind is refused', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const t = hearing(async method => { if (method === 'transcribe') await gate; return { text: 'x', asrMs: 1 }; });
    const waiting = Array.from({ length: 16 }, (_, i) => t.service.transcribe(t.owner, `s${i}`, pcm, false).catch(() => undefined));
    await expect(t.service.transcribe(t.owner, 'late', pcm, true)).rejects.toThrow('queue full');
    expect(t.codes()).toEqual(['VOICE_QUEUE_FULL', 'VOICE_REQUEST_REFUSED']);
    release(); await Promise.all(waiting); await t.service.stop();
  });
  it('a library failure that names its point lights it beside the node code (the library suite pins each point)', () => {
    expect(voiceFailureCodes(new VoiceLibraryUnavailable('broken', 'integrity'), 'nemotron')).toEqual(['LIBRARY_INTEGRITY', 'VOICE_LIBRARY_UNAVAILABLE']);
    expect(voiceFailureCodes(new VoiceLibraryUnavailable('missing', 'not-published'), 'pocket')).toEqual(['LIBRARY_NOT_PUBLISHED', 'VOICE_LIBRARY_UNAVAILABLE']);
    expect(voiceFailureCodes(new VoiceLibraryUnavailable('broken'), 'nemotron')).toEqual(['VOICE_LIBRARY_UNAVAILABLE']);
  });
});

describe('voice out: the speech engine, under the reply line`s trace', () => {
  it('POCKET_SPOKE: a phrase of a traced reply line streams, under the turn`s trace', async () => {
    const t = devService(speaks);
    await t.service.synth(t.owner, 'Hello there.', 'azelma', () => {}, undefined, 'c-1');
    expect(t.events).toEqual([{ code: 'POCKET_SPOKE', trace: TRACE }]);
    await t.service.stop();
  });
  it('VOICE_FALLBACK: a voice the library lacks speaks in the fallback, and says so', async () => {
    const t = devService(speaks);
    await t.service.synth(t.owner, 'Hello there.', 'gone-voice', () => {}, undefined, 'c-1');
    expect(t.codes()).toEqual(['POCKET_SPOKE', 'VOICE_FALLBACK']);
    await t.service.stop();
  });
  it('POCKET_FAILED: the speech worker answers with an error', async () => {
    const t = devService(async method => { if (method === 'synth') throw new Error('Pocket exploded'); return {}; });
    await expect(t.service.synth(t.owner, 'Hello.', 'azelma', () => {}, undefined, 'c-1')).rejects.toThrow('Pocket exploded');
    expect(t.events).toEqual([{ code: 'POCKET_FAILED', trace: TRACE }]);
    await t.service.stop();
  });
  it('POCKET_LOAD_SLOW: a phrase that does not finish in time', async () => {
    const t = devService(async method => { if (method === 'synth') throw new Error(`synth${WORKER_TIMED_OUT}`); return {}; });
    await expect(t.service.synth(t.owner, 'Hello.', 'azelma', () => {}, undefined, 'c-1')).rejects.toThrow('timed out');
    expect(t.codes()).toEqual(['POCKET_LOAD_SLOW']);
    await t.service.stop();
  });
  it('POCKET_NO_VOICES: a library with no voice at all', async () => {
    const t = devService(speaks, async () => ({ ...assets, voices: [] }) as unknown as PublishedVoiceLibrary);
    await expect(t.service.synth(t.owner, 'Hello.', 'azelma', () => {}, undefined, 'c-1')).rejects.toThrow();
    expect(t.codes()).toEqual(['POCKET_NO_VOICES']);
    await t.service.stop();
  });
  it('POCKET_BAD_AUDIO: a packet out of order', async () => {
    const t = devService(async (method, _p, audio) => { if (method === 'synth') { audio?.({ ...packet(), sequence: 3 }); return complete; } return {}; });
    await expect(t.service.synth(t.owner, 'Hello.', 'azelma', () => {}, undefined, 'c-1')).rejects.toThrow('out-of-order');
    expect(t.codes()).toEqual(['POCKET_BAD_AUDIO']);
    await t.service.stop();
  });
  it('a reply settles under its own trace even when the lane has moved on to the next reply', async () => {
    const B = 't-0000000000b2';
    let finishA!: () => void;
    const t = devService(async (method, params, audio) => {
      if (method !== 'synth') return {};
      if ((params as { text?: string })?.text === 'Line A.') await new Promise<void>(resolve => { finishA = resolve; });
      audio?.(packet()); return complete;
    });
    t.says.link('c-2', B);
    const a = t.service.synth(t.owner, 'Line A.', 'azelma', () => {}, undefined, 'c-1'); // A starts synthesizing
    await vi.waitFor(() => expect(finishA).toBeTypeOf('function'));
    // The lane's safety timeout moves on: B's line is now the one being spoken, and A's line is forgotten.
    t.says.forget('c-1');
    const b = t.service.synth(t.owner, 'Line B.', 'azelma', () => {}, undefined, 'c-2');
    finishA(); await a; await b;
    expect(t.events).toEqual(expect.arrayContaining([{ code: 'POCKET_SPOKE', trace: TRACE }, { code: 'POCKET_SPOKE', trace: B }]));
    expect(t.events).toHaveLength(2);
    await t.service.stop();
  });
  it('a failure settles under its own request`s trace too, and a voice preview (no say id) takes no conversation trace', async () => {
    const t = devService(async method => { if (method === 'synth') throw new Error('Pocket exploded'); return {}; });
    await expect(t.service.synth(t.owner, 'Line A.', 'azelma', () => {}, undefined, 'c-1')).rejects.toThrow();
    await expect(t.service.synth(t.owner, 'A preview.', 'azelma', () => {})).rejects.toThrow();
    expect(t.events[0]).toEqual({ code: 'POCKET_FAILED', trace: TRACE });
    expect(t.events[1]!.code).toBe('POCKET_FAILED');
    expect(t.events[1]!.trace).not.toBe(TRACE); // a fresh trace of its own
    t.events.length = 0;
    const p = devService(speaks);
    await p.service.synth(p.owner, 'A preview.', 'azelma', () => {}); // a preview that speaks lights nothing
    await p.service.synth(p.owner, 'A preview.', 'azelma', () => {}, undefined, 'c-unknown');
    expect(p.events).toEqual([]);
    await t.service.stop(); await p.service.stop();
  });
  it('a muted voice is no failure: nothing is lit', async () => {
    const t = devService(speaks);
    await t.service.setMode('muted');
    await expect(t.service.synth(t.owner, 'Hello.', 'azelma', () => {}, undefined, 'c-1')).rejects.toThrow('muted');
    expect(t.events).toEqual([]);
    await t.service.stop();
  });
});

describe('the voice socket and the page-told mic events', () => {
  async function voiceApp() {
    const r = recorder();
    const service = new VoiceService(async () => assets, () => worker(speaks), { voiceIn: { sink: r.sink, traces: new VoiceInTraces() } });
    app = Fastify(); await app.register(websocket); await voiceRoutes(app, { service }); await app.ready();
    return { ...r, service };
  }
  const closed = (ws: { on(e: 'close', f: (code: number) => void): void }) => new Promise<number>(resolve => ws.on('close', resolve));
  it('VOICE_OFF: a socket opened while voice is off is closed and lit', async () => {
    const t = await voiceApp();
    await t.service.setMode('off');
    const ws = await app!.injectWS('/api/voice/session');
    expect(await closed(ws)).toBe(1008);
    expect(t.codes()).toEqual(['VOICE_OFF']);
  });
  it('VOICE_BAD_REQUEST: a request not in the expected shape closes the socket and is lit', async () => {
    const t = await voiceApp();
    const ws = await app!.injectWS('/api/voice/session');
    const end = closed(ws);
    ws.send('not json');
    expect(await end).toBe(1008);
    expect(t.codes()).toEqual(['VOICE_BAD_REQUEST']);
  });
  it('VOICE_CLIENT_SLOW: a page that falls behind on audio is closed and lit', async () => {
    const t = await voiceApp();
    const ws = await app!.injectWS('/api/voice/session', {}, { onInit: socket => {
      // The server side of the same socket sees a backlog over its bound (the page reads too slowly).
      Object.defineProperty(socket, 'bufferedAmount', { get: () => 0 });
    } });
    const server = [...(app!.websocketServer.clients as Set<{ bufferedAmount: number }>)][0]!;
    Object.defineProperty(server, 'bufferedAmount', { get: () => 3_000_000 });
    const end = closed(ws);
    ws.send(JSON.stringify({ id: 1, method: 'synth', text: 'Hello.', voice: 'azelma' }));
    expect(await end).toBe(1013);
    expect(t.codes()).toContain('VOICE_CLIENT_SLOW');
  });
  it('MIC_EVENTS_CAPPED: a page that floods mic events is capped, and the cap is lit once', async () => {
    const t = await voiceApp();
    const line = { evt: 'mic.opened', why: 'streamer' };
    for (let i = 0; i < 60; i++) await app!.inject({ method: 'POST', url: MIC_EVENT_ROUTE, payload: line });
    expect(t.codes()).toEqual(['MIC_EVENTS_CAPPED']);
  });
  it('MIC_STOPPED, TALK_STATUS_UNKNOWN, AUDIO_SUSPENDED and VOICE_CONNECT_SLOW: the page`s own failures it tells the daemon', async () => {
    const t = await voiceApp();
    for (const payload of [{ evt: 'mic.closed', why: 'speech-lost' }, { evt: 'mic.closed', why: 'status' },
      { evt: 'speech.lost', why: 'suspended' }, { evt: 'speech.lost', why: 'timeout' }, { evt: 'mic.closed', why: 'streamer' }]) {
      expect((await app!.inject({ method: 'POST', url: MIC_EVENT_ROUTE, payload })).statusCode).toBe(200);
    }
    expect(t.codes()).toEqual(['MIC_STOPPED', 'TALK_STATUS_UNKNOWN', 'AUDIO_SUSPENDED', 'VOICE_CONNECT_SLOW']);
    expect(micDevCode({ evt: 'speech.back', why: 'returned' })).toBeNull();
  });
});

describe('voice out: the say lane, by say id, under the turn`s trace', () => {
  function lane(o: { voice?: 'on' | 'muted'; clients?: number; failing?: boolean } = {}) {
    const r = recorder(), says = new SayTraces();
    const hub = new AvatarHub({ bus: new EventBus() });
    const channel = new AvatarChannel({ send: cmd => hub.broadcast(cmd) });
    hub.attachChannel(channel);
    hub.observeSay(sayObserver(r.sink, says));
    const sent: string[] = [];
    const conns = Array.from({ length: o.clients ?? 1 }, () => hub.addClient(msg => { if (o.failing) throw new Error('socket gone'); sent.push(msg); }, 'listen'));
    if (o.voice === 'muted') hub.setVoiceMode('muted');
    says.link('c-1', TRACE);
    return { ...r, says, hub, channel, conns, sent };
  }
  it('SAY_ON_LANE and SPOKEN_ENDED: the traced reply line takes the lane, the page speaks it and ends', () => {
    const t = lane();
    t.hub.send({ v: 1, cmd: 'say', text: 'Hello there.', sayId: 'c-1' });
    expect(t.says.trace('c-1')).toBe(TRACE); // the speech engine names the line's phrases by this, from the page's echo
    t.hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id: 'c-1' }), t.conns[0]);
    expect(t.events).toEqual([{ code: 'SAY_ON_LANE', trace: TRACE }, { code: 'SPOKEN_ENDED', trace: TRACE }]);
    expect(t.says.size).toBe(0);
    t.channel.dispose();
  });
  it('an untraced line (an alert, a filler) lights nothing', () => {
    const t = lane();
    t.hub.send({ v: 1, cmd: 'say', text: 'A new follower!', sayId: 's-alert' });
    expect(t.events).toEqual([]);
    expect(t.says.trace('s-alert')).toBeUndefined();
    t.channel.dispose();
  });
  it('SAY_NOBODY_LISTENING: the line takes the lane with no page connected', () => {
    const t = lane({ clients: 0 });
    t.hub.send({ v: 1, cmd: 'say', text: 'Hello there.', sayId: 'c-1' });
    expect(t.codes()).toEqual(['SAY_ON_LANE', 'SAY_NOBODY_LISTENING']);
    t.channel.dispose();
  });
  it('SAY_SEND_FAILED: the line cannot be written to the page`s socket', () => {
    const t = lane({ failing: true });
    t.hub.send({ v: 1, cmd: 'say', text: 'Hello there.', sayId: 'c-1' });
    expect(t.codes()).toEqual(['SAY_ON_LANE', 'SAY_SEND_FAILED']);
    t.channel.dispose();
  });
  it('SAY_NOT_VOICED: with voice muted the line is shown and not spoken', () => {
    const t = lane({ voice: 'muted' });
    t.hub.send({ v: 1, cmd: 'say', text: 'Hello there.', sayId: 'c-1' });
    expect(t.codes()).toEqual(['SAY_NOT_VOICED']);
    t.channel.dispose();
  });
  it('SAY_NOTHING_SPEAKABLE: a line with nothing left once cleaned is not spoken', () => {
    const t = lane();
    t.hub.send({ v: 1, cmd: 'say', text: '🐉🐉', sayId: 'c-1' });
    expect(t.codes()).toEqual(['SAY_NOTHING_SPEAKABLE']);
    t.channel.dispose();
  });
  it('RENDERER_ERROR and RENDERER_CLOSED: a page`s own error and its close, each under a trace of its own', () => {
    const t = lane();
    t.hub.onTelemetry(JSON.stringify({ v: 1, evt: 'error', detail: 'model failed' }), t.conns[0]);
    t.hub.removeClient(t.conns[0]!.id);
    expect(t.codes()).toEqual(['RENDERER_ERROR', 'RENDERER_CLOSED']);
    expect(t.events.every(e => e.trace !== TRACE)).toBe(true);
    t.channel.dispose();
  });
  it('an observer that throws never reaches the mouth', () => {
    const hub = new AvatarHub({ bus: new EventBus() });
    hub.observeSay(() => { throw new Error('observer broke'); });
    const sent: string[] = []; hub.addClient(msg => sent.push(msg), 'listen');
    hub.send({ v: 1, cmd: 'say', text: 'Hello there.', sayId: 'c-1' });
    expect(sent).toHaveLength(1);
    expect(log.warn).toHaveBeenCalledWith(expect.anything(), 'say observer failed');
  });
  it('keeps a bounded number of reply lines', () => {
    const says = new SayTraces();
    for (let i = 0; i < SAY_TRACES_KEPT + 10; i++) says.link(`c-${i}`, TRACE);
    expect(says.size).toBe(SAY_TRACES_KEPT);
  });
});

describe('the spoken turn hands its reply on', () => {
  async function turn(o: { converse: (text: string, voice: unknown, link?: { onSay(id: string): void }) => Promise<unknown>; hold?: boolean }) {
    const r = recorder(), traces = new VoiceInTraces(), says = new SayTraces();
    const trace = traces.heard('wave at the chat');
    let release: (() => void) | undefined;
    app = Fastify(); await app.register(websocket);
    await avatarRoutes(app, {
      hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus(),
      conversation: { converse: vi.fn(o.converse) } as never,
      devVoice: { sink: r.sink, traces, says } as never,
      ...(o.hold ? { securityLayer: {
        check: () => ({ kind: 'hold', reason: 'review', text: 'wave at the chat' }), config: () => DEFAULT_SECURITY_LAYER_CONFIG,
        log: { hold: (_c: unknown, _e: unknown, run: () => void) => { release = run; return { id: 'h1' }; }, record: () => undefined },
      } as never } : {}),
    });
    await app.ready();
    const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text: 'wave at the chat', trace } });
    return { ...r, says, trace, res, release: () => release?.() };
  }
  it('REPLY_HANDED: each line of the answer is tied to the turn`s trace for the mouth', async () => {
    const t = await turn({ converse: async (_t, _v, link) => { link?.onSay('c-a'); link?.onSay('c-b'); return { ok: true, reply: 'Hi. Ok.' }; } });
    expect(t.res.statusCode).toBe(200);
    expect(t.codes()).toEqual(['TURN_RECEIVED', 'LAYER_NOT_COMPOSED', 'REPLY_HANDED', 'REPLY_HANDED', 'POOL_ANSWERED', 'TURN_ANSWERED']);
    expect(t.says.trace('c-a')).toBe(t.trace);
    expect(t.says.trace('c-b')).toBe(t.trace);
  });
  it('LAYER_RELEASE_FAILED: a held sentence released, whose turn then fails', async () => {
    const t = await turn({ hold: true, converse: async () => { throw new Error('the CLI fell over'); } });
    expect(t.res.statusCode).toBe(202);
    t.release();
    await vi.waitFor(() => expect(t.codes()).toContain('LAYER_RELEASE_FAILED'));
    expect(t.events.find(e => e.code === 'LAYER_RELEASE_FAILED')?.trace).toBe(t.trace);
  });
});

describe('the code table', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const pins = [
    ...readdirSync(here).filter(name => name.endsWith('.test.ts')).map(name => readFileSync(join(here, name), 'utf8')),
    readFileSync(join(here, '../../voice/library.test.ts'), 'utf8'),
  ].join('\n');
  it('every code has a pinned test named after it', () => {
    const unpinned = Object.keys(DEV_EVENT_CODES).filter(code => !new RegExp(`it\\('[^']*\\b${code}\\b`).test(pins));
    expect(unpinned).toEqual([]);
  });
  // The registry lives in the Dev Suite, so the join itself (each point is a real failure point on the box's
  // pipelines, each code's node is in the box) is checked there: `tools/validate.mjs` via `tools/codeJoin.mjs`.
  it('every point has the registry failure id`s form `<from>-><to>!<key>` (the Dev Suite validator joins each to the registry)', () => {
    for (const entry of Object.values(DEV_EVENT_CODES) as { point?: string }[]) {
      if (entry.point) expect(entry.point).toMatch(/^[a-z]+\.[a-z0-9]+\.[a-z0-9]+->[a-z]+\.[a-z0-9]+\.[a-z0-9]+![a-z-]+$/);
    }
  });
});

describe('the reply trigger (the brain`s stand-in for the voice-out half)', () => {
  it('REPLY_HANDED by trigger: POST /trigger/reply hands the fixture line to the mouth under the given trace, header required', async () => {
    const { startDevEventServer } = await import('./server.js');
    const { replyTrigger, REPLY_FIXTURE_LINE } = await import('./replyTrigger.js');
    const { DevEventHub } = await import('./hub.js');
    const hub = new DevEventHub(), says = new SayTraces(), spoken: [string, string][] = [];
    const server = await startDevEventServer({ port: 0, hub, reply: replyTrigger({ sink: hub, says, speak: (line, id) => { spoken.push([line, id]); } }) });
    try {
      const url = `http://127.0.0.1:${server.port}/trigger/reply`;
      expect((await fetch(url, { method: 'POST', body: '{}' })).status).toBe(403);
      const out = await (await fetch(url, { method: 'POST', headers: { 'x-nakama-dev': '1' }, body: JSON.stringify({ trace: TRACE }) })).json() as { trace: string; sayId: string };
      expect(out.trace).toBe(TRACE);
      expect(spoken).toEqual([[REPLY_FIXTURE_LINE, out.sayId]]);
      expect(out.sayId).toMatch(/^c-/);
      expect(says.trace(out.sayId)).toBe(TRACE);
      expect(hub.recent().map(e => [e.code, e.trace])).toEqual([['REPLY_HANDED', TRACE]]);
      const fresh = await (await fetch(url, { method: 'POST', headers: { 'x-nakama-dev': '1' }, body: JSON.stringify({ trace: 'not a trace' }) })).json() as { trace: string };
      expect(fresh.trace).toMatch(/^t-[0-9a-f]{12}$/);
    } finally { await server.close(); }
  });
});
