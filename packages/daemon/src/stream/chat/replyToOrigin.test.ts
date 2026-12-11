/**
 * CHAT REPLIES GO BACK TO THE PLATFORM THEY CAME FROM: a `!discord` from Twitch is sent to Twitch only, and from
 * YouTube or Kick to that platform only; a command's answer is both posted in chat and said out loud.
 *
 *   1. A command from Twitch, YouTube or Kick is posted to that platform only. A mention's reply (the Chat CLI's, the one
 *      chat road) is spoken and never posted.
 *   2. A static command is spoken AND posted: the post is the streamer's text whole, the spoken line has each link cut
 *      to "the link is in chat".
 *   3. The post door refuses AI text holding a link or a blocked word, with its own reason; the streamer's static text
 *      is exempt.
 *   4. Streamer.bot not connected: nothing is asked of it, and the skip says so plainly.
 *
 * Fakes only: the Streamer.bot sender is a spy; nothing connects anywhere; nothing reaches a real chat.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatDispatcher, spokenStaticText, type SbSender, type SbDoActionResult } from './dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import type { ChatEvent } from './types.js';
import type { PersonaConfig } from '../../personas/types.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import type { DaemonEvent } from '../../core/events.js';
import type { DecoderBlock } from '../../personas/decoder.js';
import { defaultSettings } from '../../settings/defaults.js';
import { readSecurityLayerConfig } from '../../security/layer/contract.js';
import { SecurityLayerLog } from '../../security/layer/log.js';

vi.mock('../../core/logger.js', () => {
  const l = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {}, child: () => l };
  return { logger: l };
});

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };
const DISCORD = 'Join the Discord: https://discord.gg/abc123 and say hi!';

function persona(staticText = DISCORD): PersonaConfig {
  return {
    id: 'tovar', name: 'Tovar', displayName: 'Tovar', color: '#8b5cf6', enabled: true,
    cli: { command: 'mock', args: [], cwd: null, env: {} },
    claudeMdPath: './CLAUDE.md',
    responseFormat: MARKERS,
    filters: { respondToMentions: ['@tovar'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: [] },
    cooldowns: { ...defaultSettings().defaultCooldowns },
    limits: { replyMaxChars: 400 },
    streamerBot: { replyActionName: 'Reply', messageArgName: 'message', prependName: false },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [{ trigger: '!discord', enabled: true, aiMode: false, staticText, aiContext: '', cooldownSeconds: 0 }],
    avatar: { ...defaultAvatarConfig(), tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions: true } }, sprite: { enabled: false },
  } as unknown as PersonaConfig;
}

interface RigOpts { cliReply?: string; staticText?: string; connected?: boolean; bot?: SbDoActionResult }

function rig(opts: RigOpts = {}) {
  const bus = new EventBus();
  const events: DaemonEvent[] = [];
  bus.subscribe((e) => events.push(e));
  let listener: ((b: DecoderBlock) => void) | null = null;
  const prompts: string[] = [];
  const mod = {
    persona: persona(opts.staticText), id: 'tovar', state: 'running' as const, recordChatLifecycle: vi.fn(), chatInputPending: false,
    onDecoderBlock(cb: (b: DecoderBlock) => void) { listener = cb; return () => { listener = null; }; },
    write(data: string) {
      if (data === '\r') return;
      prompts.push(data);
      setTimeout(() => listener?.({ kind: 'reply', text: opts.cliReply ?? 'chat cli answer', closedAt: Date.now(), fallback: false } as DecoderBlock), 1_000);
    },
  };
  const posts: Array<{ platform: string; message: string }> = [];
  const sb: SbSender = {
    connected: opts.connected ?? true,
    async doActionAwait() { return { ok: true, status: 'ok' as const }; },
    async sendBotReply(platform, message) { posts.push({ platform, message }); return opts.bot ?? { ok: true }; },
  };
  const dispatcher = new ChatDispatcher({ bus, manager: { list: () => [mod] } as never, viewers: { touch: vi.fn(async () => null) } as never, sb,
    sendAsBot: () => true, companion: { on: () => true },
    security: { config: () => readSecurityLayerConfig({}), log: new SecurityLayerLog() } });
  let n = 0;
  const chat = (overrides: Partial<ChatEvent> = {}): ChatEvent => {
    const c: ChatEvent = { id: `c-${++n}`, ts: Date.now(), platform: 'twitch', username: 'mochi_fan', displayName: 'Mochi_Fan', userId: 'u1', message: '@tovar how is the boss fight going?', senderRole: 'viewer', ...overrides };
    bus.publish({ type: 'chat.message', chat: c });
    return c;
  };
  const of = <T extends DaemonEvent['type']>(type: T) => events.filter((e): e is Extract<DaemonEvent, { type: T }> => e.type === type);
  return { dispatcher, chat, posts, prompts, of };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-01T22:46:52')); });
afterEach(() => { vi.useRealTimers(); });

const PLATFORMS = ['twitch', 'youtube', 'kick'] as const;

describe('1. a reply goes to the platform it came from, and only that one', () => {
  it.each(PLATFORMS)('!discord from %s is posted to %s only, the streamer\'s text whole', async (platform) => {
    const r = rig();
    r.chat({ platform, message: '!discord' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([{ platform, message: DISCORD }]);
  });

  it.each(PLATFORMS)('a mention from %s is answered aloud only: drafted on its platform, posted nowhere', async (platform) => {
    const r = rig();
    const c = r.chat({ platform });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([]);
    expect(r.of('reply.sent')).toEqual([]);
    expect(r.of('reply.draft')).toEqual([expect.objectContaining({ chatId: c.id, platform, text: expect.stringContaining('chat cli answer') })]);
  });

  it('a command and a mention from one platform: only the command is posted, the mention is drafted', async () => {
    const r = rig();
    r.chat({ platform: 'kick', message: '!discord', userId: 'u2', username: 'other', displayName: 'Other' });
    const c = r.chat({ platform: 'kick' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([{ platform: 'kick', message: DISCORD }]);
    expect(r.of('reply.draft').filter((d) => d.chatId === c.id)).toHaveLength(1);
  });
});

describe('2. a static command is spoken as well as posted, with its link cut from the spoken line', () => {
  it('!discord: a command turn opens, the draft is the spoken line, the post is the whole text, one reply id', async () => {
    const r = rig();
    const c = r.chat({ message: '!discord' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.of('reply.working')).toEqual([expect.objectContaining({ chatId: c.id, trigger: 'command' })]);
    const drafts = r.of('reply.draft');
    expect(drafts).toEqual([expect.objectContaining({ chatId: c.id, text: 'Join the Discord: the link is in chat and say hi!' })]);
    expect(r.of('reply.sent')).toEqual([expect.objectContaining({ text: DISCORD, replyId: drafts[0]!.replyId })]);
  });

  it('spokenStaticText cuts each link and keeps the words', () => {
    expect(spokenStaticText(DISCORD, '!discord')).toBe('Join the Discord: the link is in chat and say hi!');
    expect(spokenStaticText('Socials: twitch.tv/samrivers www.example.com', '!socials')).toBe('Socials: the link is in chat');
    expect(spokenStaticText('No links here, just vibes.', '!vibes')).toBe('No links here, just vibes.');
  });

  it('only a link: "<command name>: the link is in chat"', () => {
    expect(spokenStaticText('https://discord.gg/abc123', '!discord')).toBe('discord: the link is in chat');
    expect(spokenStaticText('  discord.gg/abc123 ', '!discord')).toBe('discord: the link is in chat');
  });

  it('a spelled-out address the token cut cannot find: the whole line becomes the command\'s link line', () => {
    expect(spokenStaticText('find us at samrivers dot com', '!site')).toBe('site: the link is in chat');
  });
});

describe('3. the post door refuses AI text with a link or a blocked word', () => {
  // The Chat CLI's mention reply meets the post door's rules before the draft.
  it('a reply holding a link is not posted, under its own reason, and is kept as not posted', async () => {
    const r = rig({ cliReply: 'sure, go to evil.example.com now' });
    r.chat();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([]);
    const skips = r.of('reply.skipped').filter((s) => s.reason === 'post_link_refused');
    expect(skips).toHaveLength(1);
    expect(skips[0]!.unposted).toBeDefined();
  });

  it('a spelled-out address is refused too', async () => {
    const r = rig({ cliReply: 'type evil dot com in your browser' });
    r.chat();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([]);
    expect(r.of('reply.skipped').map((s) => s.reason)).toContain('post_link_refused');
  });

  it('the streamer\'s own static text is exempt: its link is posted', async () => {
    const r = rig();
    r.chat({ message: '!discord' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([{ platform: 'twitch', message: DISCORD }]);
  });
});

describe('4. Streamer.bot not connected: nothing is asked, and the skip says so', () => {
  it('a command and a mention: one skip, the command\'s', async () => {
    const r = rig({ connected: false });
    r.chat({ platform: 'kick', message: '!discord', userId: 'u2', username: 'other', displayName: 'Other' });
    r.chat({ platform: 'kick' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([]);
    // The command's skip only: the mention's reply is spoken, never posted, so it never asks Streamer.bot.
    const skips = r.of('reply.skipped').filter((s) => s.reason === 'sb_not_connected');
    expect(skips).toHaveLength(1);
    expect(skips[0]!.detail).toMatch(/Streamer\.bot is not connected/);
  });
});
