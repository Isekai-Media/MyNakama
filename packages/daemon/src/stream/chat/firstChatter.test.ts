/**
 * The First-time chatter alert: a viewer's very first line on the channel
 * fires one `first_chatter` alert on the bus, carrying who and where and never a word of the line. Through the real
 * dispatcher and the real record, the recorder ahead of it on the bus as in the daemon. By rule:
 * a test or self-check line, the streamer's own line, a bot account and a link line never fire it; a
 * moderator's first line does; with memory off it never fires.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../../core/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn(), child: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }) } }));

import { ChatDispatcher, FIRST_CHATTER_ALERT } from './dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import { LINK_REFUSAL_SETTINGS } from './linkStrikes.js';
import { MemoryDb } from '../../memory/record/store.js';
import type { AlertEvent } from '../../core/events.js';
import type { ChatEvent } from './types.js';
import type { PersonaConfig } from '../../personas/types.js';

let dir: string | undefined;
let db: MemoryDb | undefined;
afterEach(() => { db?.close(); db = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });

let n = 0;
const chat = (message: string, over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id: `f-${++n}`, ts: 5_000 + n, platform: 'twitch', userId: 'u-1', username: 'sam', displayName: 'Sam', message, senderRole: 'viewer', ...over });

const persona: PersonaConfig = {
  id: 'p', name: 'Nova', displayName: 'Nova', color: '#8b5cf6', enabled: true,
  cli: { command: 'mock', args: [], cwd: null, env: {} }, claudeMdPath: './CLAUDE.md',
  responseFormat: { openMarker: 'R:', closeMarker: 'E', skipMarker: 'S:' },
  filters: { respondToMentions: ['nova'], respondToKeywords: [], respondToQuestions: true, ignorePrefixes: ['!'], ignoreSenders: [] },
  cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
  limits: { replyMaxChars: 400 },
  streamerBot: { replyActionName: 'Nova Reply', messageArgName: 'message', prependName: true },
  memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
  commands: [],
  avatar: defaultAvatarConfig(), tts: { enabled: false }, sprite: { enabled: false },
};

/** The daemon's order on the bus: the recorder first (`saving` off skips it), then the dispatcher. */
function setup(opts: { memory?: boolean; saving?: boolean } = {}) {
  dir = mkdtempSync(join(tmpdir(), 'nakama-first-chatter-'));
  const store = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
  db = store;
  let t = 1_000_000;
  const bus = new EventBus();
  if (opts.saving !== false) bus.subscribe((e) => { if (e.type === 'chat.message') store.chat(e.chat, null); });
  const alerts: AlertEvent[] = [];
  bus.subscribe((e) => { if (e.type === 'alert') alerts.push(e); });
  const mod = { persona, state: 'running', write: vi.fn(), recordChatLifecycle: vi.fn(), onDecoderBlock: () => () => undefined };
  new ChatDispatcher({
    bus, manager: { list: () => [mod], get: () => mod } as never, viewers: { touch: vi.fn(async () => null) } as never,
    sb: { doAction: vi.fn(), doActionAwait: vi.fn(), sendBotReply: vi.fn() } as never,
    watch: { assess: vi.fn(() => ({ action: 'wake' as const, rule: null, context: [] })), admit: vi.fn(() => true) },
    canary: { owns: () => false, isSilent: () => false, status: () => ({ held: false }), prompt: () => null, isCheck: (c: ChatEvent) => c.message === 'nakama self-check' } as never,
    botUsernames: ['streamelements'],
    now: () => t, linkRefusal: LINK_REFUSAL_SETTINGS,
    keptLinkStrikes: { count: (c) => store.linkStrikes(c), add: (c) => store.addLinkStrike(c) },
    ...(opts.memory === false ? {} : { firstLine: (c: ChatEvent) => store.firstLine(c) }),
  });
  const send = async (c: ChatEvent) => { bus.publish({ type: 'chat.message', chat: c }); await new Promise((r) => setTimeout(r, 15)); t += 31_000; };
  return { store, alerts, send };
}

const LANDED_DEADLINE_MS = 2000;
/** A positive waits on its condition (send()'s sleep stays for the holds); never a longer sleep. */
const landed = (assertion: () => void) => vi.waitFor(assertion, { timeout: LANDED_DEADLINE_MS, interval: 5 });

describe('a viewer\'s first line on the channel fires the First-time chatter alert', () => {
  it('once, with who and where and none of the words; their next line and a new name never fire it again', async () => {
    const r = setup();
    await r.send(chat('hello everyone, first time here, love the dragon'));
    expect(FIRST_CHATTER_ALERT).toBe('first_chatter');
    await landed(() => expect(r.alerts).toEqual([{ type: 'alert', kind: 'first_chatter', platform: 'twitch', user: 'Sam', ts: expect.any(Number) }]));
    expect(JSON.stringify(r.alerts)).not.toMatch(/hello|dragon|first time/);
    await r.send(chat('second line'));
    await r.send(chat('new name, same viewer', { username: 'sam_two', displayName: 'SamTwo' }));
    expect(r.alerts).toHaveLength(1);
  });

  it('a moderator\'s first line fires it; each new viewer gets their own', async () => {
    const r = setup();
    await r.send(chat('hi', { userId: 'm-1', username: 'mo', displayName: 'Mo', senderRole: 'moderator' }));
    await r.send(chat('hey', { userId: 'u-2', username: 'kai', displayName: 'Kai' }));
    await landed(() => expect(r.alerts.map((a) => a.user)).toEqual(['Mo', 'Kai']));
  });

  it('with the saving switch off it still fires once per viewer, never on every line', async () => {
    const r = setup({ saving: false });
    await r.send(chat('one'));
    await r.send(chat('two'));
    await landed(() => expect(r.alerts.map((a) => a.user)).toEqual(['Sam']));
  });
});

describe('lines that never fire it', () => {
  it('a test line, a self-check, the streamer\'s own line and a bot account', async () => {
    const r = setup();
    await r.send(chat('test line', { test: true, userId: 't-1', username: 'testviewer' }));
    await r.send(chat('nakama self-check', { userId: 'c-1', username: 'checker' }));
    await r.send(chat('welcome in', { userId: 's-1', username: 'samrivers', displayName: 'Sam Rivers', senderRole: 'streamer' }));
    await r.send(chat('!points', { userId: 'b-1', username: 'StreamElements', displayName: 'StreamElements' }));
    expect(r.alerts).toEqual([]);
  });

  it('a link line (refused before anything reads it), and that viewer\'s next line: they were seen', async () => {
    const r = setup();
    await r.send(chat('look https://x.example/free'));
    await r.send(chat('sorry, hi'));
    expect(r.alerts).toEqual([]);
  });

  it('with memory off (no record behind the dispatcher), nobody is a first-timer', async () => {
    const r = setup({ memory: false });
    await r.send(chat('hello'));
    expect(r.alerts).toEqual([]);
  });
});
