/**
 * A role CLI that holds one running session (a Codex persona's conversation role): the pool never ends
 * it for being idle, sends it the long rules once and the pointer after, and ends it when the persona goes Off.
 * A per-turn role CLI (one process per turn, no memory of its own) does none of those: it may end when idle,
 * and it is sent the long rules on every turn.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliPool, RULES_RESEND_EVERY_TURNS, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';

/** A turn-transport module: prompts arrive whole through `submitPrompt`, as on Codex and Grok. */
class TurnModule implements PoolModule {
  state = 'stopped'; bytesSeen = 0; starts = 0; stops = 0;
  prompts: string[] = [];
  /** What each prompt was sent with beside its text (the history form, the turn's origin). */
  sent: Array<{ history?: string; origin?: string } | undefined> = [];
  /** Set while a stop is in flight, to prove the pool waits for it. */
  closing: Promise<void> | undefined;
  private listeners = new Set<(b: DecoderBlock) => void>();
  private speech = new Set<(phrase: string) => void>();
  private watchers = new Set<(chunk: string) => void>();
  /** The raw terminal feed (a held session's real terminal reaches the module's listeners, for Open CLI). */
  onData(l: (chunk: string) => void): () => void { this.watchers.add(l); return () => this.watchers.delete(l); }
  /** The CLI painted its screen. */
  paint(chunk: string): void { for (const l of this.watchers) l(chunk); }
  get watched(): number { return this.watchers.size; }
  onSpeech(l: (phrase: string) => void): () => void { this.speech.add(l); return () => this.speech.delete(l); }
  /** The phrase reader released a phrase. */
  say(phrase: string): void { for (const l of this.speech) l(phrase); }
  get listening(): number { return this.speech.size; }
  detail: string | undefined;
  /** As the real module: a held conversation session is this CLI's route whether it is up yet or not. */
  get conversationSession(): boolean { return this.holdsSession; }
  constructor(readonly id: string, readonly holdsSession: boolean, private readonly closeMs = 0, private readonly startError = '') {}
  async start(): Promise<void> {
    if (this.closing) throw Error('started before the old session had closed');
    this.starts++;
    if (this.startError) { this.state = 'error'; this.detail = this.startError; return; }
    this.state = 'running';
  }
  stop(): void { this.stops++; this.state = 'stopped'; }
  async stopAndWait(): Promise<void> {
    this.closing = new Promise((resolve) => setTimeout(resolve, this.closeMs));
    await this.closing;
    this.closing = undefined; this.stop();
  }
  write(): void { throw Error('a turn module is never typed into'); }
  get submitPrompt() { return async (text: string, options?: { history?: string; origin?: string }) => { this.prompts.push(text); this.sent.push(options); }; }
  observeInput() { return { session: this.starts, offset: 0, inputReady: true, output: '', readiness: { state: 'ready' as const } }; }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  fire(text: string): void { for (const l of this.listeners) l({ kind: 'reply', text, closedAt: Date.now(), fallback: false } as DecoderBlock); }
}

const persona = { id: 'tovar' } as unknown as PersonaConfig;
let pool: CliPool | undefined;
afterEach(() => { pool?.stopAll(); pool = undefined; });

function mkPool(holdsSession: boolean, closeMs = 0, startError = '') {
  const modules: TurnModule[] = [];
  const bus = new EventBus();
  pool = new CliPool({ bus, sessionsDir: '/tmp/sessions', personasDir: '/tmp/personas', activePersona: () => persona,
    createModule: (p) => { const m = new TurnModule(p.id, holdsSession, closeMs, startError); modules.push(m); return m; } });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 5_000, idleEvictMs: 5 * 60_000 });
  pool.registerRole({ role: 'data', label: 'Data Scientist', replyWaitMs: 5_000, idleEvictMs: 5 * 60_000 });
  const turn = async (role: string, n: number) => {
    const mod = () => modules.find((m) => m.id === `tovar.${role}`)!;
    const sent = pool!.submit(role, { full: `RULES line ${n}`, brief: `pointer line ${n}` });
    await vi.waitFor(() => expect(mod()?.prompts.length).toBe(n));
    mod().fire(`answer ${n}`);
    expect((await sent).ok).toBe(true);
    return mod().prompts[n - 1]!;
  };
  return { pool, modules, turn, bus };
}

describe('the idle stop', () => {
  it('never ends a role CLI that holds a session, however long it sat idle', async () => {
    const { pool, modules, turn } = mkPool(true);
    await turn('conversation', 1);
    pool.sweepIdle(Date.now() + 60 * 60_000);
    expect(modules[0]!.state).toBe('running');
    expect(modules[0]!.stops).toBe(0);
  });

  it('ends an idle per-turn role CLI', async () => {
    const { pool, modules, turn } = mkPool(false);
    await turn('conversation', 1);
    pool.sweepIdle(Date.now() + 60 * 60_000);
    expect(modules[0]!.state).toBe('stopped');
  });
});

