/**
 * A chat reply on the record (rulings from a run on the real brain):
 *   2. a reply skipped because "Send as bot" is off is saved, marked not posted, and names its mention;
 *   3. a chat reply that is spoken carries its id onto the say, so its row names the chat line it answered;
 *   and a reply both spoken and posted is one row, with one `reply_to`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { EventBus } from '../../core/eventBus.js';
import type { DaemonEvent, ReplyDraftEvent, ReplyFailedEvent, ReplySentEvent, ReplySkippedEvent } from '../../core/events.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import { ChatDispatcher, type SbDoActionResult, type SbSender } from '../../stream/chat/dispatcher.js';
import type { DecoderBlock } from '../../personas/decoder.js';
import type { PersonaConfig } from '../../personas/types.js';
import { defaultAvatarConfig, type AvatarCommand } from '../../avatar/types.js';
import { AvatarBrain } from '../../avatar/brain.js';
import { AvatarHub } from '../../avatar/hub.js';
import { AvatarChannel } from '../../avatar/avatarChannel.js';
import { ViewerStore } from '../viewers/store.js';
import { DEFAULT_SECURITY_LAYER_CONFIG } from '../../security/layer/contract.js';
import { SecurityLayerLog } from '../../security/layer/log.js';
import { MemoryDb } from './store.js';
import { Recorder } from './recorder.js';

let dir: string;
const closers: Array<() => void> = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-chatreply-test-')); });
afterEach(() => {
  for (const c of closers.splice(0)) { try { c(); } catch { /* closed */ } }
  rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks();
});
const file = () => join(dir, 'nakama-memory.db');
const openStore = () => { const d = MemoryDb.open({ path: file() }); closers.push(() => d.close()); return d; };
const line = (id: string, over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id, ts: 1000, platform: 'twitch', userId: 'u1', username: 'viewer', displayName: 'Viewer', message: `cohost line ${id}`, ...over });

/** The post door is a `!` command's road (a mention's reply is spoken only): the dispatched lines below
 *  that prove what the post door saves are the persona's AI command. */
const cmd = (id: string, over: Partial<ChatEvent> = {}): ChatEvent => line(id, { message: `!about ${id}`, ...over });

type Row = { kind: string; session_id: string | null; platform: string | null; ext_id: string | null; reply_to: string | null; test: number; text: string; data: string | null };
function recording(bus = new EventBus(), session: string | null = 'sess-1') {
  const d = openStore();
  new Recorder({ bus, db: d, sessions: { current: () => (session ? { id: session } : null) } });
  const rows = () => d.db.all<Row>('SELECT kind, session_id, platform, ext_id, reply_to, test, text, data FROM entries ORDER BY id');
  const replies = () => rows().filter((r) => r.kind === 'reply');
  return { bus, d, rows, replies };
}
const spoken = (replyId: string, text: string, phraseIndex = 0, source: 'conversation' | 'chat' = 'chat') =>
  ({ type: 'spoken.utterance' as const, personaId: 'p1', replyId, phraseIndex, text, startedAt: 2000 + phraseIndex, source });
const draft = (replyId: string | undefined, chatId = 'c1', platform: ChatEvent['platform'] = 'twitch'): ReplyDraftEvent =>
  ({ type: 'reply.draft', personaId: 'p1', chatId, text: 'Two plus two is four.', ts: 1100, ...(replyId ? { replyId, platform } : {}) });
const sent = (replyId: string | undefined, chatId = 'c1'): ReplySentEvent =>
  ({ type: 'reply.sent', personaId: 'p1', chatId, platform: 'twitch', text: '[Cohost] Two plus two is four.', action: 'SendMessage (bot)', ts: 1200, ...(replyId ? { replyId } : {}) });
const skippedOff = (replyId: string | undefined, chatId = 'c1'): ReplySkippedEvent =>
  ({ type: 'reply.skipped', personaId: 'p1', chatId, reason: 'voice_only', detail: 'Voice only: Send as bot is disabled in Settings.', ts: 1200,
    unposted: { text: '[Cohost] Two plus two is four.', platform: 'twitch', ...(replyId ? { replyId } : {}) } });

