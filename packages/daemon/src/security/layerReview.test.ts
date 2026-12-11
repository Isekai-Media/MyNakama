/**
 * layerReview - pins from a security review of the Nakama Security Layer design.
 *
 * Door 8 of the node ("stream context ... the lines were already checked at door 1") was false at the review:
 * StreamStats subscribed to the bus directly, so every chat.message was counted and sampled whatever the
 * dispatcher decided, including a line the tripwire blocked, a watcher-dropped spam line, a bot account's
 * line and a test event. Those samples ride into the conversation CLI's live context and into the hourly
 * digest the data CLI turns into SUMMARY.md (which persists and is replayed).
 *
 * Closed: stream context only holds lines the layer allowed. The dispatcher hands
 * StreamStats only the lines its line-level decide allowed (`onAllowedLine`); a missing decision is not allowed.
 */
import { describe, expect, it, vi } from 'vitest';
import { ChatDispatcher, type SbSender } from '../stream/chat/dispatcher.js';
import { EventBus } from '../core/eventBus.js';
import { StreamStats } from '../avatar/streamStats.js';
import type { PersonaConfig } from '../personas/types.js';
import { defaultAvatarConfig } from '../avatar/types.js';
import { DELETE_SYSTEM32 } from './corpus.js';
import { DEFAULT_SECURITY_LAYER_CONFIG } from './layer/contract.js';
import { SecurityLayerLog } from './layer/log.js';
import type { ChatEvent } from '../stream/chat/types.js';

function persona(): PersonaConfig {
  return {
    id: 'cohost', name: 'Cohost', displayName: 'Cohost', color: '#8b5cf6', enabled: true,
    cli: { command: 'mock', args: [], cwd: null, env: {} }, claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '<<SAY>>', closeMarker: '<<DONE>>', skipMarker: '<<PASS>>' },
    filters: { respondToMentions: ['@cohost'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: [] },
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 }, streamerBot: { replyActionName: 'r', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false }, commands: [],
    avatar: defaultAvatarConfig(), tts: { enabled: false }, sprite: { enabled: false },
  } as PersonaConfig;
}


type RigOpts = { watch?: (message: string) => 'wake' | 'ignore' | 'drop'; bots?: string[]; hold?: boolean; hidden?: (message: string) => boolean };
function rig(opts: RigOpts = {}) {
  const bus = new EventBus();
  const stats = new StreamStats(bus);
  const mod = { persona: persona(), state: 'running' as const, recordChatLifecycle: vi.fn(), onDecoderBlock: () => () => undefined, write: vi.fn() };
  const sb: SbSender = { connected: true, async doActionAwait() { return { ok: true, status: 'ok' as const }; } };
  const config = opts.hold
    ? { ...DEFAULT_SECURITY_LAYER_CONFIG, chat: { ...DEFAULT_SECURITY_LAYER_CONFIG.chat, holdForReview: true } }
    : DEFAULT_SECURITY_LAYER_CONFIG;
  const d = new ChatDispatcher({
    bus, manager: { list: () => [mod] } as never, viewers: { touch: vi.fn(async () => null) } as never, sb,
    botUsernames: opts.bots, security: { config: () => config, log: new SecurityLayerLog() },
    ...(opts.watch ? { watch: { assess: (c: ChatEvent) => ({ action: opts.watch!(c.message) }), admit: () => true } } : {}),
    ...(opts.hidden ? { isHidden: (c: ChatEvent) => opts.hidden!(c.message) } : {}),
    onAllowedLine: (chat) => stats.addAllowedChat(chat),
  });
  const ids: string[] = [];
  const send = (over: Record<string, unknown>) => {
    const chat = { id: `c-${Math.random()}`, ts: Date.now(), platform: 'twitch', username: 'viewer', displayName: 'Viewer', message: 'hello', ...over } as ChatEvent;
    ids.push(chat.id);
    bus.publish({ type: 'chat.message', chat });
    return chat;
  };
  const snap = () => stats.snapshot(10 * 60 * 1000);
  const sample = () => snap().sample.map((s) => s.text);
  return { d, bus, send, sample, snap, ids };
}
const settle = () => new Promise((r) => setTimeout(r, 120));
const LANDED_DEADLINE_MS = 2000;
/** A positive waits on its condition (the settle sleep stays for the holds); never a longer sleep. */
const landed = (assertion: () => void) => vi.waitFor(assertion, { timeout: LANDED_DEADLINE_MS, interval: 5 });

describe('the stream context is fed only by lines the layer let through (door 8)', () => {
  it('control: an ordinary line is sampled', async () => {
    const r = rig();
    r.send({ message: 'great stream' });
    await settle();
    await landed(() => expect(r.sample()).toContain('great stream'));
  });

  it('a line the tripwire blocked is never sampled into the live context or the digest', async () => {
    const r = rig();
    r.send({ message: `@cohost ${DELETE_SYSTEM32}` });
    await settle();
    await landed(() => expect(r.d.recent().some((e) => e.type === 'reply.skipped' && e.reason === 'blocked_unsafe')).toBe(true));
    expect(r.sample().join('\n')).not.toContain(DELETE_SYSTEM32);
  });

  it('a test event (self-check or the chat test route) is never sampled', async () => {
    const r = rig();
    r.send({ message: 'synthetic injection from the test route', test: true });
    await settle();
    expect(r.sample().join('\n')).not.toContain('synthetic injection');
  });

  it('a spam line the watcher dropped is never sampled nor counted as a chatter', async () => {
    const r = rig({ watch: (m) => (m.includes('buy followers') ? 'drop' : 'ignore') });
    r.send({ message: 'buy followers at spam dot example', username: 'spammer', displayName: 'Spammer' });
    r.send({ message: 'great stream' });
    await settle();
    await landed(() => expect(r.sample()).toEqual(['great stream']));
    expect(r.snap()).toMatchObject({ chats: 1, uniqueChatters: 1 });
  });

  it('a configured bot account\'s line is never sampled nor counted as a chatter', async () => {
    const r = rig({ bots: ['NightBot'] });
    r.send({ message: 'follow the socials!', username: 'nightbot', displayName: 'Nightbot' });
    r.send({ message: 'great stream' });
    await settle();
    await landed(() => expect(r.sample()).toEqual(['great stream']));
    expect(r.snap().topChatters.map((c) => c.user)).not.toContain('Nightbot');
  });

  it('a held line is not allowed: never sampled while it waits for the streamer', async () => {
    const r = rig({ hold: true });
    r.send({ message: 'held for review line' });
    await settle();
    expect(r.sample()).toEqual([]);
  });

  it('a hidden line is never sampled', async () => {
    const r = rig({ hidden: (m) => m.startsWith('hidden') });
    r.send({ message: 'hidden by the streamer' });
    r.send({ message: 'great stream' });
    await settle();
    await landed(() => expect(r.sample()).toEqual(['great stream']));
  });

  it('a restore brings back only lines that were allowed, never a blocked one', async () => {
    const r = rig();
    const ok = r.send({ message: 'great stream' });
    const blocked = r.send({ message: `@cohost ${DELETE_SYSTEM32}` });
    await settle();
    await landed(() => expect(r.sample()).toEqual(['great stream'])); // the hide acts on an admitted line, so it must be in first
    r.bus.publish({ type: 'chat.hidden', ids: [ok.id, blocked.id] } as never);
    expect(r.sample()).toEqual([]);
    r.bus.publish({ type: 'chat.restored', chats: [ok, blocked] } as never);
    expect(r.sample()).toEqual(['great stream']);
  });
});