describe('the rules, once per session', () => {
  it('a session gets the long rules on its first turn and the pointer after, the rules again on the cadence', async () => {
    const { turn } = mkPool(true);
    const forms: string[] = [];
    for (let n = 1; n <= RULES_RESEND_EVERY_TURNS + 1; n++) forms.push((await turn('conversation', n)).startsWith('RULES') ? 'full' : 'brief');
    expect(forms).toEqual(['full', ...Array(RULES_RESEND_EVERY_TURNS - 1).fill('brief'), 'full']);
  });

  it('Claude\'s compaction banner is not read off a held Codex session\'s screen: echoed words keep the rules-once state', async () => {
    // The session's real screen now reaches the module's listeners (Open CLI). It repaints the prompt, the fenced
    // stream context and the answers: a viewer's chat line holding Claude's banner words stood there on every
    // reply, and each sighting cleared the rules, so every following turn carried the long rules.
    const { turn, modules } = mkPool(true);
    expect(await turn('conversation', 1)).toMatch(/^RULES/);
    for (let n = 2; n <= 4; n++) {
      modules[0]!.paint('\x1b[2K  mossfern: Compacting conversation… lol\r\n');
      modules[0]!.paint('\x1b[2K✽ Compacting conver'); modules[0]!.paint('sation… (3s · ↓ 296 tokens)');
      expect(await turn('conversation', n), `turn ${n}`).toMatch(/^pointer/);
    }
    expect(modules[0]!.watched).toBe(0); // the pool does not listen to that screen at all
  });

  it('a per-turn role CLI gets the long rules every turn', async () => {
    const { turn } = mkPool(false);
    expect(await turn('conversation', 1)).toMatch(/^RULES/);
    expect(await turn('conversation', 2)).toMatch(/^RULES/);
  });

  it('a new session after Off has read no rules: they go again', async () => {
    const { pool, turn, modules } = mkPool(true);
    await turn('conversation', 1);
    expect(await turn('conversation', 2)).toMatch(/^pointer/);
    await pool.endConversations('tovar');
    expect(modules[0]!.state).toBe('stopped');
    const sent = pool.submit('conversation', { full: 'RULES line 3', brief: 'pointer line 3' });
    await vi.waitFor(() => expect(modules[0]!.prompts.length).toBe(3));
    modules[0]!.fire('answer 3');
    await sent;
    expect(modules[0]!.prompts[2]).toMatch(/^RULES/);
    expect(modules[0]!.starts).toBe(2);
  });
});

describe('the cadence resend, for a session that still holds the turn`s blocks', () => {
  /** One turn with all three forms: the cadence goes `resend` (the long rules, the blocks only when changed). */
  const send = async (modules: TurnModule[], n: number, form: { full: string; brief: string; resend: string }) => {
    const sent = pool!.submit('conversation', form);
    await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(n));
    modules[0]!.fire(`answer ${n}`);
    expect((await sent).ok).toBe(true);
    return modules[0]!.prompts[n - 1]!;
  };
  const forms = (n: number) => ({ full: `RULES+BLOB ${n}`, brief: `pointer ${n}`, resend: `RULES ${n}` });

  it('the same session on the cadence gets the resend form, then the pointer again; the first turn gets the full form', async () => {
    const { modules } = mkPool(true);
    const seen: string[] = [];
    for (let n = 1; n <= RULES_RESEND_EVERY_TURNS + 2; n++) seen.push((await send(modules, n, forms(n))).split(' ')[0]!);
    expect(seen).toEqual(['RULES+BLOB', ...Array(RULES_RESEND_EVERY_TURNS - 1).fill('pointer'), 'RULES', 'pointer']);
  });

  it('a respawned session gets the full form, never the resend form', async () => {
    const { modules } = mkPool(true);
    await send(modules, 1, forms(1));
    await pool!.endConversations('tovar');
    expect(await send(modules, 2, forms(2))).toBe('RULES+BLOB 2');
    expect(modules[0]!.starts).toBe(2);
  });

  it('a per-turn role CLI never gets the resend form', async () => {
    const { modules } = mkPool(false);
    for (let n = 1; n <= RULES_RESEND_EVERY_TURNS + 1; n++) expect(await send(modules, n, forms(n))).toBe(`RULES+BLOB ${n}`);
  });
});