// ── a dispatcher on a persona whose CLI answers every prompt with one reply ──
function persona(over: { mentionsSpoken?: boolean } = {}): PersonaConfig {
  return {
    id: 'p1', name: 'p1', displayName: 'Cohost', color: '#8b5cf6', enabled: true,
    cli: { command: 'mock', args: [], cwd: null, env: {} }, claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '::SAY::', closeMarker: '::DONE::', skipMarker: '::PASS::' },
    filters: { respondToMentions: ['cohost'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: [] },
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 }, streamerBot: { replyActionName: 'p1 Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [{ trigger: '!about', enabled: true, aiMode: true, aiContext: 'a friendly dragon', staticText: '', cooldownSeconds: 0 } as never],
    tts: { enabled: false }, sprite: { enabled: false },
    avatar: { ...defaultAvatarConfig(), enabled: true, tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions: over.mentionsSpoken ?? false } },
  } as PersonaConfig;
}
interface DispatchOpts {
  bus?: EventBus; reply?: string; mentionsSpoken?: boolean;
  /** 'unwired' leaves the setting's accessor out: the older Streamer.bot action path. */
  sendAsBot?: boolean | 'unwired';
  /** What the bot send answers; 'absent' is a sender with no bot send at all. */
  bot?: SbDoActionResult | 'absent';
  /** The action path: is the socket up, and what the action answers. */
  connected?: boolean; action?: SbDoActionResult;
  /** What the persona becomes the moment its draft is recorded, before the send. */
  atDraft?: 'stopped' | 'blocked';
}
function dispatching(opts: DispatchOpts = {}) {
  const bus = opts.bus ?? new EventBus();
  const seen: DaemonEvent[] = [];
  bus.subscribe((e) => { if (e.type.startsWith('reply.')) seen.push(e); });
  let listener: ((b: DecoderBlock) => void) | null = null;
  const mod = {
    persona: persona(opts), state: 'running' as string, readiness: undefined as { state: string } | undefined,
    recordChatLifecycle: vi.fn((kind: string) => {
      if (kind !== 'reply_drafted') return;
      if (opts.atDraft === 'stopped') mod.state = 'stopped';
      if (opts.atDraft === 'blocked') mod.readiness = { state: 'blocked' };
    }),
    onDecoderBlock(cb: (b: DecoderBlock) => void) { listener = cb; return () => { listener = null; }; },
    write() { setTimeout(() => listener?.({ kind: 'reply', text: opts.reply ?? 'Two plus two is four.', closedAt: Date.now(), fallback: false }), 5); },
  };
  const botSends: string[] = [];
  const sb: SbSender = {
    connected: opts.connected ?? true,
    async doActionAwait() { return opts.action ?? { ok: true, status: 'ok' as const }; },
    ...(opts.bot === 'absent' ? {} : {
      async sendBotReply(_platform: string, message: string) { botSends.push(message); return (opts.bot as SbDoActionResult | undefined) ?? { ok: true, status: 'ok' as const }; },
    }),
  };
  const manager = { list: () => [mod] } as never;
  new ChatDispatcher({ bus, manager, viewers: new ViewerStore({ viewersDir: join(dir, 'viewers') }), sb, ...(opts.sendAsBot === 'unwired' ? {} : { sendAsBot: () => opts.sendAsBot !== false }),
    security: { config: () => DEFAULT_SECURITY_LAYER_CONFIG, log: new SecurityLayerLog() }, viewerRecall: () => null });
  const of = <T extends DaemonEvent['type']>(type: T) => seen.filter((e): e is Extract<DaemonEvent, { type: T }> => e.type === type);
  const settled = () => vi.waitFor(() => expect(of('reply.sent').length + of('reply.skipped').length + of('reply.failed').length).toBe(1), { timeout: 3000 });
  return { bus, seen, of, settled, botSends, manager };
}

