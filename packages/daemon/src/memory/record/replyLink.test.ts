/**
 * A reply names what it answered, and the live proof's small fixes.
 *   1. a spoken reply's row names the mic sentence it answered; no guessed links;
 *   2. a mention, a reply and a hide resolve within their platform;
 *   3. a stale session is closed at daemon start, never left open;
 *   4. a chat line is queued once, not twice;
 *   5. the integrity check says it ran.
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
import type { DaemonEvent, MicSentenceEvent, ReplyDraftEvent, ReplyWorkingEvent } from '../../core/events.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import { ChatStore } from '../../stream/chat/store.js';
import { ChatDispatcher, type SbSender } from '../../stream/chat/dispatcher.js';
import type { DecoderBlock } from '../../personas/decoder.js';
import type { PersonaConfig } from '../../personas/types.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import { ConversationService } from '../../avatar/conversation.js';
import { AvatarHub } from '../../avatar/hub.js';
import { avatarRoutes } from '../../server/routes/avatar.js';
import { ViewerStore } from '../viewers/store.js';
import { DEFAULT_SECURITY_LAYER_CONFIG } from '../../security/layer/contract.js';
import { SecurityLayerLog } from '../../security/layer/log.js';
import { openDb } from './engine.js';
import { MemoryDb, WRITE_QUEUE_MAX } from './store.js';
import { Recorder, RESUME_WINDOW_MS, startRecording } from './recorder.js';
import { StreamSessions } from './session.js';

let dir: string;
const closers: Array<() => void> = [];
let app: FastifyInstance | undefined;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-replylink-test-')); });
afterEach(async () => {
  await app?.close(); app = undefined;
  for (const c of closers.splice(0)) { try { c(); } catch { /* closed */ } }
  rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks(); vi.useRealTimers();
});
const file = () => join(dir, 'nakama-memory.db');
const openStore = (over: Partial<Parameters<typeof MemoryDb.open>[0]> = {}) => { const d = MemoryDb.open({ path: file(), ...over }); closers.push(() => d.close()); return d; };
const line = (id: string, over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id, ts: 1000, platform: 'twitch', userId: 'u1', username: 'viewer', displayName: 'Viewer', message: `line ${id}`, ...over });
function recording() {
  const bus = new EventBus();
  const d = openStore();
  new Recorder({ bus, db: d, sessions: { current: () => null } });
  const rows = () => d.db.all<Record<string, unknown>>('SELECT kind, platform, ext_id, reply_to, mention, hidden, text FROM entries ORDER BY id');
  return { bus, d, rows };
}
const spoken = (replyId: string, text: string, source: 'conversation' | 'thought' | 'alert' | 'chat' = 'conversation', phraseIndex = 0) =>
  ({ type: 'spoken.utterance' as const, personaId: 'yuna', replyId, phraseIndex, text, startedAt: 2000, source });
const mic = (id: string, replyIds: string[] | undefined, over: Partial<MicSentenceEvent> = {}): MicSentenceEvent =>
  ({ type: 'mic.sentence', id, personaId: 'yuna', text: `sentence ${id}`, heardAt: 1500, at: 1900, fate: 'answered', ...(replyIds ? { replyIds } : {}), ...over });

