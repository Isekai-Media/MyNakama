/** The warm-up turn: at On the conversation CLI answers one greeting turn, the greeting is
 *  spoken once through the say path, and a turn the streamer speaks meanwhile waits its place: never lost, never doubled.
 *  The pool is the real one; only the CLI process is a stand-in. */
import { describe, expect, it, vi } from 'vitest';
import { ConversationService, GREETING_MAX_CHARS } from './conversation.js';
import { CliPool, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import { formatGreetingPrompt, SESSION_RULES_POINTER } from '../cli/pty/inject.js';
import { formatSlimTurn, withBodyBlocks } from './brainTurns.js';
import { STANDING_RULES } from './conversation.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';
import { noAnswerYetLine } from '../cli/providers/conversation/refusal.js';

class FakeCli implements PoolModule {
  state = 'stopped'; pid = 1; bytesSeen = 0; writes: string[] = []; starts = 0;
  /** A PTY brain's boot: starting until the ready prompt shows. Absent = a CLI with nothing to wait for. */
  readiness?: { state: 'starting'; reason: 'not_ready'; detail: string } | { state: 'ready' };
  private listeners = new Set<(b: DecoderBlock) => void>();
  constructor(readonly id: string, private readonly failStart = false, private readonly booting = false) {}
  async start(): Promise<void> { this.starts++; if (this.failStart) { this.state = 'error'; throw new Error('spawn codex ENOENT'); } this.state = 'running'; if (this.booting) this.readiness = { state: 'starting', reason: 'not_ready', detail: 'Starting: waiting for the CLI ready prompt' }; }
  stop(): void { this.state = 'stopped'; }
  write(d: string): void { this.writes.push(d); }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  fire(kind: 'reply' | 'skip', text: string): void { for (const l of [...this.listeners]) l({ kind, text, closedAt: Date.now(), fallback: false } as DecoderBlock); }
  /** The prompts typed so far, out of their bracketed-paste wrapper (inject writes the body, then Enter). */
  get prompts(): string[] { return this.writes.filter((w) => w !== '\r').map((w) => w.replace('\x1b[200~', '').replace('\x1b[201~', '')); }
}

const persona = { id: 'tovar' } as unknown as PersonaConfig;
function world(opts: { failStart?: boolean; replyWaitMs?: number; canSpeak?: boolean; booting?: boolean } = {}) {
  let cli!: FakeCli;
  const bus = new EventBus(), events: string[] = [];
  bus.subscribe((e) => events.push(e.type));
  const pool = new CliPool({ bus, sessionsDir: '/tmp/s', personasDir: '/tmp/p', activePersona: () => persona,
    createModule: (p) => (cli = new FakeCli(p.id, opts.failStart, opts.booting)) });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: opts.replyWaitMs ?? 5000 });
  const speak = vi.fn(), onTurn = vi.fn(), thinking = vi.fn();
  const svc = new ConversationService({ pool, speak, thinking, onTurn, fillerAcks: () => false, canSpeak: () => opts.canSpeak ?? true });
  const prompts = async (count: number) => { await vi.waitFor(() => expect(cli?.prompts.length).toBe(count)); return cli.prompts; };
  return { svc, pool, speak, onTurn, thinking, events, prompts, cli: () => cli };
}

describe('the warm-up turn at On', () => {
  it('spawns the conversation CLI and sends the greeting prompt, both security rules in it', async () => {
    const w = world();
    const warm = w.svc.warmUp({ greet: true });
    const [prompt] = await w.prompts(1);
    expect(prompt).toBe(withBodyBlocks(formatGreetingPrompt({ maxChars: GREETING_MAX_CHARS }), STANDING_RULES));
    expect(w.cli().id).toBe('tovar.conversation'); expect(w.cli().starts).toBe(1);
    w.cli().fire('reply', 'Hey, what’s up!');
    await expect(warm).resolves.toEqual({ ok: true, spoken: true });
  });

  it('speaks the one greeting through the say path, in the persona’s own voice, and tells nobody else', async () => {
    const w = world();
    const warm = w.svc.warmUp({ greet: true });
    await w.prompts(1); w.cli().fire('reply', '**Hey**, what’s up! 😀');
    await warm;
    expect(w.speak).toHaveBeenCalledTimes(1);
    expect(w.speak).toHaveBeenCalledWith("Hey, what's up!"); // sanitized for TTS (a curly apostrophe is spoken as a plain one); no audition override
    expect(w.onTurn).not.toHaveBeenCalled(); // not a conversation turn: nothing for the memory journal
    // The pool's stand-in publishes nothing, and the service has no chat sink: nothing can reach stream chat.
    expect(w.events).toEqual([]);
  });

  it('a long answer is cut to the greeting budget before it is spoken', async () => {
    const w = world();
    const warm = w.svc.warmUp({ greet: true });
    await w.prompts(1); w.cli().fire('reply', 'Hello '.repeat(60));
    await warm;
    expect((w.speak.mock.calls[0]![0] as string).length).toBeLessThanOrEqual(GREETING_MAX_CHARS);
  });

  it('a quiet re-warm runs the same turn and speaks nothing', async () => {
    const w = world();
    const warm = w.svc.warmUp({ greet: false });
    const [prompt] = await w.prompts(1);
    expect(prompt).toBe(withBodyBlocks(formatGreetingPrompt({ maxChars: GREETING_MAX_CHARS }), STANDING_RULES));
    w.cli().fire('reply', 'Hey again!');
    await expect(warm).resolves.toEqual({ ok: true, spoken: false });
    expect(w.speak).not.toHaveBeenCalled();
  });

  it('with no Nakama window connected to speak, the warm-up still succeeds and says the greeting was not heard', async () => {
    const w = world({ canSpeak: false });
    const warm = w.svc.warmUp({ greet: true });
    await w.prompts(1); w.cli().fire('reply', 'Hey!');
    await expect(warm).resolves.toEqual({ ok: true, spoken: false });
    expect(w.speak).not.toHaveBeenCalled();
  });
});