/** The say path for real: the brain, the hub and its lane, and one renderer that plays what it is sent. */
function speaking(bus: EventBus, manager: never) {
  const hub = new AvatarHub({ bus });
  hub.attachChannel(new AvatarChannel({ send: (cmd) => hub.broadcast(cmd) }));
  const says: Array<Extract<AvatarCommand, { cmd: 'say' }>> = [];
  hub.addClient((msg) => { const c = JSON.parse(msg) as AvatarCommand; if (c.cmd === 'say') says.push(c); });
  const brain = new AvatarBrain({ bus, hub, manager });
  /** The renderer reports the line it was sent as one phrase starting to play. */
  const play = (): void => {
    const say = says.at(-1)!;
    hub.onTelemetry(JSON.stringify({ v: 1, evt: 'sayPhrase', id: say.sayId, index: 0, text: say.text, startedAt: 5000 }));
  };
  return { says, play, brain };
}

describe('2. a reply skipped because "Send as bot" is off is saved, marked not posted, and names its mention', () => {
  it('the dispatcher’s skip carries the reply it did not post: the same text a post would have had, the platform, the draft’s id', async () => {
    const f = dispatching({ sendAsBot: false });
    f.bus.publish({ type: 'chat.message', chat: cmd('k-1', { platform: 'kick' }) });
    await f.settled();
    const d = f.of('reply.draft')[0]!;
    expect(f.botSends).toEqual([]);
    expect(d.replyId).toEqual(expect.any(String));
    expect(f.of('reply.skipped')[0]).toMatchObject({
      reason: 'voice_only', chatId: 'k-1',
      unposted: { text: '[Cohost] Two plus two is four.', platform: 'kick', replyId: d.replyId },
    });
  });

  it('the unposted text is clamped and prefixed exactly as a posted one is', async () => {
    const long = 'word '.repeat(200);
    const on = dispatching({ sendAsBot: true, reply: long });
    on.bus.publish({ type: 'chat.message', chat: cmd('a', { platform: 'youtube' }) });
    await on.settled();
    const off = dispatching({ sendAsBot: false, reply: long });
    off.bus.publish({ type: 'chat.message', chat: cmd('b', { platform: 'youtube' }) });
    await off.settled();
    const posted = on.of('reply.sent')[0]!.text;
    expect(posted.length).toBeLessThanOrEqual(200);
    expect(off.of('reply.skipped')[0]!.unposted?.text).toBe(posted);
  });

  it('the row: the draft’s text, the mention’s platform, the session, `reply_to` the mention, marked not posted with its reason', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish({ type: 'reply.working', personaId: 'p1', chatId: 'c1', platform: 'twitch', trigger: 'mention', ts: 1050 });
    f.bus.publish(draft('r1'));
    f.bus.publish(skippedOff('r1'));
    expect(f.replies()).toHaveLength(1);
    const row = f.replies()[0]!;
    expect(row).toMatchObject({ session_id: 'sess-1', platform: 'twitch', ext_id: 'r1', reply_to: 'c1', test: 0, text: '[Cohost] Two plus two is four.' });
    expect(JSON.parse(row.data!)).toEqual({ via: 'chat', posted: false, reason: 'voice_only' });
    expect(f.d.db.get("SELECT mention FROM entries WHERE kind = 'chat'")).toEqual({ mention: 1 });
  });

  it('a skip with no reply held saves nothing: a cooldown, the persona’s own skip, a timeout, a bare reason', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    for (const reason of ['cooldown_persona', 'decoder_skip', 'voice_only', 'decoder_timeout']) {
      f.bus.publish({ type: 'reply.skipped', personaId: 'p1', chatId: 'c1', reason, detail: 'some detail text', ts: 1200 });
    }
    expect(f.replies()).toEqual([]);
  });

  it('a posted reply is unchanged: the same row and the same data, with or without an id of its own', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish(sent(undefined));
    f.bus.publish(sent('r2'));
    expect(f.replies().map((r) => [r.platform, r.reply_to, r.text, r.data, r.session_id])).toEqual([
      ['twitch', 'c1', '[Cohost] Two plus two is four.', '{"via":"chat","action":"SendMessage (bot)"}', 'sess-1'],
      ['twitch', 'c1', '[Cohost] Two plus two is four.', '{"via":"chat","action":"SendMessage (bot)"}', 'sess-1'],
    ]);
  });

  it('a test line’s unposted reply carries the test mark, as a posted one does', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('t1', { test: true }) });
    f.bus.publish(skippedOff(undefined, 't1'));
    expect(f.replies()[0]).toMatchObject({ test: 1, reply_to: 't1', ext_id: null });
  });

  it('end to end, "Send as bot" off: a command’s reply is one row naming its line, not posted', async () => {
    const f = dispatching({ sendAsBot: false });
    const r = recording(f.bus);
    f.bus.publish({ type: 'chat.message', chat: cmd('m-1') });
    await f.settled();
    expect(r.replies()).toHaveLength(1);
    expect(r.replies()[0]).toMatchObject({ platform: 'twitch', reply_to: 'm-1', text: '[Cohost] Two plus two is four.', session_id: 'sess-1' });
    expect(JSON.parse(r.replies()[0]!.data!)).toMatchObject({ posted: false, reason: 'voice_only' });
  });
});

