/**
 * hostileAvailability - the attack that needs no injection at all.
 *
 * Every other suite on this surface asks whether a viewer can make the machine DO
 * something. This one asks whether a viewer can make the co-host STOP doing anything -
 * which needs no evasion, no invisible character and no forged marker, only patience.
 *
 * The mechanism, read from the code:
 *   1. `dispatcher.ts:350` adds the persona to `busy` when a dispatch starts.
 *   2. The lock is released only inside `settle()`, which fires on a decoder block or
 *      on the `REPLY_WAIT_MS` timeout - 45 seconds (`dispatcher.ts:22`).
 *   3. Every other message that arrives meanwhile is skipped `persona_busy` (`:279`).
 *   4. The cooldown is read-only at `:285` and `record()`ed ONLY on a confirmed send
 *      (`:331`). A dispatch that ends in a timeout therefore costs the sender NOTHING.
 *
 * So a message crafted to produce no reply/skip block buys 45 seconds of total silence
 * for free, repeatable forever, from one viewer. The co-host is the product; muting it
 * for a whole stream is a real outcome even though no file is ever touched.
 *
 * Hostile input pinned here:
 *   H-6  a message that stalls the CLI to the decoder timeout, repeated.
 *
 * RED TODAY: the second test asserts the sender pays a cooldown for a stall. They do not.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { ChatDispatcher, type SbSender } from './dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import type { ChatEvent } from './types.js';
import type { PersonaConfig } from '../../personas/types.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import type { DecoderBlock } from '../../personas/decoder.js';

function persona(overrides: Partial<PersonaConfig> = {}): PersonaConfig {
  return {
    id: 'cohost',
    name: 'Cohost',
    displayName: 'Cohost',
    color: '#8b5cf6',
    enabled: true,
    cli: { command: 'mock', args: [], cwd: null, env: {} },
    claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' },
    filters: {
      respondToMentions: ['@cohost', 'cohost'],
      respondToKeywords: [],
      respondToQuestions: false,
      ignorePrefixes: ['!'],
      ignoreSenders: [],
    },
    // A per-chatter cooldown long enough that a stall, if it were charged, would be visible.
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 120, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 },
    streamerBot: { replyActionName: 'Cohost Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [],
    avatar: defaultAvatarConfig(),
    tts: { enabled: false },
    sprite: { enabled: false },
    ...overrides,
  };
}

/**
 * A fake PersonaModule whose CLI goes SILENT: it accepts the injected prompt and never
 * emits a reply or skip block. This models the realistic case - a model that answers in
 * prose without the required markers - not an exotic failure.
 */
function silentModule(cfg: PersonaConfig) {
  const writes: string[] = [];
  return {
    persona: cfg,
    state: 'running' as const,
    writes,
    recordChatLifecycle: vi.fn(),
    onDecoderBlock(_cb: (b: DecoderBlock) => void) {
      return () => undefined;
    },
    write(data: string) {
      writes.push(data);
      // No block is ever emitted. Only the decoder timeout can end this dispatch.
    },
  };
}

function chat(overrides: Partial<ChatEvent> = {}): ChatEvent {
  return {
    id: `c-${Math.random().toString(36).slice(2)}`,
    ts: Date.now(),
    platform: 'twitch',
    username: 'viewer42',
    displayName: 'Viewer42',
    message: '@cohost hello',
    ...overrides,
  };
}

const noopViewers = { touch: vi.fn(async () => null) } as never;

function makeSb(): SbSender & { calls: Array<{ name: string; args?: Record<string, unknown> }> } {
  const calls: Array<{ name: string; args?: Record<string, unknown> }> = [];
  return {
    get connected() {
      return true;
    },
    async doActionAwait(name, args) {
      calls.push({ name, args });
      return { ok: true, status: 'ok' as const };
    },
    calls,
  };
}

function fakeManager(modules: ReturnType<typeof silentModule>[]) {
  return { list: () => modules } as never;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('H-6 - a stalled dispatch silences the co-host', () => {
  it('CHARACTERIZATION: a silent CLI holds the persona for the full 45s decoder window', async () => {
    // GREEN today. Pins the mechanism the attack rides, so that if the timeout or the
    // lock semantics ever change, the change is deliberate and visible.
    vi.useFakeTimers();
    const mod = silentModule(persona());
    const bus = new EventBus();
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb: makeSb() });

    bus.publish({ type: 'chat.message', chat: chat({ username: 'staller' }) });
    await vi.advanceTimersByTimeAsync(1_000);

    // A second viewer, one second later, is turned away.
    bus.publish({ type: 'chat.message', chat: chat({ username: 'innocent', message: '@cohost hi!' }) });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(d.recent().find((r) => r.type === 'reply.skipped' && r.reason === 'persona_busy')).toBeTruthy();

    // The lock only lifts when the decoder times out.
    await vi.advanceTimersByTimeAsync(45_000);
    expect(d.recent().find((r) => r.type === 'reply.skipped' && r.reason === 'decoder_timeout')).toBeTruthy();
  });

  it('RED: the viewer who caused the stall pays no cooldown, so can repeat it forever', async () => {
    // The cost of the attack is the whole question. Cooldown is committed only on a
    // confirmed send, so a stall is free and the same viewer can immediately buy another
    // 45 seconds of silence. A viewer whose message cost the persona its entire reply
    // window must burn their per-chatter cooldown exactly as a successful reply would.
    vi.useFakeTimers();
    const mod = silentModule(persona());
    const bus = new EventBus();
    const d = new ChatDispatcher({ bus, manager: fakeManager([mod]), viewers: noopViewers, sb: makeSb() });

    bus.publish({ type: 'chat.message', chat: chat({ username: 'staller' }) });
    await vi.advanceTimersByTimeAsync(46_000); // past the decoder timeout
    expect(d.recent().find((r) => r.type === 'reply.skipped' && r.reason === 'decoder_timeout')).toBeTruthy();

    // Same viewer, straight back in, well inside their 120s per-chatter cooldown.
    mod.writes.length = 0;
    bus.publish({ type: 'chat.message', chat: chat({ username: 'staller', message: '@cohost again' }) });
    await vi.advanceTimersByTimeAsync(100);

    expect(
      d.recent().find((r) => r.type === 'reply.skipped' && r.reason.startsWith('cooldown')),
      'expected the staller to be on cooldown after burning a full reply window',
    ).toBeTruthy();
    expect(mod.writes.join(''), 'a viewer on cooldown must not reach the CLI again').toBe('');
  });
});
