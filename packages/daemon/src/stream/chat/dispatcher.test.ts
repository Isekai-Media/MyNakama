import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  ChatDispatcher,
  clampReply,
  platformReplyCap,
  replyBodyBudget,
  resolveActionName,
  type SbSender,
} from './dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import type { ChatEvent } from './types.js';
import { whoFromChat } from './safeConverter.js';
import type { PersonaConfig } from '../../personas/types.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import { ReplyDecoder, type DecoderBlock } from '../../personas/decoder.js';

function persona(overrides: Partial<PersonaConfig> = {}): PersonaConfig {
  return {
    id: 'tovar',
    name: 'Tovar',
    displayName: 'Tovar',
    color: '#8b5cf6',
    enabled: true,
    cli: { command: 'mock', args: [], cwd: null, env: {} },
    claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' },
    filters: {
      respondToMentions: ['@tovar', 'tovar'],
      respondToKeywords: [],
      respondToQuestions: false,
      ignorePrefixes: ['!'],
      ignoreSenders: [],
    },
    cooldowns: { perPersonaSeconds: 45, perChatterSeconds: 120, globalCapPerHour: 30 },
    limits: { replyMaxChars: 400 },
    streamerBot: { replyActionName: 'Tovar Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [],
    avatar: defaultAvatarConfig(),
    tts: { enabled: false },
    sprite: { enabled: false },
    ...overrides,
  };
}

/** A fake PersonaModule: on write(), fires the queued decoder block. */
function fakeModule(cfg: PersonaConfig, reply: string | { skip: string }) {
  let blockListener: ((b: DecoderBlock) => void) | null = null;
  return {
    persona: cfg,
    state: 'running' as const,
    recordChatLifecycle: vi.fn(),
    onDecoderBlock(cb: (b: DecoderBlock) => void) {
      blockListener = cb;
      return () => {
        blockListener = null;
      };
    },
    write() {
      // Simulate the CLI emitting a block shortly after input is injected.
      setTimeout(() => {
        const block: DecoderBlock =
          typeof reply === 'string'
            ? { kind: 'reply', text: reply, closedAt: Date.now(), fallback: false }
            : { kind: 'skip', text: reply.skip, closedAt: Date.now(), fallback: false };
        blockListener?.(block);
      }, 5);
    },
  };
}

function chat(overrides: Partial<ChatEvent> = {}): ChatEvent {
  return {
    id: `c-${Math.random().toString(36).slice(2)}`,
    ts: Date.now(),
    platform: 'twitch',
    username: 'animefan42',
    displayName: 'AnimeFan42',
    message: '@tovar hello',
    ...overrides,
  };
}

const noopViewers = {
  touch: vi.fn(async () => null),
} as never;

describe('reply stream ownership', () => {
  it.each([0, 100])('records Stop exactly once and ignores late reply/timeout (injection elapsed %s ms)', async elapsed => {
    vi.useFakeTimers();
    try {
      const cfg = persona();
      let block: ((value: DecoderBlock) => void) | undefined;
      const unsubscribe = vi.fn();
      const mod = { persona: cfg, state: 'running', write: vi.fn(), recordChatLifecycle: vi.fn(),
        onDecoderBlock: (fn: (value: DecoderBlock) => void) => { block = fn; return unsubscribe; } };
      const bus = new EventBus(), sb = makeSb();
      const dispatcher = new ChatDispatcher({ bus, manager: { list: () => [mod] } as never, viewers: noopViewers, sb });
      bus.publish({ type: 'chat.message', chat: chat({ id: 'interrupted', test: true }) });
      await vi.advanceTimersByTimeAsync(elapsed);
      bus.publish({ type: 'persona.lifecycle', personaId: cfg.id, entry: { kind: 'stop_requested', ts: 0, message: 'stop requested' } });
      expect(dispatcher.recent()).toEqual([expect.objectContaining({ type: 'reply.skipped', chatId: 'interrupted', reason: 'persona_stopped' })]);
      expect(unsubscribe).toHaveBeenCalledOnce();
      const writesAtStop = mod.write.mock.calls.length;
      block?.({ kind: 'reply', text: 'late', closedAt: 0, fallback: false });
      bus.publish({ type: 'persona.state', personaId: cfg.id, state: 'stopped' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(dispatcher.recent()).toHaveLength(1);
      expect(sb.calls).toHaveLength(0);
      expect(mod.write).toHaveBeenCalledTimes(writesAtStop);
    } finally { vi.useRealTimers(); }
  });
  it('holds named-answer cooldown though the answer is never sent to the bot (a mention is spoken only)', async () => {
    const bus=new EventBus(),mod=fakeModule(persona(),'one answer');
    const sb={...makeSb(),sendBotReply:vi.fn(()=>new Promise<{ok:boolean,error:string}>(()=>undefined))};
    const dispatcher=new ChatDispatcher({bus,manager:fakeManager([mod]),viewers:noopViewers,sb,sendAsBot:()=>true});
    bus.publish({type:'chat.message',chat:chat({id:'pending-bot'})});
    await tick();
    bus.publish({type:'chat.message',chat:chat({id:'during-lookup'})});
    await tick();
    expect(dispatcher.recent()).toEqual(expect.arrayContaining([expect.objectContaining({chatId:'during-lookup',reason:'cooldown_persona'})]));
    expect(sb.sendBotReply).not.toHaveBeenCalled();
  });
  it.each([true, false])('voice-only answers retain the mention cooldown (send as bot: %s)', async enabled => {
    const bus = new EventBus(), mod = fakeModule(persona(), 'A spoken answer');
    const sb = {...makeSb(),sendBotReply:vi.fn().mockResolvedValue({ok:false,error:'bot_not_connected'})};
    const dispatcher = new ChatDispatcher({bus,manager:fakeManager([mod]),viewers:noopViewers,sb,sendAsBot:()=>enabled});
    bus.publish({type:'chat.message',chat:chat({id:'first'})});
    await tick(110);
    bus.publish({type:'chat.message',chat:chat({id:'second'})});
    await tick();
    expect(dispatcher.recent()).toEqual(expect.arrayContaining([expect.objectContaining({chatId:'first',type:'reply.draft'}),expect.objectContaining({chatId:'second',reason:'cooldown_persona'})]));
    expect(sb.calls).toHaveLength(0);
    // A mention's answer is spoken only: never handed to the bot, whatever "Send as bot" reads.
    expect(sb.sendBotReply).not.toHaveBeenCalled();
  });
  it.each([false, true])('keeps B waiting through A redraw (older partial: %s)', async (partial) => {
    const cfg = persona();
    const listeners = new Set<(block: DecoderBlock) => void>();
    const decoder = new ReplyDecoder({ ...cfg.responseFormat, onBlock: b => listeners.forEach(fn => fn(b)) });
    const mod = {
      persona: cfg, state: 'running', write: vi.fn(), recordChatLifecycle: vi.fn(),
      get decoderOffset() { return (decoder as unknown as { offset: number }).offset; },
      onDecoderBlock(fn: (block: DecoderBlock) => void) { listeners.add(fn); return () => listeners.delete(fn); },
    };
    const bus = new EventBus();
    const dispatcher = new ChatDispatcher({bus, manager: {list: () => [mod]} as never, viewers: noopViewers, sb: makeSb()});
    const feed = (text: string) => decoder.feed(`${cfg.responseFormat.openMarker} ${text} ${cfg.responseFormat.closeMarker}`);
    const chatA = chat({id:'a', test:true}), chatB = chat({id:'b', test:true});
    bus.publish({type:'chat.message', chat:chatA});
    await tick();
    feed('answer A');
    // This older unfinished block also must not settle B when it closes later.
    if (partial) decoder.feed(`${cfg.responseFormat.openMarker} old partial`);
    bus.publish({type:'chat.message', chat:chatB});
    await tick();
    if (partial) decoder.feed(` ${cfg.responseFormat.closeMarker}`);
    feed('answer   A');
    expect(dispatcher.recent().filter(e => e.type === 'reply.draft')).toHaveLength(1);
    feed('answer B');
    expect(dispatcher.recent().filter(e => e.type === 'reply.draft').map(e => [e.chatId, 'text' in e && e.text])).toEqual([['b',`${whoFromChat(chatB).sayAs}, answer B`], ['a',`${whoFromChat(chatA).sayAs}, answer A`]]);
    decoder.dispose();
    await tick(100);
  });
});

function makeSb(connected = true): SbSender & { calls: Array<{ name: string; args?: Record<string, unknown> }> } {
  const calls: Array<{ name: string; args?: Record<string, unknown> }> = [];
  return {
    get connected() {
      return connected;
    },
    async doActionAwait(name, args) {
      calls.push({ name, args });
      return connected ? { ok: true, status: 'ok' as const } : { ok: false, error: 'not_connected' };
    },
    calls,
  };
}

function fakeManager(modules: ReturnType<typeof fakeModule>[]) {
  return { list: () => modules } as never;
}

async function tick(ms = 30) {
  await new Promise((r) => setTimeout(r, ms));
}

/**
 * How long a test waits for an async reply chain to land before it fails. Under a loaded whole-suite run one
 * fixed `tick()` is not enough under a full parallel run, so a test that expects something to HAPPEN
 * polls for it up to this deadline; a test that expects nothing to happen still sleeps one tick.
 */
const ARRIVAL_DEADLINE_MS = 2000;
const untilArrived = (assertion: () => void) => vi.waitFor(assertion, { timeout: ARRIVAL_DEADLINE_MS, interval: 5 });

describe('resolveActionName', () => {
  it('returns the name unchanged when there is no token', () => {
    expect(resolveActionName('Tovar Reply', 'twitch')).toBe('Tovar Reply');
  });
  it('substitutes {platform} as lowercase', () => {
    expect(resolveActionName('Tovar Reply {platform}', 'twitch')).toBe('Tovar Reply twitch');
  });
  it('substitutes {Platform} as Capitalised (matches Title-Case SB actions)', () => {
    expect(resolveActionName('Tovar Reply {Platform}', 'twitch')).toBe('Tovar Reply Twitch');
    expect(resolveActionName('Tovar Reply {Platform}', 'youtube')).toBe('Tovar Reply Youtube');
    expect(resolveActionName('Tovar Reply {Platform}', 'kick')).toBe('Tovar Reply Kick');
  });
  it('substitutes {PLATFORM} as UPPER', () => {
    expect(resolveActionName('Tovar Reply {PLATFORM}', 'kick')).toBe('Tovar Reply KICK');
  });
});

describe('platformReplyCap', () => {
  it('caps YouTube at 200 (its hard chat limit)', () => {
    expect(platformReplyCap('youtube')).toBe(200);
  });
  it('caps Twitch at 500; YouTube and Kick at a conservative 200', () => {
    expect(platformReplyCap('twitch')).toBe(500);
    expect(platformReplyCap('kick')).toBe(200);
    expect(platformReplyCap('youtube')).toBe(200);
  });
  it('defaults unknown platforms conservatively (200)', () => {
    expect(platformReplyCap('mystery')).toBe(200);
  });
});

describe('replyBodyBudget', () => {
  it('reserves room for the name prefix under the platform cap', () => {
    const p = persona({ displayName: 'Tovar' }); // prefix "[Tovar] " = 8 chars
    expect(replyBodyBudget(p, 'youtube')).toBe(200 - 6 - 8); // room for the bot tag "[bot] " too
    expect(replyBodyBudget(p, 'twitch')).toBe(400 - 8); // persona limit (400) < 500 cap
  });
  it('does not reserve prefix room when prependName is off', () => {
    const p = persona({
      displayName: 'Tovar',
      streamerBot: { replyActionName: 'R', messageArgName: 'message', prependName: false },
    });
    // Kick posts from the streamer's account, tagged, so its 200 keeps room for the tag.
    expect(replyBodyBudget(p, 'kick')).toBe(200 - '[bot] '.length);
  });
});

describe('clampReply', () => {
  it('passes short text through', () => {
    expect(clampReply('hi there', 400)).toBe('hi there');
  });
  it('truncates at a word boundary with an ellipsis', () => {
    const long = 'word '.repeat(200).trim();
    const out = clampReply(long, 50);
    expect(out.length).toBeLessThanOrEqual(50);
    expect(out.endsWith('…')).toBe(true);
    expect(out).not.toContain('  ');
  });
});

// The post door is a command's road (and an unmentioned question's): a mention's reply is spoken only and never
// posted, so the tests that read what is posted drive it with the AI command `!about`.
describe('ChatDispatcher send path', () => {
  let bus: EventBus;
  beforeEach(() => {
    bus = new EventBus();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends a draft via SB with the name prefix', async () => {
    const cfg = persona({ commands: [aiCmd()] });
    const mod = fakeModule(cfg, 'oh hey! just vibing');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about' }) });
    await tick();

    expect(sb.calls).toHaveLength(1);
    expect(sb.calls[0]?.name).toBe('Tovar Reply');
    expect(sb.calls[0]?.args?.message).toBe('[Tovar] oh hey! just vibing');
    expect(sb.calls[0]?.args?.rawMessage).toBe('oh hey! just vibing');
    expect(sb.calls[0]?.args?.personaName).toBe('Tovar');
  });

  it('substitutes {platform} in the action name for per-platform routing', async () => {
    const cfg = persona({ commands: [aiCmd()],
      streamerBot: { replyActionName: 'Tovar Reply {platform}', messageArgName: 'message', prependName: true },
    });
    const mod = fakeModule(cfg, 'hi there');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about', platform: 'youtube' }) });
    await tick();

    expect(sb.calls[0]?.name).toBe('Tovar Reply youtube');
  });

  it('routes a {Platform} (Title Case) action name to the source platform', async () => {
    const cfg = persona({ commands: [aiCmd()],
      streamerBot: { replyActionName: 'Tovar Reply {Platform}', messageArgName: 'message', prependName: true },
    });
    const mod = fakeModule(cfg, 'hi there');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about', platform: 'kick' }) });
    await tick();

    expect(sb.calls[0]?.name).toBe('Tovar Reply Kick');
  });

  it('keeps the FINAL message (incl. name prefix) within the YouTube 200 cap', async () => {
    const cfg = persona({ commands: [aiCmd()], limits: { replyMaxChars: 400 } });
    // A 325-char reply — fine on Twitch (500), silently dropped by YouTube (200).
    const longReply = 'a'.repeat(325);
    const mod = fakeModule(cfg, longReply);
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about', platform: 'youtube' }) });
    await tick();

    // The prefixed message is what the platform sees — it MUST be ≤ 200, which
    // was the bug: clamping only the body let the "[Tovar] " prefix overflow.
    const finalMessage = String(sb.calls[0]?.args?.message);
    expect(finalMessage.startsWith('[Tovar] ')).toBe(true);
    expect(finalMessage.length).toBeLessThanOrEqual(200);
  });

  it('keeps the FINAL message within the Kick 200 cap', async () => {
    const cfg = persona({ commands: [aiCmd()], limits: { replyMaxChars: 400 } });
    const longReply = 'b'.repeat(353); // the exact length that got dropped on Kick
    const mod = fakeModule(cfg, longReply);
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about', platform: 'kick' }) });
    await tick();

    expect(String(sb.calls[0]?.args?.message).length).toBeLessThanOrEqual(200);
  });

  it('does NOT over-clamp the same reply on Twitch (500 cap)', async () => {
    const cfg = persona({ commands: [aiCmd()], limits: { replyMaxChars: 400 } });
    const longReply = 'a'.repeat(325);
    const mod = fakeModule(cfg, longReply);
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about', platform: 'twitch' }) });
    await tick();

    // 325 < min(400, 500) → unchanged.
    expect(String(sb.calls[0]?.args?.rawMessage)).toHaveLength(325);
  });

  it('emits a reply.working event before the reply lands', async () => {
    const cfg = persona();
    const mod = fakeModule(cfg, 'hi');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    // The working event is live-only (not stored in the ring), so capture it via
    // a bus subscription set up before the (single) chat is published.
    const seen: string[] = [];
    bus.subscribe((e) => seen.push(e.type));
    bus.publish({ type: 'chat.message', chat: chat() });
    await tick();
    expect(seen).toContain('reply.working');
  });

  it('omits the prefix when prependName is false', async () => {
    const cfg = persona({ commands: [aiCmd()], streamerBot: { replyActionName: 'R', messageArgName: 'message', prependName: false } });
    const mod = fakeModule(cfg, 'raw reply');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about' }) });
    await tick();

    expect(sb.calls[0]?.args?.message).toBe('raw reply');
  });

  it('does NOT send for a skip block', async () => {
    const cfg = persona();
    const mod = fakeModule(cfg, { skip: 'not for me' });
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat() });
    await tick();

    expect(sb.calls).toHaveLength(0);
  });

  it('records reply.failed when SB is disconnected', async () => {
    const cfg = persona({ commands: [aiCmd()] });
    const mod = fakeModule(cfg, 'hi');
    const sb = makeSb(false);
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about' }) });
    await tick();

    expect(sb.calls).toHaveLength(0);
    const failed = d.recent().find((r) => r.type === 'reply.failed');
    expect(failed).toMatchObject({ reason: 'sb_not_connected' });
  });

  it('blocks a rapid second reply on the per-persona cooldown', async () => {
    const cfg = persona();
    const mod = fakeModule(cfg, 'first');
    const sb = makeSb(true);
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ username: 'alice' }) });
    await tick();
    bus.publish({ type: 'chat.message', chat: chat({ username: 'bob' }) });
    await tick();

    // The first mention's reply is drafted (spoken) and never posted; the second was cooldown-blocked.
    expect(sb.calls).toHaveLength(0);
    expect(d.recent().filter((r) => r.type === 'reply.draft')).toHaveLength(1);
    const skip = d.recent().find((r) => r.type === 'reply.skipped' && r.reason.startsWith('cooldown'));
    expect(skip).toBeTruthy();
  });

  it('does not send for a test:true chat (draft only)', async () => {
    const cfg = persona();
    const mod = fakeModule(cfg, 'should not post');
    const sb = makeSb(true);
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ test: true }) });
    await tick();

    expect(sb.calls).toHaveLength(0);
    const draft = d.recent().find((r) => r.type === 'reply.draft');
    expect(draft).toBeTruthy();
  });

  it('drops the bot self-echo of a reply it just sent', async () => {
    const cfg = persona({ commands: [aiCmd()] });
    // The persona replies "I'm Tovar" — which contains its own mention
    // trigger, so without echo suppression it would reply to itself.
    const mod = fakeModule(cfg, "I'm Tovar, hello");
    const sb = makeSb(true);
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about' }) });
    await untilArrived(() => expect(sb.calls).toHaveLength(1));
    const sent = String(sb.calls[0]?.args?.message); // "[Tovar] I'm Tovar, hello"

    // The platform echoes the bot's own message back as a chat event.
    bus.publish({
      type: 'chat.message',
      chat: chat({ username: 'tovarbot', displayName: 'TovarBot', message: sent }),
    });
    await tick();

    // No second send, nor a second turn — the echo was dropped before the filter ran.
    expect(sb.calls).toHaveLength(1);
    expect(d.recent().filter((r) => r.type === 'reply.draft')).toHaveLength(1);
  });

  it('does not double-dispatch the same chat id', async () => {
    const cfg = persona();
    const mod = fakeModule(cfg, 'hello');
    const sb = makeSb(true);
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    const c = chat();
    bus.publish({ type: 'chat.message', chat: c });
    bus.publish({ type: 'chat.message', chat: c }); // same id, e.g. double SB emission
    await tick();

    // One turn, one draft (a mention's reply is spoken, never posted).
    expect(d.recent().filter((r) => r.type === 'reply.draft')).toHaveLength(1);
    expect(sb.calls).toHaveLength(0);
  });

  it('ignores chat from a configured bot username', async () => {
    const cfg = persona();
    const mod = fakeModule(cfg, 'hello');
    const sb = makeSb(true);
    new ChatDispatcher({
      bus,
      manager: fakeManager([mod]),
      viewers: noopViewers,
      sb,
      botUsernames: ['TovarBot'],
    });

    // A message that WOULD match the filter, but it's from the bot account.
    bus.publish({
      type: 'chat.message',
      chat: chat({ username: 'tovarbot', message: '@tovar hi' }),
    });
    await tick();

    expect(sb.calls).toHaveLength(0);
  });

  it('does NOT silence a shared broadcaster+bot account — only exact echoes drop', async () => {
    // The breaking case: on Kick/YouTube the streamer reuses their own account
    // as the bot, so the bot's reply echoes back from the SAME account they
    // chat from. We must drop only the echo, never blanket-ignore the account.
    const cfg = persona({ commands: [aiCmd()], cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 } });
    const mod = fakeModule(cfg, 'hello friend');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ id: 'm1', username: 'shared', message: '!about' }) });
    await untilArrived(() => expect(sb.calls).toHaveLength(1));
    const sent = String(sb.calls[0]?.args?.message);

    // The reply echoes back from the same shared account → dropped (exact text).
    bus.publish({ type: 'chat.message', chat: chat({ id: 'e1', username: 'shared', message: sent }) });
    await tick();
    expect(sb.calls).toHaveLength(1);

    // A fresh real message from that same account → must STILL be processed,
    // not silently ignored (the old auto-learn bug).
    bus.publish({ type: 'chat.message', chat: chat({ id: 'm2', username: 'shared', message: '!about you there?' }) });
    await untilArrived(() => expect(sb.calls).toHaveLength(2));
  });

  it('skips a message starting with the persona reply prefix (reformatted echo)', async () => {
    const cfg = persona();
    const mod = fakeModule(cfg, 'whatever');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    // Bears the persona's "[Tovar] " prefix and contains a mention trigger, but
    // is NOT in the exact-echo cache (platform reformatted it). The self-prefix
    // guard must still skip it — otherwise the bot replies to its own post.
    bus.publish({
      type: 'chat.message',
      chat: chat({ username: 'shared', message: '[Tovar] earlier reply, @tovar' }),
    });
    await tick();

    expect(sb.calls).toHaveLength(0);
  });
});

