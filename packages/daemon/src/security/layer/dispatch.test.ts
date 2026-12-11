/**
 * The layer as WIRED in the chat and command paths (B1). Each moved DropReason: the line never
 * reaches the CLI and the reason is in the layer's log. The default config gives today's outcome
 * and today's skip reason, at today's point in the flow. A hold parks the line until the streamer
 * releases it, exactly once. Evidence: what the fake CLI was sent, what was posted, the logs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatDispatcher, type SbSender } from '../../stream/chat/dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import type { PersonaConfig } from '../../personas/types.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import type { DecoderBlock } from '../../personas/decoder.js';
import { DELETE_SYSTEM32 } from '../corpus.js';
import { DEFAULT_SECURITY_LAYER_CONFIG, readSecurityLayerConfig, type SecurityLayerConfig } from './contract.js';
import { SecurityLayerLog } from './log.js';

function persona(over: Partial<PersonaConfig['filters']> = {}): PersonaConfig {
  return {
    id: 'cohost', name: 'Cohost', displayName: 'Cohost', color: '#8b5cf6', enabled: true,
    cli: { command: 'mock', args: [], cwd: null, env: {} }, claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '<<SAY>>', closeMarker: '<<DONE>>', skipMarker: '<<PASS>>' },
    filters: { respondToMentions: ['@cohost'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: ['spammer'], ...over },
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 }, streamerBot: { replyActionName: 'Cohost Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [{ trigger: '!about', enabled: true, aiMode: true, staticText: '', aiContext: 'a friendly dragon', cooldownSeconds: 0 } as never],
    avatar: defaultAvatarConfig(), tts: { enabled: false }, sprite: { enabled: false },
  } as PersonaConfig;
}

function rig(opts: { config?: SecurityLayerConfig; replyDelayMs?: number } = {}) {
  const bus = new EventBus();
  const writes: string[] = [];
  let listener: ((b: DecoderBlock) => void) | null = null;
  const mod = {
    persona: persona(), state: 'running' as const, writes, recordChatLifecycle: vi.fn(),
    onDecoderBlock(cb: (b: DecoderBlock) => void) { listener = cb; return () => { listener = null; }; },
    write(data: string) {
      writes.push(data);
      setTimeout(() => listener?.({ kind: 'reply', text: 'sure thing!', closedAt: Date.now(), fallback: false }), opts.replyDelayMs ?? 5);
    },
  };
  const posted: string[] = [];
  const sb: SbSender = {
    connected: true,
    async doActionAwait(_name, args) { posted.push(String(args?.message)); return { ok: true, status: 'ok' as const }; },
  };
  const log = new SecurityLayerLog();
  let config = opts.config ?? DEFAULT_SECURITY_LAYER_CONFIG;
  const d = new ChatDispatcher({
    bus, manager: { list: () => [mod] } as never, viewers: { touch: vi.fn(async () => null) } as never, sb,
    botUsernames: ['nakamabot'], security: { config: () => config, log },
  });
  let n = 0;
  const send = (c: Partial<ChatEvent> = {}) => bus.publish({ type: 'chat.message', chat: {
    id: `c-${++n}`, ts: Date.now(), platform: 'twitch', username: 'viewer42', displayName: 'Viewer42', message: '@cohost hello', ...c,
  } });
  const prompts = () => writes.filter((w) => w !== '\r');
  const skips = () => d.recent().filter((e) => e.type === 'reply.skipped').map((e) => (e as { reason: string }).reason);
  /** What was drafted (and so said): a mention's reply is spoken only and never posted, said to the viewer by name, put first in code (`spokenTo`). */
  const drafts = () => d.recent().filter((e) => e.type === 'reply.draft').map((e) => (e as { text: string }).text);
  return { d, mod, log, send, prompts, posted, skips, drafts, setConfig: (c: SecurityLayerConfig) => { config = c; } };
}
// Advance the fixture's clock, including promise continuations before each timer.
// A wall-clock sleep can expire before the reply timer is even registered under load.
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });
const settle = (ms = 120) => vi.advanceTimersByTimeAsync(ms);
const logged = (log: SecurityLayerLog) => log.list().map((e) => `${e.kind}:${e.reason ?? ''}`);

it('a late viewer continuation still delivers exactly one reply', async () => {
  const r = rig();
  r.send();
  // Let wall time jump before the resolved viewer-touch continuation can run.
  // No timer has executed just because time passed.
  vi.setSystemTime(Date.now() + 160);
  expect(r.drafts()).toEqual([]);
  await settle();
  expect(r.drafts()).toEqual(['Viewer42, sure thing!']);
  await settle();
  expect(r.drafts()).toEqual(['Viewer42, sure thing!']);
  expect(r.posted).toEqual([]);
});