describe('3. a spoken chat reply carries its id onto the say, and its row names the chat line', () => {
  it('the dispatcher gives each drafted reply an id of its own, with the line’s platform; the sent event carries the same id', async () => {
    const f = dispatching({ sendAsBot: true });
    f.bus.publish({ type: 'chat.message', chat: cmd('k-1', { platform: 'kick' }) });
    await f.settled();
    f.bus.publish({ type: 'chat.message', chat: cmd('k-2', { platform: 'kick', username: 'other', userId: 'u2' }) });
    await vi.waitFor(() => expect(f.of('reply.sent')).toHaveLength(2), { timeout: 3000 });
    const [d1, d2] = f.of('reply.draft');
    expect(d1).toMatchObject({ chatId: 'k-1', platform: 'kick', replyId: expect.any(String) });
    expect(d2!.replyId).not.toBe(d1!.replyId);
    expect(f.of('reply.sent').map((e) => e.replyId)).toEqual([d1!.replyId, d2!.replyId]);
  });

  it('the brain speaks a drafted reply under the reply’s id', () => {
    const bus = new EventBus();
    const s = speaking(bus, { list: () => [{ persona: persona({ mentionsSpoken: true }), state: 'running' }] } as never);
    bus.publish({ type: 'reply.working', personaId: 'p1', chatId: 'c1', platform: 'twitch', trigger: 'mention', ts: 1 });
    bus.publish(draft('r1'));
    expect(s.says.map((c) => [c.text, c.sayId])).toEqual([['Two plus two is four.', 'r1']]);
  });

  // CHANGED ON PURPOSE: the hub's own id was the counter `s1`, which a restart handed out again.
  it('a draft with no id is still spoken: the hub gives the say an id of its own, not a reply id', () => {
    const bus = new EventBus();
    const s = speaking(bus, { list: () => [{ persona: persona({ mentionsSpoken: true }), state: 'running' }] } as never);
    bus.publish({ type: 'reply.working', personaId: 'p1', chatId: 'c1', trigger: 'mention', ts: 1 });
    bus.publish(draft(undefined));
    expect(s.says).toHaveLength(1);
    expect(s.says[0]!.sayId).toBeTruthy();
    expect(s.says[0]!.sayId).not.toMatch(/^r-/); // minted by the hub, not borrowed from a reply
  });

  it('the spoken row names the chat line it answered, on that line’s platform, with its test mark', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1', { platform: 'kick', test: true }) });
    f.bus.publish(draft('r1', 'c1', 'kick'));
    f.bus.publish(spoken('r1', 'Two plus two is four.'));
    expect(f.replies()).toHaveLength(1);
    expect(f.replies()[0]).toMatchObject({ ext_id: 'r1', reply_to: 'c1', platform: 'kick', test: 1, text: 'Two plus two is four.' });
    expect(JSON.parse(f.replies()[0]!.data!)).toMatchObject({ via: 'spoken', source: 'chat' });
  });

  it('the same chat id on two platforms: the spoken reply names its own platform’s line', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('same', { platform: 'twitch' }) });
    f.bus.publish({ type: 'chat.message', chat: line('same', { platform: 'kick', userId: 'k1', test: true }) });
    f.bus.publish(draft('r1', 'same', 'twitch'));
    f.bus.publish(spoken('r1', 'Two plus two is four.'));
    expect(f.replies()[0]).toMatchObject({ reply_to: 'same', platform: 'twitch', test: 0 });
    expect(f.d.status().bareIdLookups).toBe(0);
  });

  it('the link survives a restart: a phrase that starts playing after it still names the chat line', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish(draft('r-late'));
    f.d.abandon();
    const d2 = openStore();
    const bus2 = new EventBus();
    new Recorder({ bus: bus2, db: d2, sessions: { current: () => null } });
    bus2.publish(spoken('r-late', 'a late phrase'));
    expect(d2.db.get("SELECT reply_to, platform FROM entries WHERE kind = 'reply'")).toEqual({ reply_to: 'c1', platform: 'twitch' });
  });

  it('no guessed link: a draft with no id links nothing, and a say of another kind right after is saved with none', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish(draft(undefined));
    f.bus.publish(spoken('s7', 'Two plus two is four.'));
    f.bus.publish(draft('r1'));
    f.bus.publish(spoken('s8', 'Thanks for the follow!'));
    expect(f.replies().map((r) => [r.ext_id, r.reply_to])).toEqual([['s7', null], ['s8', null]]);
  });

  it('a spoken answer to the mic is unchanged: it names its sentence, with no platform', () => {
    const f = recording();
    f.bus.publish({ type: 'mic.sentence', id: 'm1', personaId: 'p1', text: 'hello', heardAt: 1500, at: 1900, fate: 'answered', replyIds: ['c-say'] });
    f.bus.publish(spoken('c-say', 'Hello there.', 0, 'conversation'));
    expect(f.replies()[0]).toMatchObject({ ext_id: 'c-say', reply_to: 'm1', platform: null, text: 'Hello there.' });
    expect(JSON.parse(f.replies()[0]!.data!)).toEqual({ via: 'spoken', source: 'conversation', phrases: 1 });
  });

  it('end to end through the say path: a command answered aloud whose bot send is refused is ONE row naming its line, not posted and spoken', async () => {
    const f = dispatching({ sendAsBot: true, bot: { ok: false, error: 'bot_not_connected' }, mentionsSpoken: true });
    const s = speaking(f.bus, f.manager);
    const r = recording(f.bus);
    f.bus.publish({ type: 'chat.message', chat: cmd('m-1', { platform: 'kick' }) });
    await f.settled();
    s.play();
    expect(s.says[0]!.sayId).toBe(f.of('reply.draft')[0]!.replyId);
    expect(r.replies()).toHaveLength(1);
    expect(r.replies()[0]).toMatchObject({ ext_id: s.says[0]!.sayId, reply_to: 'm-1', platform: 'kick', text: '[Cohost] Two plus two is four.' });
    expect(JSON.parse(r.replies()[0]!.data!)).toEqual({ via: 'chat', posted: false, reason: 'bot_not_connected', spoken: 1 });
  });
});

