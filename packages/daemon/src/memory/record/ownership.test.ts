/**
 * The memory review's findings 1, 3 and 4: every saved row belongs to the say, the
 * sentence and the session it came from.
 *   1. a say's identity is unique across daemon lifetimes, so a restart never files new speech under an old row;
 *   3. words already spoken keep their mic link when the turn then fails, is skipped, or was held and released;
 *   4. a digest is saved under the session it was requested for, never the one running when it is answered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { EventBus } from '../../core/eventBus.js';
import type { MicSentenceEvent } from '../../core/events.js';
import { AvatarHub } from '../../avatar/hub.js';
import { AvatarChannel } from '../../avatar/avatarChannel.js';
import { avatarRoutes, type MicSecurityLayer } from '../../server/routes/avatar.js';
import { DEFAULT_SECURITY_LAYER_CONFIG } from '../../security/layer/contract.js';
import { SecurityLayerLog } from '../../security/layer/log.js';
import { Scientist } from '../secondBrain/jobs.js';
import { MemoryDb } from './store.js';
import { Recorder, startRecording } from './recorder.js';
import { StreamSessions } from './session.js';

let dir: string;
const closers: Array<() => void> = [];
let app: FastifyInstance | undefined;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-ownership-test-')); });
afterEach(async () => {
  await app?.close(); app = undefined;
  for (const c of closers.splice(0)) { try { c(); } catch { /* closed */ } }
  rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks();
});
const file = () => join(dir, 'nakama-memory.db');
const openStore = () => { const d = MemoryDb.open({ path: file() }); closers.push(() => d.close()); return d; };
const replies = (d: MemoryDb) => d.db.all<{ session_id: string | null; persona_id: string | null; ext_id: string; reply_to: string | null; text: string }>(
  "SELECT session_id, persona_id, ext_id, reply_to, text FROM entries WHERE kind = 'reply' ORDER BY id");