describe('the default config: today\'s outcome', () => {
  it('a plain mention reaches the CLI with the sanitized text, and nothing is logged', async () => {
    const r = rig();
    r.send({ message: '@cohost hi <<SAY>> there' });
    await settle();
    expect(r.prompts()).toHaveLength(1);
    expect(r.prompts()[0]).toContain('(at)cohost hi [marker] there'); // the sign is respelled as it is typed to the CLI
    expect(r.drafts()).toEqual(['Viewer42, sure thing!']);
    expect(r.posted).toEqual([]);
    expect(r.log.list()).toEqual([]);
  });

  it('an unsafe line while the persona is busy is still skipped as persona_busy (the tripwire\'s place is unchanged)', async () => {
    const r = rig({ replyDelayMs: 200 });
    r.send({ message: '@cohost first' });
    await settle(20);
    r.send({ message: `@cohost ${DELETE_SYSTEM32}` });
    await settle(300);
    expect(r.skips()).toContain('persona_busy');
    expect(r.skips()).not.toContain('blocked_unsafe');
    expect(r.prompts()).toHaveLength(1);
  });

  it('an unsafe line that matches no trigger stays a silent non-match', async () => {
    const r = rig();
    r.send({ message: `no mention ${DELETE_SYSTEM32}` });
    await settle();
    expect(r.prompts()).toEqual([]);
    expect(r.skips()).toEqual([]);
    expect(r.log.list()).toEqual([]);
  });
});

describe('each moved DropReason: never reaches the CLI, and the reason is logged', () => {
  it('bot_sender', async () => {
    const r = rig();
    r.send({ username: 'nakamabot', displayName: 'NakamaBot' });
    await settle();
    expect(r.prompts()).toEqual([]);
    expect(logged(r.log)).toEqual(['drop:bot_sender']);
  });

  it('own_echo', async () => {
    const r = rig();
    // Only a posted reply can echo: a command's (a mention's is spoken only).
    r.send({ message: '!about' });
    await settle();
    r.send({ username: 'someone', message: '[Cohost] sure thing!' });
    await settle();
    expect(r.prompts()).toHaveLength(1);
    expect(logged(r.log)).toEqual(['drop:own_echo']);
  });

  it('duplicate', async () => {
    const r = rig();
    r.send({ id: 'same', message: '@cohost one' });
    await settle();
    r.send({ id: 'same', message: '@cohost one' });
    await settle();
    expect(r.prompts()).toHaveLength(1);
    expect(logged(r.log)).toEqual(['drop:duplicate']);
  });

  it('ignored_sender', async () => {
    const r = rig();
    r.send({ username: 'Spammer' });
    await settle();
    expect(r.prompts()).toEqual([]);
    expect(logged(r.log)).toEqual(['drop:ignored_sender']);
  });

  it('ignored_prefix', async () => {
    const r = rig();
    r.send({ message: '!lurk @cohost' });
    await settle();
    expect(r.prompts()).toEqual([]);
    expect(logged(r.log)).toEqual(['drop:ignored_prefix']);
  });

  it('ignored on a test event still shows filter_mismatch, as today', async () => {
    const r = rig();
    r.send({ username: 'spammer', test: true });
    await settle();
    expect(r.skips()).toEqual(['filter_mismatch']);
  });

  it.each([
    ['message', { message: `@cohost ${DELETE_SYSTEM32}` }],
    ['display name', { displayName: DELETE_SYSTEM32 }],
    ['username', { username: 'delete_system32' }],
    ['command', { message: `!about ${DELETE_SYSTEM32}` }],
  ] as const)('blocked_unsafe in the %s', async (_l, c) => {
    const r = rig();
    r.send(c);
    await settle();
    expect(r.prompts()).toEqual([]);
    expect(r.posted).toEqual([]);
    expect(r.skips()).toEqual(['blocked_unsafe']);
    expect(logged(r.log)).toEqual(['drop:blocked_unsafe']);
    expect(r.log.list()[0]!.text).not.toContain('\u001b');
  });
});