describe('1. a spoken reply names the mic sentence it answered', () => {
  describe('the conversation gives each spoken phrase of a reply its own id, and returns them', () => {
    function service(submit: (hooks: { onPhrase?: (p: string) => void; onInputConfirmed?: () => void }) => Promise<{ ok: boolean; reply?: string; ms: number }>) {
      const speak = vi.fn();
      const svc = new ConversationService({ pool: { submit: (_r: unknown, _p: unknown, hooks: never) => submit(hooks) }, speak, thinking: () => {} } as never);
      return { svc, speak };
    }

    const told = () => { const ids: string[] = []; return { ids, link: { onSay: (id: string) => { ids.push(id); } } }; };

    it('a reply spoken whole is one id, handed to the say path', async () => {
      const { svc, speak } = service(async () => ({ ok: true, reply: 'Hello there.', ms: 1 }));
      const t = told();
      const r = await svc.converse('hello dragon', undefined, t.link);
      expect(r).toEqual({ ok: true, reply: 'Hello there.' }); // the result itself is unchanged
      expect(t.ids).toHaveLength(1);
      expect(speak).toHaveBeenCalledWith('Hello there.', undefined, t.ids[0]);
    });

    it('without a link nothing changes: the say path is called exactly as before', async () => {
      const { svc, speak } = service(async () => ({ ok: true, reply: 'Hello there.', ms: 1 }));
      await svc.converse('hello dragon');
      expect(speak.mock.calls).toEqual([['Hello there.', undefined]]);
    });

    it('a reply spoken phrase by phrase is one id per phrase, in order; two sentences never share an id', async () => {
      const { svc, speak } = service(async (hooks) => { hooks.onPhrase?.('Hello.'); hooks.onPhrase?.('How are you?'); return { ok: true, reply: 'Hello. How are you?', ms: 1 }; });
      const a = told(), b = told();
      await svc.converse('one', undefined, a.link);
      await svc.converse('two', undefined, b.link);
      expect(a.ids).toHaveLength(2);
      expect(speak.mock.calls.slice(0, 2).map((c) => c[2])).toEqual(a.ids);
      expect(new Set([...a.ids, ...b.ids]).size).toBe(4);
    });

    it('a turn with no reply names none', async () => {
      const { svc } = service(async () => ({ ok: true, reply: '', ms: 1 }));
      const t = told();
      await svc.converse('hello', undefined, t.link);
      expect(t.ids).toEqual([]);
    });
  });

  it('the route puts the reply’s ids on the sentence’s event', async () => {
    const bus = new EventBus();
    const events: MicSentenceEvent[] = [];
    bus.subscribe((e) => { if (e.type === 'mic.sentence') events.push(e); });
    app = Fastify();
    await app.register(websocket);
    await avatarRoutes(app, { hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus,
      conversation: { converse: async (_t: string, _v: unknown, link: { onSay: (id: string) => void }) => { link.onSay('say-1'); link.onSay('say-2'); return { ok: true, reply: 'hi' }; } } as never });
    await app.ready();
    await app.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text: 'hello dragon' } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ fate: 'answered', replyIds: ['say-1', 'say-2'] });
  });

  it('a sentence heard, its reply saved naming it, whichever of the two is saved first', () => {
    const f = recording();
    f.bus.publish(spoken('say-1', 'Hello there.')); // the audio started before the turn settled
    f.bus.publish(mic('m1', ['say-1', 'say-2']));
    f.bus.publish(spoken('say-2', 'How are you?')); // and this phrase after
    expect(f.rows().filter((r) => r.kind === 'reply').map((r) => [r.ext_id, r.reply_to])).toEqual([['say-1', 'm1'], ['say-2', 'm1']]);
  });

  it('two sentences in a row: each reply names its own', () => {
    const f = recording();
    f.bus.publish(mic('m1', ['say-1']));
    f.bus.publish(mic('m2', ['say-2'], { heardAt: 1600 }));
    f.bus.publish(spoken('say-2', 'second answer'));
    f.bus.publish(spoken('say-1', 'first answer'));
    expect(Object.fromEntries(f.rows().filter((r) => r.kind === 'reply').map((r) => [r.text, r.reply_to]))).toEqual({ 'first answer': 'm1', 'second answer': 'm2' });
  });

  it('no guessed links: a greeting, an idle thought and an alert line are saved with none, even right after a sentence', () => {
    const f = recording();
    f.bus.publish(mic('m1', ['say-1']));
    f.bus.publish(spoken('s-greeting', 'I am here.'));
    f.bus.publish(spoken('s-thought', 'I wonder about clouds.', 'thought'));
    f.bus.publish(spoken('s-alert', 'Thanks for the follow!', 'alert'));
    expect(f.rows().filter((r) => r.kind === 'reply').map((r) => r.reply_to)).toEqual([null, null, null]);
  });

  it('a link survives a restart: the phrase that starts playing after it is still named', () => {
    const f = recording();
    f.bus.publish(mic('m1', ['say-late']));
    f.d.abandon();
    const d2 = openStore();
    const bus2 = new EventBus();
    new Recorder({ bus: bus2, db: d2, sessions: { current: () => null } });
    bus2.publish(spoken('say-late', 'a late phrase'));
    expect(d2.db.get("SELECT reply_to FROM entries WHERE kind = 'reply'")).toEqual({ reply_to: 'm1' });
  });

  it('a reply posted to chat still names its chat line', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish({ type: 'reply.sent', personaId: 'yuna', chatId: 'c1', platform: 'twitch', text: 'hi', action: 'Send', ts: 1100 });
    expect(f.rows()[1]).toMatchObject({ kind: 'reply', reply_to: 'c1' });
  });
});