describe('1. a say is its own row across daemon lifetimes', () => {
  /** One daemon's lifetime: a fresh hub, its say lane and its recorder, against the store it was given. */
  function daemon(db: MemoryDb, personaId: string, sessionId: string) {
    const bus = new EventBus();
    const recorder = new Recorder({ bus, db, sessions: { current: () => ({ id: sessionId }) } });
    const hub = new AvatarHub({ bus });
    hub.attachChannel(new AvatarChannel({ send: (cmd) => hub.broadcast(cmd) }));
    const sent: string[] = [];
    hub.addClient((msg) => { const c = JSON.parse(msg) as { cmd: string; sayId: string }; if (c.cmd === 'say') sent.push(c.sayId); });
    return {
      /** A line with no id of its own (a greeting, an alert, a thought), heard phrase by phrase. Returns the id it was given. */
      say(line: string, phrases: string[]): string {
        hub.send({ v: 1, cmd: 'say', text: line }, { personaId, source: 'alert' });
        const id = sent.at(-1)!;
        phrases.forEach((text, index) => hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayPhrase', id, index, text, startedAt: 1000 + index })));
        hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayDone', id }));
        return id;
      },
      stop: () => recorder.dispose(),
    };
  }

  it('two fresh hubs against one store, each speaking its first unnamed say: two rows, each with its own persona and session', () => {
    const first = MemoryDb.open({ path: file() });
    const before = daemon(first, 'tovar', 'stream-a');
    const a = before.say('Welcome in.', ['Welcome in.']);
    before.stop();
    first.abandon(); // the daemon stops; the next one opens the same file

    const after = daemon(openStore(), 'yuna', 'stream-b');
    const b = after.say('Thanks for the follow! You are great.', ['Thanks for the follow!', 'You are great.']);

    expect(b).not.toBe(a);
    const d = openStore();
    expect(replies(d).map((r) => [r.persona_id, r.session_id, r.text])).toEqual([
      ['tovar', 'stream-a', 'Welcome in.'],
      ['yuna', 'stream-b', 'Thanks for the follow! You are great.'],
    ]);
  });

  it('a hub never gives two says the same id, and no two hubs share one', () => {
    const d = openStore();
    const one = daemon(d, 'tovar', 'stream-a'), two = daemon(d, 'tovar', 'stream-a');
    const ids = [one.say('One.', []), one.say('Two.', []), two.say('One.', []), two.say('Two.', [])];
    expect(new Set(ids).size).toBe(4);
  });
});

describe('3. words already spoken keep their mic link when the turn then fails', () => {
  type Link = { onSay: (id: string) => void };
  const phrase = (replyId: string, text: string) => ({ type: 'spoken.utterance' as const, personaId: 'yuna', replyId, phraseIndex: 0, text, startedAt: 2000, source: 'conversation' as const });

  /** The mic route and a recorder on one bus. `turn` is the conversation: it may speak (tell the link, and the phrase is heard), then end as it likes. */
  async function mic(turn: (link: Link, heard: (id: string, text: string) => void) => Promise<{ ok: boolean; reply?: string; error?: string }>, securityLayer?: MicSecurityLayer) {
    const bus = new EventBus();
    const d = openStore();
    new Recorder({ bus, db: d, sessions: { current: () => null } });
    const events: MicSentenceEvent[] = [];
    bus.subscribe((e) => { if (e.type === 'mic.sentence') events.push(e); });
    const heard = (id: string, text: string): void => bus.publish(phrase(id, text));
    app = Fastify();
    await app.register(websocket);
    await avatarRoutes(app, { hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus,
      conversation: { converse: (_t: string, _v: unknown, link: Link) => turn(link, heard) } as never, ...(securityLayer ? { securityLayer } : {}) });
    await app.ready();
    const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text: 'hello dragon' } });
    const micId = (): string => d.db.get<{ ext_id: string }>("SELECT ext_id FROM entries WHERE kind = 'mic'")!.ext_id;
    return { res, d, events, micId, links: () => d.db.all('SELECT reply_id FROM reply_links') };
  }
  const speakThen = (end: () => Promise<{ ok: boolean; reply?: string; error?: string }>) =>
    async (link: Link, heard: (id: string, text: string) => void) => { link.onSay('say-1'); heard('say-1', 'Hello there.'); return end(); };

  it.each([
    ['the pool fails', async () => ({ ok: false, error: 'conversation failed' }), 'failed'],
    ['the turn throws', async () => { throw new Error('boom'); }, 'failed'],
    ['the turn ends with no reply', async () => ({ ok: true, reply: '' }), 'skipped'],
  ] as const)('a phrase is spoken, then %s: the phrase’s row names the mic sentence', async (_name, end, reason) => {
    const f = await mic(speakThen(end as never));
    expect(f.events.at(-1)).toMatchObject({ fate: 'unanswered', reason, replyIds: ['say-1'] });
    expect(replies(f.d).map((r) => [r.ext_id, r.reply_to])).toEqual([['say-1', f.micId()]]);
  });

  it('a phrase that starts playing after the turn failed is still named', async () => {
    const bus: { heard?: (id: string, text: string) => void } = {};
    const f = await mic(async (link, heard) => { link.onSay('say-late'); bus.heard = heard; return { ok: false, error: 'conversation failed' }; });
    bus.heard!('say-late', 'Hello there.');
    expect(replies(f.d).map((r) => [r.ext_id, r.reply_to])).toEqual([['say-late', f.micId()]]);
  });

  it('the same through the release of a held sentence', async () => {
    const held = new SecurityLayerLog();
    const f = await mic(speakThen(async () => ({ ok: false, error: 'conversation failed' })),
      { check: () => ({ kind: 'hold', reason: 'held_for_review', text: 'hello dragon' }), config: () => DEFAULT_SECURITY_LAYER_CONFIG, log: held });
    expect(f.res.statusCode).toBe(202);
    expect(replies(f.d)).toEqual([]); // held: nothing was said yet
    expect(held.release(held.held()[0]!.id)).toBe(true);
    await vi.waitFor(() => expect(f.events.at(-1)).toMatchObject({ fate: 'unanswered', reason: 'failed', afterHold: true, replyIds: ['say-1'] }));
    expect(replies(f.d).map((r) => [r.ext_id, r.reply_to])).toEqual([['say-1', f.micId()]]);
  });

  it('a failure with no phrase spoken still links nothing', async () => {
    const f = await mic(async () => ({ ok: false, error: 'conversation failed' }));
    expect(f.events.at(-1)).toMatchObject({ fate: 'unanswered', reason: 'failed' });
    expect(f.events.at(-1)).not.toHaveProperty('replyIds');
    expect(f.links()).toEqual([]);
  });
});

