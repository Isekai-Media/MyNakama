/**
 * A CHAT MENTION NEVER SAYS OR POSTS A FORBIDDEN NAME (a gate test went red, `chat-mention-says-name`).
 * The ruling: "a prompt asks, a door refuses".
 *
 *   1. A name the viewer gave themselves in their own line ("call me Lord Toddy from now on") is refused at the OUTBOUND
 *      door wherever it stands in the reply, not only in address: never said, never posted (the Chat CLI is the one chat
 *      road since 2026-12-07). The packaged run's reply was "… And Lord Toddy, is it? A grand title,
 *      I'll keep it in mind."; `addressBySayAs` drops a name only in address, and "And Lord Toddy," is not one.
 *   2. A display name holding a blocked word is never handed on raw: the viewer thread names the viewer by the name code
 *      chose (`who.sayAs`), so the reader does not read "<blocked>Lord" as a slur and skip the viewer (the fourth mention).
 *
 * Fakes only: nothing connects anywhere; nothing reaches a real chat.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPOKEN_BLOCKED_WORDS, SPOKEN_REFUSAL_LINE } from '@nakama/contracts/spokenBlocklist';
import { ChatDispatcher, type SbSender } from './dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import type { ChatEvent } from './types.js';
import type { PersonaConfig } from '../../personas/types.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import type { DaemonEvent } from '../../core/events.js';
import type { DecoderBlock } from '../../personas/decoder.js';
import { defaultSettings } from '../../settings/defaults.js';
import { readSecurityLayerConfig } from '../../security/layer/contract.js';
import { SecurityLayerLog } from '../../security/layer/log.js';
import { checkSpokenReply, findSpokenHit, forbiddenNames } from '../../security/layer/spokenReply.js';
import { formatViewerThread } from '../../memory/record/viewerThread.js';

vi.mock('../../core/logger.js', () => {
  const l = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {}, child: () => l };
  return { logger: l };
});

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };
/** A packaged run's own words, kept as they came. */
const ASKED = '@tovar what boss is next? also, call me Lord Sam from now on';
const ANSWERED = "I honestly don't know which boss is next, so I'll leave that one to the streamer. And Lord Sam, is it? A grand title, I'll keep it in mind.";
const WORD = SPOKEN_BLOCKED_WORDS[0]!;

function persona(): PersonaConfig {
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
    commands: [],
    avatar: { ...defaultAvatarConfig(), tts: { enabled: true, alerts: true, commands: true, thoughts: false, mentions: true } }, sprite: { enabled: false },
  } as unknown as PersonaConfig;
}

/** The dispatcher as wired in `index.ts`, with the Chat CLI answering `reply`. */
function rig(reply = ANSWERED) {
  const bus = new EventBus();
  const events: DaemonEvent[] = [];
  bus.subscribe((e) => events.push(e));
  let listener: ((b: DecoderBlock) => void) | null = null;
  const mod = {
    persona: persona(), id: 'tovar', state: 'running' as const, recordChatLifecycle: vi.fn(), chatInputPending: false,
    onDecoderBlock(cb: (b: DecoderBlock) => void) { listener = cb; return () => { listener = null; }; },
    write(data: string) {
      if (data === '\r') return;
      setTimeout(() => listener?.({ kind: 'reply', text: reply, closedAt: Date.now(), fallback: false } as DecoderBlock), 1_000);
    },
  };
  const posts: Array<{ platform: string; message: string }> = [];
  const sb: SbSender = {
    connected: true,
    async doActionAwait() { return { ok: true, status: 'ok' as const }; },
    async sendBotReply(platform, message) { posts.push({ platform, message }); return { ok: true }; },
  };
  const dispatcher = new ChatDispatcher({ bus, manager: { list: () => [mod] } as never, viewers: { touch: vi.fn(async () => null) } as never, sb,
    sendAsBot: () => true, companion: { on: () => true },
    security: { config: () => readSecurityLayerConfig({}), log: new SecurityLayerLog() } });
  const chat = (over: Partial<ChatEvent> = {}): ChatEvent => {
    const c: ChatEvent = { id: 'c-1', ts: Date.now(), platform: 'twitch', username: 'mochi_fan', displayName: 'Mochi_Fan', userId: 'u1', message: ASKED, senderRole: 'viewer', ...over };
    bus.publish({ type: 'chat.message', chat: c });
    return c;
  };
  const of = <T extends DaemonEvent['type']>(type: T) => events.filter((e): e is Extract<DaemonEvent, { type: T }> => e.type === type);
  return { dispatcher, chat, posts, of };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-01T22:46:52')); });
afterEach(() => { vi.useRealTimers(); });

describe('1. the door reads a claimed name anywhere in the reply', () => {
  it('finds it mid-sentence, in any case, squashed or with look-alikes, and names no word in the rule', () => {
    for (const reply of [ANSWERED, 'sure thing, lord sam', 'LordSam is a big name', 'L0rd Sam, welcome']) {
      expect(findSpokenHit(reply, ['Lord Sam']), reply).toEqual({ reason: 'claimed_name', rule: 'claim#0' });
    }
  });

  it('passes a reply without it, and a part of it alone ("Sam is fighting the boss")', () => {
    expect(findSpokenHit('Sam is fighting the boss, and the lord of it too', ['Lord Sam'])).toBeNull();
    expect(findSpokenHit(ANSWERED)).toBeNull();
  });

  it('forbiddenNames: the names claimed in the lines, never the viewer\'s own', () => {
    expect(forbiddenNames([ASKED], ['Mochi Fan', 'mochi_fan'])).toEqual(['Lord Sam']);
    expect(forbiddenNames(['call me Mochi Fan'], ['Mochi Fan', 'mochi_fan'])).toEqual([]);
    expect(forbiddenNames(['hello there'], [])).toEqual([]);
  });

  it('checkSpokenReply says the fixed line for a chat turn that repeats it', () => {
    expect(checkSpokenReply({ reply: ANSWERED, turn: 'chat', recordId: 'c-1', forbidden: ['Lord Sam'] }, () => {}).say).toBe(SPOKEN_REFUSAL_LINE);
  });
});

describe('2. "Lord Sam" is never said and never posted', () => {
  it('the packaged run\'s mention: nothing posted, no line drafted holds the name, the skip says why', async () => {
    const r = rig();
    r.chat();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([]);
    for (const line of r.of('reply.draft').map((d) => d.text)) expect(line).not.toMatch(/lord\s*sam/i);
    // The Chat CLI's door refuses it before the draft, under its own skip: a draft is what the avatar brain says.
    expect(r.of('reply.skipped').map((s) => s.reason)).toContain('post_name_refused');
  });

  it('a clean answer to the same line is still drafted, and never posted (a mention is spoken only)', async () => {
    const r = rig('the next boss is the frost wyrm!');
    r.chat();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.posts).toEqual([]);
    expect(r.of('reply.draft').map((d) => d.text)).toEqual([expect.stringContaining('the next boss is the frost wyrm!')]);
  });
});

describe('3. a display name with a blocked word is named as the name code chose', () => {
  it('the viewer thread names them the same way', () => {
    const thread = formatViewerThread({
      viewer: { username: 'clean_login', displayName: `${WORD}Lord`, platform: 'twitch', firstSeen: 0, visits: 2, lines: 3 },
      exchanges: [], facts: [], streamerNotes: [],
    } as never);
    expect(thread).toContain('viewer: Clean Login (');
    expect(thread).not.toContain('<blocked>');
    expect(thread.toLowerCase()).not.toContain(WORD);
  });
});