describe('2. a mention, a reply and a hide land on their own platform’s line', () => {
  function twoPlatforms() {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('same-id', { platform: 'twitch', message: 'on twitch' }) });
    f.bus.publish({ type: 'chat.message', chat: line('same-id', { platform: 'kick', userId: 'k1', message: 'on kick' }) });
    return f;
  }

  it('with the platform known, the OLDER line (Twitch) is the one marked, replied to and hidden; Kick’s is untouched', () => {
    const f = twoPlatforms();
    f.bus.publish({ type: 'reply.working', personaId: 'yuna', chatId: 'same-id', platform: 'twitch', trigger: 'mention', ts: 1 });
    f.bus.publish({ type: 'reply.sent', personaId: 'yuna', chatId: 'same-id', platform: 'twitch', text: 'to twitch', action: 'Send', ts: 2 });
    f.bus.publish({ type: 'chat.hidden', ids: ['same-id'], lines: [{ id: 'same-id', platform: 'twitch' }] });
    const rows = f.rows();
    expect(rows.filter((r) => r.kind === 'chat').map((r) => [r.platform, r.mention, r.hidden])).toEqual([['twitch', 1, 1], ['kick', 0, 0]]);
    expect(rows.find((r) => r.kind === 'reply')).toMatchObject({ platform: 'twitch', reply_to: 'same-id' });
    f.bus.publish({ type: 'chat.restored', chats: [line('same-id', { platform: 'twitch' })], visibility: { session: 's', revision: 1, marks: [], events: [] } });
    expect(f.rows().filter((r) => r.kind === 'chat').map((r) => r.hidden)).toEqual([0, 0]);
    expect(f.d.status().bareIdLookups).toBe(0);
  });

  // Changed on purpose (the ruling on a review finding): it pinned "the newest line is taken".
  it('with the platform unknown and two lines sharing the id, neither is taken, and each such lookup is counted', () => {
    const f = twoPlatforms();
    f.bus.publish({ type: 'reply.working', personaId: 'yuna', chatId: 'same-id', trigger: 'mention', ts: 1 });
    f.bus.publish({ type: 'chat.hidden', ids: ['same-id'] });
    expect(f.rows().filter((r) => r.kind === 'chat').map((r) => [r.platform, r.mention, r.hidden])).toEqual([['twitch', 0, 0], ['kick', 0, 0]]);
    expect(f.d.status().bareIdLookups).toBe(2);
  });

  it('the chat store’s hide names the platform beside each id', async () => {
    const store = new ChatStore({});
    store.push(line('a', { platform: 'kick', userId: 'k1' }));
    store.push(line('b', { platform: 'kick', userId: 'k1' }));
    const hidden = await store.hide('a', 'user');
    expect(hidden).toMatchObject({ type: 'chat.hidden', ids: ['a', 'b'], lines: [{ id: 'a', platform: 'kick' }, { id: 'b', platform: 'kick' }] });
  });

  it('the dispatcher’s reply events carry the chat line’s platform', async () => {
    const bus = new EventBus();
    // A mention's reply is drafted (said) and never posted: the draft carries the platform, as a post did.
    const seen: Array<ReplyWorkingEvent | ReplyDraftEvent> = [];
    bus.subscribe((e: DaemonEvent) => { if (e.type === 'reply.working' || e.type === 'reply.draft') seen.push(e); });
    let listener: ((b: DecoderBlock) => void) | null = null;
    const persona = {
      id: 'p1', name: 'p1', displayName: 'p1', color: '#8b5cf6', enabled: true,
      cli: { command: 'mock', args: [], cwd: null, env: {} }, claudeMdPath: './CLAUDE.md',
      responseFormat: { openMarker: '::SAY::', closeMarker: '::DONE::', skipMarker: '::PASS::' },
      filters: { respondToMentions: ['cohost'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: [] },
      cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
      limits: { replyMaxChars: 400 }, streamerBot: { replyActionName: 'p1 Reply', messageArgName: 'message', prependName: true },
      memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
      commands: [], avatar: defaultAvatarConfig(), tts: { enabled: false }, sprite: { enabled: false },
    } as PersonaConfig;
    const mod = {
      persona, state: 'running' as const, recordChatLifecycle: vi.fn(),
      onDecoderBlock(cb: (b: DecoderBlock) => void) { listener = cb; return () => { listener = null; }; },
      write() { setTimeout(() => listener?.({ kind: 'reply', text: 'ok', closedAt: Date.now(), fallback: false }), 5); },
    };
    const sb: SbSender = { connected: true, async doActionAwait() { return { ok: true, status: 'ok' as const }; } };
    new ChatDispatcher({ bus, manager: { list: () => [mod] } as never, viewers: new ViewerStore({ viewersDir: join(dir, 'viewers') }), sb,
      security: { config: () => DEFAULT_SECURITY_LAYER_CONFIG, log: new SecurityLayerLog() }, viewerRecall: () => null });
    bus.publish({ type: 'chat.message', chat: line('k-1', { platform: 'kick', message: 'cohost hello' }) });
    await vi.waitFor(() => expect(seen.map((e) => e.type)).toEqual(['reply.working', 'reply.draft']), { timeout: 3000 });
    expect(seen.map((e) => e.platform)).toEqual(['kick', 'kick']);
  });
});