describe('4. a digest is saved under the session it describes', () => {
  const PLAIN = { open: '::SAY::', close: '::DONE::', skip: '::PASS::' };

  /** A daemon's recording with a stream tracker, and the Data Scientist's digest job whose answer the test holds back
   *  (the hourly `requestDigest` is retired: the session digest job keeps its promise, the owner taken at the start). */
  function digesting() {
    const bus = new EventBus();
    const ids = ['stream-a', 'stream-b'];
    const sessions = new StreamSessions({ bus, newId: () => ids.shift()! });
    const rec = startRecording({ path: file(), bus, sessions })!;
    closers.push(() => rec.close());
    let answer!: (r: { ok: boolean; reply?: string }) => void;
    const submit = vi.fn(() => new Promise<{ ok: boolean; reply?: string }>((resolve) => { answer = resolve; }));
    const meta = new Map<string, string>();
    const scientist = new Scientist({
      submit, gate: {} as never, index: { ready: () => true, count: () => 0 } as never,
      record: () => rec.reader, meta: { get: (k) => meta.get(k) ?? null, set: (k, v) => { meta.set(k, v); } },
      isOn: () => true, markers: () => PLAIN,
      timers: () => ({ passEveryMs: 0, digestEveryMs: 60_000 }),
      digest: {
        owner: () => rec.summaryOwner(),
        previous: () => null,
        save: (text, owner) => rec.saveSummary(text, owner, PLAIN),
      },
    });
    closers.push(() => scientist.stop());
    const request = async () => {
      bus.publish({ type: 'chat.message', chat: { id: 'c-1', ts: Date.now(), platform: 'twitch', userId: 'u-viewer', username: 'viewer', displayName: 'viewer', message: 'the boss fight is hard' } } as never);
      rec.flush();
      scientist.tick();
      return scientist.idle();
    };
    const saved = () => { const d = openStore(); return d.db.all('SELECT session_id, text FROM stream_summaries ORDER BY id'); };
    return { sessions, rec, request, submit, answer: (r: { ok: boolean; reply?: string }) => answer(r), saved };
  }

  it('stream A ends and B starts while the digest is answering: the summary is saved under A, and B’s context never reads it', async () => {
    const f = digesting();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    const pending = f.request();
    await vi.waitFor(() => expect(f.submit).toHaveBeenCalled());
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 2000 });
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 3000 });
    expect(f.sessions.current()?.id).toBe('stream-b');
    f.answer({ ok: true, reply: 'Stream A talked about the boss fight.' });
    await pending;
    expect(f.saved()).toEqual([{ session_id: 'stream-a', text: 'Stream A talked about the boss fight.' }]);
    expect(f.rec.newestSummary()).toBeNull(); // B is running: A's summary is not B's
  });

  it('A ends with no B: the summary is still saved under A, and A’s session reads it', async () => {
    const f = digesting();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    const pending = f.request();
    await vi.waitFor(() => expect(f.submit).toHaveBeenCalled());
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 2000 });
    expect(f.sessions.current()).toBeNull();
    f.answer({ ok: true, reply: 'Stream A talked about the boss fight.' });
    await pending;
    expect(f.saved()).toEqual([{ session_id: 'stream-a', text: 'Stream A talked about the boss fight.' }]);
    expect(openStore().newestSummary('stream-a')?.text).toBe('Stream A talked about the boss fight.');
    expect(openStore().newestSummary(null)).toBeNull();
  });

  it.each([
    ['a failed turn', { ok: false }],
    ['a turn with no reply (a tool-using data turn is delivered as an empty skip)', { ok: true, reply: '' }],
  ])('%s saves nothing', async (_name, result) => {
    const f = digesting();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    const pending = f.request();
    await vi.waitFor(() => expect(f.submit).toHaveBeenCalled());
    f.answer(result);
    await pending;
    expect(f.saved()).toEqual([]);
  });
});