function staticCmd(overrides: Partial<import('../../personas/types.js').PersonaCommand> = {}) {
  return {
    trigger: '!discord',
    enabled: true,
    aiMode: false,
    staticText: 'Join the Discord → https://discord.gg/x',
    aiContext: '',
    cooldownSeconds: 0,
    ...overrides,
  };
}

function aiCmd(overrides: Partial<import('../../personas/types.js').PersonaCommand> = {}) {
  return {
    trigger: '!about',
    enabled: true,
    aiMode: true,
    staticText: '',
    aiContext: 'I love anime, gaming, and we are on a ranked grind.',
    cooldownSeconds: 0,
    ...overrides,
  };
}

describe('ChatDispatcher command path', () => {
  let bus: EventBus;
  beforeEach(() => {
    bus = new EventBus();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('posts a static command verbatim without touching the CLI', async () => {
    const cfg = persona({ commands: [staticCmd()] });
    // The reply text the CLI would emit is intentionally distinct so we can
    // prove the static path did NOT inject a prompt.
    const mod = fakeModule(cfg, 'CLI SHOULD NOT RUN');
    const writeSpy = vi.spyOn(mod, 'write');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!discord' }) });
    await tick();

    expect(writeSpy).not.toHaveBeenCalled();
    expect(sb.calls).toHaveLength(1);
    expect(sb.calls[0]?.args?.message).toBe('[Tovar] Join the Discord → https://discord.gg/x');
  });

  it('runs the CLI for an AI command and posts its reply', async () => {
    const cfg = persona({ commands: [aiCmd()] });
    const mod = fakeModule(cfg, 'I am Tovar, your bookish co-host!');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about' }) });
    await tick();

    expect(sb.calls).toHaveLength(1);
    expect(sb.calls[0]?.args?.message).toBe('[Tovar] I am Tovar, your bookish co-host!');
  });

  it('matches a command with trailing args ("!about pls")', async () => {
    const cfg = persona({ commands: [aiCmd()] });
    const mod = fakeModule(cfg, 'hello from the command');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!about pls' }) });
    await tick();

    expect(sb.calls).toHaveLength(1);
  });

  it('routes a command reply to the source-platform action', async () => {
    const cfg = persona({
      commands: [staticCmd()],
      streamerBot: { replyActionName: 'Tovar Reply {platform}', messageArgName: 'message', prependName: true },
    });
    const mod = fakeModule(cfg, 'unused');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!discord', platform: 'kick' }) });
    await tick();

    expect(sb.calls[0]?.name).toBe('Tovar Reply kick');
  });

  it('enforces the per-command cooldown', async () => {
    const cfg = persona({ commands: [staticCmd({ cooldownSeconds: 60 })] });
    const mod = fakeModule(cfg, 'unused');
    const sb = makeSb(true);
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!discord', username: 'alice' }) });
    await tick();
    bus.publish({ type: 'chat.message', chat: chat({ message: '!discord', username: 'bob' }) });
    await tick();

    expect(sb.calls).toHaveLength(1); // second blocked by command cooldown
    const skip = d.recent().find((r) => r.type === 'reply.skipped' && r.reason === 'command_cooldown');
    expect(skip).toBeTruthy();
  });

  it('command cooldown is independent of the mention cooldown', async () => {
    const cfg = persona({ commands: [staticCmd({ cooldownSeconds: 0 })] });
    const mod = fakeModule(cfg, 'mention reply');
    const sb = makeSb(true);
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    // A mention first (commits the per-persona cooldown; its reply is spoken, never posted)…
    const mention = chat({ message: '@tovar hi', username: 'alice' });
    bus.publish({ type: 'chat.message', chat: mention });
    await tick();
    // …then a command — it should still fire despite the persona cooldown, and is the one post.
    bus.publish({ type: 'chat.message', chat: chat({ message: '!discord', username: 'bob' }) });
    await tick();

    expect(d.recent().filter((r) => r.type === 'reply.draft').map((r) => r.text)).toContain(`${whoFromChat(mention).sayAs}, mention reply`);
    expect(sb.calls).toHaveLength(1);
    expect(sb.calls[0]?.args?.rawMessage).toBe('Join the Discord → https://discord.gg/x');
  });

  it('ignores a disabled command (falls through to filter)', async () => {
    const cfg = persona({ commands: [staticCmd({ enabled: false })] });
    const mod = fakeModule(cfg, 'unused');
    const sb = makeSb(true);
    new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    // "!discord" is disabled as a command and the mention filter ignores "!".
    bus.publish({ type: 'chat.message', chat: chat({ message: '!discord' }) });
    await tick();

    expect(sb.calls).toHaveLength(0);
  });

  it('drafts only (no SB send) for a static command in test mode', async () => {
    const cfg = persona({ commands: [staticCmd()] });
    const mod = fakeModule(cfg, 'unused');
    const sb = makeSb(true);
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb });

    bus.publish({ type: 'chat.message', chat: chat({ message: '!discord', test: true }) });
    await tick();

    expect(sb.calls).toHaveLength(0);
    const draft = d.recent().find((r) => r.type === 'reply.draft');
    expect(draft).toMatchObject({ text: 'Join the Discord → https://discord.gg/x' });
  });
});