describe('no double row: a reply both spoken and posted is saved once, with one `reply_to`', () => {
  const oneRow = (f: ReturnType<typeof recording>) => {
    expect(f.replies()).toHaveLength(1);
    return { row: f.replies()[0]!, data: JSON.parse(f.replies()[0]!.data!) as Record<string, unknown> };
  };

  it('spoken first, then posted: one row, the posted text, both facts kept', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish(draft('r1'));
    f.bus.publish(spoken('r1', 'Two plus two', 0));
    f.bus.publish(spoken('r1', 'is four.', 1));
    f.bus.publish(sent('r1'));
    const { row, data } = oneRow(f);
    expect(row).toMatchObject({ ext_id: 'r1', reply_to: 'c1', platform: 'twitch', text: '[Cohost] Two plus two is four.' });
    expect(data).toEqual({ via: 'chat', action: 'SendMessage (bot)', spoken: 2 });
  });

  it('posted first, then spoken: the same one row; the phrases are counted, never added to the text', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish(draft('r1'));
    f.bus.publish(sent('r1'));
    f.bus.publish(spoken('r1', 'Two plus two', 0));
    f.bus.publish(spoken('r1', 'is four.', 1));
    f.bus.publish(spoken('r1', 'is four.', 1)); // a second renderer's copy of the same phrase
    const { row, data } = oneRow(f);
    expect(row).toMatchObject({ ext_id: 'r1', reply_to: 'c1', platform: 'twitch', text: '[Cohost] Two plus two is four.' });
    expect(data).toEqual({ via: 'chat', action: 'SendMessage (bot)', spoken: 2 });
  });

  it('spoken and not posted ("Send as bot" off): one row, marked not posted and spoken, either order', () => {
    for (const order of ['spoken-first', 'skip-first'] as const) {
      const f = recording();
      f.bus.publish({ type: 'chat.message', chat: line('c1') });
      f.bus.publish(draft('r1'));
      if (order === 'spoken-first') { f.bus.publish(spoken('r1', 'Two plus two is four.')); f.bus.publish(skippedOff('r1')); }
      else { f.bus.publish(skippedOff('r1')); f.bus.publish(spoken('r1', 'Two plus two is four.')); }
      const { row, data } = oneRow(f);
      expect(row).toMatchObject({ ext_id: 'r1', reply_to: 'c1', text: '[Cohost] Two plus two is four.' });
      expect(data).toEqual({ via: 'chat', posted: false, reason: 'voice_only', spoken: 1 });
      closers.splice(0).forEach((c) => c());
      rmSync(file(), { force: true });
    }
  });

  it('two replies to two mentions: two rows, each naming its own', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish({ type: 'chat.message', chat: line('c2', { userId: 'u2', username: 'other' }) });
    f.bus.publish(draft('r1', 'c1')); f.bus.publish(draft('r2', 'c2'));
    f.bus.publish(spoken('r2', 'second')); f.bus.publish(sent('r1', 'c1')); f.bus.publish(sent('r2', 'c2')); f.bus.publish(spoken('r1', 'first'));
    expect(f.replies().map((r) => [r.ext_id, r.reply_to]).sort()).toEqual([['r1', 'c1'], ['r2', 'c2']]);
  });

  it('end to end: a command answered aloud and posted by the bot is ONE reply row naming its line', async () => {
    const f = dispatching({ sendAsBot: true, mentionsSpoken: true });
    const s = speaking(f.bus, f.manager);
    const r = recording(f.bus);
    f.bus.publish({ type: 'chat.message', chat: cmd('m-1') });
    await f.settled();
    s.play();
    expect(f.botSends).toEqual(['[Cohost] Two plus two is four.']);
    const { row, data } = oneRow(r);
    expect(row).toMatchObject({ reply_to: 'm-1', platform: 'twitch', session_id: 'sess-1', text: '[Cohost] Two plus two is four.', ext_id: f.of('reply.draft')[0]!.replyId });
    expect(data).toEqual({ via: 'chat', action: 'SendMessage (bot)', spoken: 1 });
  });
});