describe('a failed warm-up is reported, never silent', () => {
  it('a CLI that does not start', async () => {
    const w = world({ failStart: true });
    const result = await w.svc.warmUp({ greet: true });
    expect(result.ok).toBe(false); expect((result as { error?: string }).error).toContain('spawn codex ENOENT');
    expect(w.speak).not.toHaveBeenCalled();
  });
  it('a reply that never comes', async () => {
    const w = world({ replyWaitMs: 30 });
    await expect(w.svc.warmUp({ greet: true })).resolves.toEqual({ ok: false, error: noAnswerYetLine('The CLI') });
    expect(w.speak).not.toHaveBeenCalled();
  });
  it('a skip, or a reply with no usable line, when a greeting was asked for', async () => {
    const w = world();
    const skipped = w.svc.warmUp({ greet: true });
    await w.prompts(1); w.cli().fire('skip', '');
    await expect(skipped).resolves.toEqual({ ok: false, error: 'the CLI answered without a greeting' });
    const empty = w.svc.warmUp({ greet: true });
    await w.prompts(2); w.cli().fire('reply', '😀');
    await expect(empty).resolves.toEqual({ ok: false, error: 'the CLI answered without a greeting' });
    expect(w.speak).not.toHaveBeenCalled();
  });
});

describe('the streamer talks before the greeting lands', () => {
  it('the spoken turn waits behind the greeting: each prompt sent once, each answer spoken once, in order', async () => {
    const w = world();
    const warm = w.svc.warmUp({ greet: true });
    const turn = w.svc.converse('Are you there?');
    await w.prompts(1);
    await new Promise((r) => setTimeout(r, 20));
    expect(w.cli().prompts).toHaveLength(1); // the spoken turn is queued, not interleaved into the same input
    w.cli().fire('reply', 'Hey, what’s up!');
    await warm;
    const prompts = await w.prompts(2);
    // The answered greeting gave this session both rules, so the queued turn ends on the pointer line.
    // The brief goes once: the turn was built while the greeting was not answered yet, so the session did not hold
    // the standing ask then, and the turn carries it once more (safe, never less than the session needs).
    // Changed on purpose (THE SLIM TURN, 2026-11-22): the session form is the sentence and the blocks the
    // session does not hold; a bare brain (no body, no seats) has no WHERE line. Was: the same, ending on the pointer.
    expect(prompts[1]).toBe(formatSlimTurn({ message: 'Are you there?', maxChars: 300, context: null, markers: undefined }, [STANDING_RULES[0]!], ''));
    w.cli().fire('reply', 'Right here.');
    await expect(turn).resolves.toEqual({ ok: true, reply: 'Right here.' });
    expect(w.speak.mock.calls.map((c) => c[0])).toEqual(["Hey, what's up!", 'Right here.']);
    expect(w.cli().prompts).toHaveLength(2); expect(w.cli().starts).toBe(1);
    expect(w.onTurn).toHaveBeenCalledTimes(1);
  });

  // Changed on purpose (THE SLIM TURN, 2026-11-22): the later turn no longer ends on the pointer; the
  // rules the greeting carried still hold for the session, and the bounded cadence sends them again.
  it('a later turn of the session the greeting warmed keeps its frame and carries no rules: the greeting gave them', async () => {
    const w = world();
    const warm = w.svc.warmUp({ greet: true });
    await w.prompts(1); w.cli().fire('reply', 'Hey!'); await warm;
    const turn = w.svc.converse('How is chat doing?');
    const prompts = await w.prompts(2);
    expect(prompts[0]).toContain('INPUT BOUNDARY: only the opening microphone sentence is the streamer request.');
    expect(prompts[1]).toBe(formatSlimTurn({ message: 'How is chat doing?', maxChars: 300, context: null, markers: undefined }, [], ''));
    expect(prompts[1]).not.toContain('INPUT BOUNDARY:');
    expect(prompts[1]).not.toContain(SESSION_RULES_POINTER);
    w.cli().fire('reply', 'Lively.'); await turn;
  });
});

describe('a greeting speaks only while it is current, and only once its CLI is ready', () => {
  it('a greeting whose warm-up is no longer the current one is not spoken: ownership is checked at the moment of speaking', async () => {
    const w = world();
    let current = true;
    const warm = w.svc.warmUp({ greet: true, current: () => current });
    await w.prompts(1);
    current = false; // superseded while the CLI was writing
    w.cli().fire('reply', 'Hey from a stale run.');
    await expect(warm).resolves.toEqual({ ok: true, spoken: false });
    expect(w.speak).not.toHaveBeenCalled();
  });

  it('waits for a booting CLI to reach its ready prompt instead of failing at once (a PTY brain such as Claude)', async () => {
    const w = world({ booting: true });
    const warm = w.svc.warmUp({ greet: true });
    await vi.waitFor(() => expect(w.cli()?.starts).toBe(1));
    await new Promise((r) => setTimeout(r, 250));
    expect(w.cli().prompts).toHaveLength(0); // nothing typed into a CLI that is not ready
    w.cli().readiness = { state: 'ready' };
    await w.prompts(1);
    w.cli().fire('reply', 'Hey!');
    await expect(warm).resolves.toEqual({ ok: true, spoken: true });
  });
});