describe('3. a stale session is closed at daemon start', () => {
  function leftOpen(make: (d: MemoryDb) => void) {
    const first = MemoryDb.open({ path: file() });
    make(first);
    first.abandon();
    const bus = new EventBus();
    const sessions = new StreamSessions({ bus });
    const rec = startRecording({ path: file(), bus, sessions })!;
    closers.push(() => rec.close());
    return { sessions, open: () => openDb(file(), { readOnly: true }) };
  }

  it('a Streamer.bot session whose last row is older than the resume window is closed at that row’s time, and nothing is resumed', () => {
    const old = Date.now() - RESUME_WINDOW_MS - 60_000;
    const f = leftOpen((d) => {
      d.startSession({ id: 'stale', startedAt: old - 5000, source: 'streamerbot', platforms: ['twitch'] });
      d.chat(line('c1', { ts: old }), 'stale');
    });
    expect(f.sessions.current()).toBeNull();
    const db = f.open(); closers.push(() => db.close());
    expect(db.all('SELECT id, ended_at, live FROM sessions')).toEqual([{ id: 'stale', ended_at: old, live: '[]' }]);
  });

  it('a stale session with no row at all is closed at its own start', () => {
    const old = Date.now() - RESUME_WINDOW_MS - 60_000;
    const f = leftOpen((d) => d.startSession({ id: 'empty', startedAt: old, source: 'streamerbot', platforms: ['twitch'] }));
    const db = f.open(); closers.push(() => db.close());
    expect(db.all('SELECT ended_at FROM sessions')).toEqual([{ ended_at: old }]);
  });

  it('every stale session is closed, however many were left open', () => {
    const old = Date.now() - RESUME_WINDOW_MS - 60_000;
    const f = leftOpen((d) => { for (let i = 0; i < 120; i++) d.startSession({ id: `s${i}`, startedAt: old - i, source: 'persona-on', platforms: [] }); });
    const db = f.open(); closers.push(() => db.close());
    expect(db.get('SELECT COUNT(*) AS n FROM sessions WHERE ended_at IS NULL')).toEqual({ n: 0 });
    expect(f.sessions.current()).toBeNull();
  });
});