describe('the four draft paths: what the companion decided to say to that viewer is kept, each with its own reason', () => {
  const kept = { text: '[Cohost] Two plus two is four.', platform: 'twitch' };
  const savedRow = (r: ReturnType<typeof recording>, reason: string) => {
    expect(r.replies()).toHaveLength(1);
    expect(r.replies()[0]).toMatchObject({ session_id: 'sess-1', platform: 'twitch', reply_to: 'c1', test: 0, text: kept.text });
    expect(JSON.parse(r.replies()[0]!.data!)).toEqual({ via: 'chat', posted: false, reason });
  };
  const ask = async (opts: DispatchOpts) => {
    const f = dispatching(opts);
    const r = recording(f.bus);
    f.bus.publish({ type: 'chat.message', chat: cmd('c1') });
    await f.settled();
    return { f, r, replyId: f.of('reply.draft')[0]!.replyId };
  };

  it.each(['bot_not_connected', 'bot_platform_unavailable', 'bot_command_refused'])('1. a refused bot send (%s) is skipped under its own name and saved as not posted', async (error) => {
    const { f, r, replyId } = await ask({ sendAsBot: true, bot: { ok: false, error } });
    expect(f.botSends).toHaveLength(1);
    expect(f.of('reply.skipped')[0]).toMatchObject({ reason: error, chatId: 'c1', unposted: { ...kept, replyId } });
    savedRow(r, error);
    expect(r.replies()[0]!.ext_id).toBe(replyId);
  });

  it('1. a sender with no bot send at all is named bot_sender_unavailable, and a refusal with no name bot_send_failed', async () => {
    const absent = await ask({ sendAsBot: true, bot: 'absent' });
    expect(absent.f.of('reply.skipped')[0]).toMatchObject({ reason: 'bot_sender_unavailable', unposted: kept });
    savedRow(absent.r, 'bot_sender_unavailable');
    closers.splice(0).forEach((c) => c());
    rmSync(file(), { force: true });
    const unnamed = await ask({ sendAsBot: true, bot: { ok: false } });
    expect(unnamed.f.of('reply.skipped')[0]).toMatchObject({ reason: 'bot_send_failed', unposted: kept });
    savedRow(unnamed.r, 'bot_send_failed');
  });

  it('5. "the setting is off" and "the send was refused" are told apart: the skip’s reason, its detail, the log line and the saved row', async () => {
    const off = await ask({ sendAsBot: false });
    const offReason = JSON.parse(off.r.replies()[0]!.data!).reason;
    closers.splice(0).forEach((c) => c());
    rmSync(file(), { force: true });
    const refused = await ask({ sendAsBot: true, bot: { ok: false, error: 'bot_not_connected' } });
    const [o, x] = [off.f.of('reply.skipped')[0]!, refused.f.of('reply.skipped')[0]!];
    expect([o.reason, x.reason]).toEqual(['voice_only', 'bot_not_connected']);
    expect(o.detail).toBe('Voice only: Send as bot is disabled in Settings.');
    expect(x.detail).not.toBe(o.detail);
    expect([off.f.botSends.length, refused.f.botSends.length]).toEqual([0, 1]);
    const logged = log.info.mock.calls.filter((c) => c[1] === 'reply skipped').map((c) => (c[0] as { reason: string }).reason);
    expect(logged).toEqual(['voice_only', 'bot_not_connected']);
    expect([offReason, JSON.parse(refused.r.replies()[0]!.data!).reason]).toEqual(['voice_only', 'bot_not_connected']);
  });

  it('2. the action path, Streamer.bot not connected: reply.failed carries the reply and it is saved under sb_not_connected', async () => {
    const { f, r, replyId } = await ask({ sendAsBot: 'unwired', connected: false });
    const failed: ReplyFailedEvent = f.of('reply.failed')[0]!;
    expect(failed).toMatchObject({ reason: 'sb_not_connected', unposted: { ...kept, replyId } });
    savedRow(r, 'sb_not_connected');
    expect(r.replies()[0]!.ext_id).toBe(replyId);
  });

  it.each([
    [{ ok: false, error: 'not_connected' }, 'sb_not_connected'],
    [{ ok: false, error: 'no_response_timeout' }, 'doaction_failed'],
    [{ ok: false, status: 'error' as const }, 'doaction_failed'],
  ])('2. the action path, the action answers %j: saved as not posted under %s', async (action, reason) => {
    const { f, r } = await ask({ sendAsBot: 'unwired', action });
    expect(f.of('reply.failed')[0]).toMatchObject({ reason, unposted: kept });
    savedRow(r, reason);
  });

  it('2. a failed reply that carries no reply saves nothing', () => {
    const f = recording();
    f.bus.publish({ type: 'chat.message', chat: line('c1') });
    f.bus.publish({ type: 'reply.failed', personaId: 'p1', chatId: 'c1', reason: 'doaction_failed', ts: 1200 });
    expect(f.replies()).toEqual([]);
  });

  it.each([
    ['stopped', 'persona_stopped_before_send'],
    ['blocked', 'persona_blocked_before_send'],
  ] as const)('4. the persona is %s between the draft and the send: a skip under %s, saved as not posted, nothing sent', async (atDraft, reason) => {
    const { f, r, replyId } = await ask({ sendAsBot: true, atDraft });
    expect(f.botSends).toEqual([]);
    expect(f.of('reply.skipped')[0]).toMatchObject({ reason, chatId: 'c1', unposted: { ...kept, replyId } });
    savedRow(r, reason);
  });

  it('no double row: an unposted reply that was also spoken is one row, either order, with its own reason', () => {
    for (const reason of ['bot_not_connected', 'sb_not_connected', 'persona_stopped_before_send']) {
      for (const order of ['spoken-first', 'unposted-first'] as const) {
        const f = recording();
        const unposted = { text: kept.text, platform: 'twitch' as const, replyId: 'r1' };
        const withheld: DaemonEvent = reason === 'sb_not_connected'
          ? { type: 'reply.failed', personaId: 'p1', chatId: 'c1', reason, ts: 1200, unposted }
          : { type: 'reply.skipped', personaId: 'p1', chatId: 'c1', reason, ts: 1200, unposted };
        f.bus.publish({ type: 'chat.message', chat: line('c1') });
        f.bus.publish(draft('r1'));
        if (order === 'spoken-first') { f.bus.publish(spoken('r1', 'Two plus two is four.')); f.bus.publish(withheld); }
        else { f.bus.publish(withheld); f.bus.publish(spoken('r1', 'Two plus two is four.')); }
        expect(f.replies()).toHaveLength(1);
        expect(f.replies()[0]).toMatchObject({ ext_id: 'r1', reply_to: 'c1', text: kept.text });
        expect(JSON.parse(f.replies()[0]!.data!)).toEqual({ via: 'chat', posted: false, reason, spoken: 1 });
        closers.splice(0).forEach((c) => c());
        rmSync(file(), { force: true });
      }
    }
  });

  it.each([
    ['"Send as bot" off', { sendAsBot: false }],
    ['the bot send refused', { sendAsBot: true, bot: { ok: false, error: 'bot_not_connected' } }],
    ['the action path down', { sendAsBot: 'unwired', connected: false }],
    ['the persona stopped at the draft', { sendAsBot: true, atDraft: 'stopped' }],
    ['a send that would succeed', { sendAsBot: true }],
  ] as Array<[string, DispatchOpts]>)('3. a test chat’s draft is never saved (%s): it stops at the draft, with no reply row', async (_name, opts) => {
    const f = dispatching(opts);
    const r = recording(f.bus);
    f.bus.publish({ type: 'chat.message', chat: line('t1', { test: true }) });
    await vi.waitFor(() => expect(f.of('reply.draft')).toHaveLength(1), { timeout: 3000 });
    await new Promise((res) => setTimeout(res, 30));
    expect(f.seen.map((e) => e.type)).toEqual(['reply.working', 'reply.draft']);
    expect(f.botSends).toEqual([]);
    expect(r.replies()).toEqual([]);
    expect(r.rows().map((row) => [row.kind, row.test])).toEqual([['chat', 1]]);
  });
});