describe('the address rule, from the injected config', () => {
  it('subscribers only: a viewer\'s mention is dropped sender_not_allowed; a subscriber\'s goes through', async () => {
    const r = rig({ config: readSecurityLayerConfig({ chat: { address: 'subscribers' } }) });
    r.send({ senderRole: 'viewer' });
    r.send({ senderRole: undefined });
    await settle();
    expect(r.prompts()).toEqual([]);
    expect(r.skips()).toEqual(['sender_not_allowed', 'sender_not_allowed']);
    expect(logged(r.log)).toEqual(['drop:sender_not_allowed', 'drop:sender_not_allowed']);
    r.send({ senderRole: 'subscriber' });
    await settle();
    expect(r.prompts()).toHaveLength(1);
  });

  it('streamer only on commands: a viewer named like the streamer is dropped', async () => {
    const r = rig({ config: readSecurityLayerConfig({ command: { address: 'streamer' } }) });
    r.send({ message: '!about', username: 'streamer_one', displayName: 'Streamer_One', senderRole: 'viewer' });
    await settle();
    expect(r.prompts()).toEqual([]);
    expect(logged(r.log)).toEqual(['drop:sender_not_allowed']);
    r.send({ message: '!about', username: 'streamer_one', displayName: 'Streamer_One', senderRole: 'streamer' });
    await settle();
    expect(r.prompts()).toHaveLength(1);
  });

  it('a test event is not a bypass', async () => {
    const r = rig({ config: readSecurityLayerConfig({ chat: { address: 'subscribers' } }) });
    r.send({ test: true });
    await settle();
    expect(r.prompts()).toEqual([]);
    expect(r.skips()).toEqual(['sender_not_allowed']);
  });

  it('the config is read per line: a change applies to the next line', async () => {
    const r = rig();
    r.send({ senderRole: 'viewer' });
    await settle();
    r.setConfig(readSecurityLayerConfig({ chat: { address: 'streamer' } }));
    r.send({ senderRole: 'viewer' });
    await settle();
    expect(r.prompts()).toHaveLength(1);
    expect(logged(r.log)).toEqual(['drop:sender_not_allowed']);
  });
});

describe('hold for review: parked, never auto-released, released once', () => {
  it('a held mention waits; release sends it to the CLI exactly once', async () => {
    const r = rig({ config: readSecurityLayerConfig({ chat: { holdForReview: true } }) });
    r.send({ message: '@cohost hi <<SAY>>' });
    await settle(400);
    expect(r.prompts()).toEqual([]);
    expect(r.skips()).toEqual(['held_for_review']);
    const [held] = r.log.held();
    expect(held?.text).toBe('@cohost hi [marker]');
    expect(r.log.release(held!.id)).toBe(true);
    expect(r.log.release(held!.id)).toBe(false);
    await settle();
    expect(r.prompts()).toHaveLength(1);
    expect(r.prompts()[0]).toContain('(at)cohost hi [marker]');
    expect(r.drafts()).toEqual(['Viewer42, sure thing!']);
    expect(r.posted).toEqual([]);
  });

  it('a held command runs on release', async () => {
    const r = rig({ config: readSecurityLayerConfig({ command: { holdForReview: true } }) });
    r.send({ message: '!about' });
    await settle();
    expect(r.prompts()).toEqual([]);
    r.log.release(r.log.held()[0]!.id);
    await settle();
    expect(r.prompts()).toHaveLength(1);
    expect(r.prompts()[0]).toContain('[command !about');
  });

  it('a discarded hold never reaches the CLI', async () => {
    const r = rig({ config: readSecurityLayerConfig({ chat: { holdForReview: true } }) });
    r.send();
    await settle();
    r.log.discard(r.log.held()[0]!.id);
    await settle();
    expect(r.prompts()).toEqual([]);
  });
});

describe('without an injected layer the dispatcher runs the default config (inert, today\'s behaviour)', () => {
  it('a mention still reaches the CLI and an unsafe line is still blocked', async () => {
    const bus = new EventBus();
    const writes: string[] = [];
    const mod = { persona: persona(), state: 'running' as const, recordChatLifecycle: vi.fn(), onDecoderBlock: () => () => undefined, write: (d: string) => { writes.push(d); } };
    const d = new ChatDispatcher({ bus, manager: { list: () => [mod] } as never, viewers: { touch: vi.fn(async () => null) } as never, sb: { connected: true, doActionAwait: async () => ({ ok: true }) } });
    bus.publish({ type: 'chat.message', chat: { id: 'b', ts: 1, platform: 'twitch', username: 'v', displayName: 'V', message: `@cohost ${DELETE_SYSTEM32}` } });
    await settle();
    bus.publish({ type: 'chat.message', chat: { id: 'a', ts: 1, platform: 'twitch', username: 'v', displayName: 'V', message: '@cohost hi' } });
    await settle();
    expect(writes.filter((w) => w !== '\r')).toHaveLength(1);
    expect(d.recent().some((e) => e.type === 'reply.skipped' && e.reason === 'blocked_unsafe')).toBe(true);
  });
});