describe('4. a chat line is queued once, not twice', () => {
  it('with the file locked, 5,000 chat lines queue as 5,000 writes, and the queue holds all of them', () => {
    const bus = new EventBus();
    const rec = startRecording({ path: file(), bus, sessions: new StreamSessions({ bus }), busyTimeoutMs: 1 })!;
    closers.push(() => rec.close());
    const store = new ChatStore({ onAccepted: rec.saveChat });
    const other = openDb(file(), { busyTimeoutMs: 1 }); closers.push(() => other.close());
    other.exec('BEGIN IMMEDIATE');
    for (let i = 0; i < WRITE_QUEUE_MAX; i++) {
      const e = line(`c${i}`, { userId: `u${i % 40}`, username: `user${i % 40}` });
      if (store.push(e)) bus.publish({ type: 'chat.message', chat: e }); // as index.ts does: saved by the store, then on the bus
    }
    expect(rec.status()).toMatchObject({ waiting: WRITE_QUEUE_MAX, dropped: 0 });
    other.exec('COMMIT');
    rec.flush();
    expect(rec.status()).toMatchObject({ waiting: 0, dropped: 0 });
    const db = openDb(file(), { readOnly: true }); closers.push(() => db.close());
    expect(db.get("SELECT COUNT(*) AS n FROM entries WHERE kind = 'chat'")).toEqual({ n: WRITE_QUEUE_MAX });
  });

  it('a line that reaches the bus without the chat store (the persona tester) is still saved, once', () => {
    const f = recording();
    const e = line('only-bus', { test: true });
    f.bus.publish({ type: 'chat.message', chat: e });
    f.bus.publish({ type: 'chat.message', chat: e });
    expect(f.rows().map((r) => r.ext_id)).toEqual(['only-bus']);
  });

  it('the same id on another platform is not mistaken for a duplicate at the door', () => {
    const d = openStore();
    d.chat(line('x', { platform: 'twitch' }), null);
    d.chat(line('x', { platform: 'kick', userId: 'k1' }), null);
    expect(d.db.all('SELECT platform FROM entries')).toEqual([{ platform: 'twitch' }, { platform: 'kick' }]);
  });
});

describe('5. the integrity check says it ran', () => {
  const said = () => [...log.info.mock.calls, ...log.warn.mock.calls].map((c) => String(c.at(-1)));

  it('after an unclean close: one log line, and the result readable from the status', () => {
    MemoryDb.open({ path: file() }).abandon();
    vi.clearAllMocks();
    const d = openStore();
    expect(said().filter((m) => /last close was not clean/i.test(m))).toEqual(['the last close was not clean; the memory file was checked: ok']);
    expect(d.status()).toMatchObject({ checked: true, check: 'ok' });
  });

  it('after a clean close: no check, no line', () => {
    MemoryDb.open({ path: file() }).close();
    vi.clearAllMocks();
    const d = openStore();
    expect(said().some((m) => /last close was not clean/i.test(m))).toBe(false);
    expect(d.status().checked).toBe(false);
    expect(d.status().check).toBeUndefined();
  });

  it('a file that fails at open says what was found, and the status says damaged', () => {
    MemoryDb.open({ path: file() }).abandon();
    const fs = require('node:fs') as typeof import('node:fs');
    fs.writeFileSync(file(), Buffer.alloc(8192, 0x41));
    for (const s of ['-wal', '-shm']) fs.rmSync(file() + s, { force: true });
    vi.clearAllMocks();
    const d = openStore();
    expect(d.status()).toMatchObject({ checked: true, check: 'damaged' });
    expect(log.error.mock.calls.some((c) => /damaged/i.test(String(c.at(-1))))).toBe(true);
  });
});