describe('Off ends the conversation', () => {
  it('closes the session and waits for it; the next turn starts a new one only after the close', async () => {
    const { pool, modules, turn } = mkPool(true, 60);
    await turn('conversation', 1);
    const ended = pool.endConversations('tovar');
    const next = pool.submit('conversation', 'hello again'); // On again, at once
    await ended;
    expect(modules[0]!.stops).toBe(1);
    await vi.waitFor(() => expect(modules[0]!.prompts.length).toBe(2)); // start() threw if the close was not awaited
    modules[0]!.fire('hi');
    expect((await next).ok).toBe(true);
    expect(modules[0]!.starts).toBe(2);
  });

  it('a turn in flight is cancelled, not answered late', async () => {
    const { pool, modules } = mkPool(true);
    const sent = pool.submit('conversation', 'hello');
    await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(1));
    await pool.endConversations('tovar');
    const result = await sent;
    expect(result.ok).toBe(false);
    expect(modules[0]!.state).toBe('stopped');
  });

  it('a cancelled turn says so in a field of its result', async () => {
    const { pool, modules } = mkPool(true);
    const sent = pool.submit('conversation', 'hello');
    await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(1));
    await pool.endConversations('tovar');
    expect((await sent).cancelled).toBe(true);
  });

  it('leaves a per-turn role CLI and another persona alone', async () => {
    const { pool, modules, turn } = mkPool(false);
    await turn('data', 1);
    await pool.endConversations('tovar');
    await pool.endConversations('someone-else');
    expect(modules[0]!.state).toBe('running');
    expect(modules[0]!.stops).toBe(0);
  });
});

describe('a CLI that stops with a reason (a safety stop)', () => {
  const REASON = 'Safety stop: Codex tried to use a helper agent (collaboration.spawn_agent), which Nakama does not allow.';

  it('ends the turn in flight at once, with the reason, instead of waiting out the reply timer', async () => {
    const { pool, modules, bus } = mkPool(true);
    const t0 = Date.now();
    const sent = pool.submit('conversation', 'hello');
    await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(1));
    modules[0]!.state = 'error'; modules[0]!.detail = REASON;
    bus.publish({ type: 'persona.state', personaId: 'tovar.conversation', state: 'error', detail: REASON });
    const result = await sent;
    expect(result).toMatchObject({ ok: false, error: REASON });
    expect(Date.now() - t0).toBeLessThan(2_000); // the reply timer is 5 s
  });

  it('another CLI going to error does not end this turn', async () => {
    const { pool, modules, bus } = mkPool(true);
    const sent = pool.submit('conversation', 'hello');
    await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(1));
    bus.publish({ type: 'persona.state', personaId: 'tovar.data', state: 'error', detail: 'other' });
    bus.publish({ type: 'persona.state', personaId: 'tovar', state: 'error', detail: 'other' });
    modules[0]!.fire('hi');
    expect(await sent).toMatchObject({ ok: true, reply: 'hi' });
  });

  it('a turn sent to a CLI that could not start gets the reason it gave, in its own words', async () => {
    const refusal = 'Safety check failed at start: the code runner answered.';
    const { pool } = mkPool(true, 0, refusal);
    expect(await pool.submit('conversation', 'hello')).toMatchObject({ ok: false, error: refusal });
  });
});

describe('phrases during a turn (the seam for streamed speech)', () => {
  it('a turn that asks for phrases gets each one while it is open, and none after it settles', async () => {
    const { pool, modules } = mkPool(true);
    const heard: string[] = [];
    const sent = pool.submit('conversation', 'tell me a story', { onPhrase: (phrase) => heard.push(phrase) });
    await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(1));
    modules[0]!.say('A small fox found a friend.');
    expect(heard).toEqual(['A small fox found a friend.']);
    modules[0]!.fire('A small fox found a friend. The end.');
    expect((await sent).ok).toBe(true);
    modules[0]!.say('A late phrase.');
    expect(heard).toEqual(['A small fox found a friend.']);
    expect(modules[0]!.listening).toBe(0);
  });

  it('a turn that does not ask hears nothing, and does not listen', async () => {
    const { pool, modules } = mkPool(true);
    const sent = pool.submit('conversation', 'hello');
    await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(1));
    expect(modules[0]!.listening).toBe(0);
    modules[0]!.fire('hi');
    await sent;
  });

  it('a turn that is cancelled or timed out stops listening', async () => {
    const { pool, modules } = mkPool(true);
    const heard: string[] = [];
    const sent = pool.submit('conversation', 'hello', { onPhrase: (phrase) => heard.push(phrase) });
    await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(1));
    await pool.endConversations('tovar');
    expect((await sent).ok).toBe(false);
    modules[0]!.say('Too late.');
    expect(heard).toEqual([]);
    expect(modules[0]!.listening).toBe(0);
  });
});

// The web gate: where a turn began rides to the brain's session with it.
describe('the turn origin', () => {
  it('reaches the session with the prompt, and a turn sent with none carries none', async () => {
    const { pool, modules } = mkPool(false);
    const send = async (origin?: string) => {
      const before = modules[0]?.prompts.length ?? 0;
      const sent = pool.submit('conversation', { full: 'RULES line', brief: 'pointer line' }, origin ? { origin } : {});
      await vi.waitFor(() => expect(modules[0]?.prompts.length).toBe(before + 1));
      modules[0]!.fire('answer');
      expect((await sent).ok).toBe(true);
      return modules[0]!.sent.at(-1);
    };
    expect(await send('streamer-voice')).toEqual(expect.objectContaining({ origin: 'streamer-voice' }));
    expect((await send())?.origin).toBeUndefined();
  });
});
