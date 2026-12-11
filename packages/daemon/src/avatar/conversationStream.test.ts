/**
 * The conversation service speaks while the CLI is still writing. A CLI that hands phrases over during a
 * turn (the Codex conversation session's phrase reader) has each one spoken as it arrives; the whole answer is then
 * not spoken a second time. A CLI that hands over none is spoken whole when its answer lands, exactly as before.
 * The real ConversationService and the real CliPool; the CLI is a recorder.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationService } from './conversation.js';
import { CliPool, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';

class StreamingCli implements PoolModule {
  state = 'stopped'; bytesSeen = 0; detail: string | undefined;
  writes: string[] = [];
  private blocks = new Set<(b: DecoderBlock) => void>();
  private speech = new Set<(phrase: string) => void>();
  constructor(readonly id: string, private readonly bus: EventBus) {}
  async start(): Promise<void> { this.state = 'running'; }
  stop(): void { this.state = 'stopped'; }
  write(d: string): void { this.writes.push(d); }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.blocks.add(l); return () => this.blocks.delete(l); }
  onSpeech(l: (phrase: string) => void): () => void { this.speech.add(l); return () => this.speech.delete(l); }
  /** The phrase reader released a phrase. */
  say(phrase: string): void { for (const l of this.speech) l(phrase); }
  /** The record's final answer landed. */
  answer(text: string): void { for (const l of this.blocks) l({ kind: 'reply', text, closedAt: Date.now(), fallback: false } as DecoderBlock); }
  /** The CLI stopped with a reason (a safety stop). */
  fail(reason: string): void { this.state = 'error'; this.detail = reason; this.bus.publish({ type: 'persona.state', personaId: this.id, state: 'error', detail: reason }); }
  get listening(): number { return this.speech.size; }
}

let pool: CliPool | undefined;
afterEach(() => { vi.useRealTimers(); pool?.stopAll(); pool = undefined; });

function mkLoop(opts: { filler?: boolean } = {}) {
  const clis: StreamingCli[] = [];
  const bus = new EventBus();
  pool = new CliPool({ bus, sessionsDir: '/tmp/s', personasDir: '/tmp/p', activePersona: () => ({ id: 'tovar' }) as unknown as PersonaConfig,
    createModule: (p) => { const m = new StreamingCli(p.id, bus); clis.push(m); return m; } });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 5000 });
  const spoken: string[] = [], thinking: boolean[] = [], turns: Array<{ user: string; reply: string }> = [];
  const svc = new ConversationService({ pool, fillerAcks: () => opts.filler ?? false, speak: (text) => spoken.push(text),
    thinking: (on) => thinking.push(on), onTurn: (turn) => turns.push(turn) });
  const sent = () => vi.waitFor(() => expect(clis[0]?.writes).toContain('\r'));
  return { svc, clis, spoken, thinking, turns, sent };
}

describe('phrases are spoken as they arrive', () => {
  it('each phrase goes to the say path at once, before the answer is whole', async () => {
    const f = mkLoop();
    const turn = f.svc.converse('tell me a story');
    await f.sent();
    f.clis[0]!.say('A small fox found a friend.');
    expect(f.spoken).toEqual(['A small fox found a friend.']); // the turn is still open
    f.clis[0]!.say('Together they walked home.');
    f.clis[0]!.answer('A small fox found a friend. Together they walked home.');
    const result = await turn;
    expect(f.spoken).toEqual(['A small fox found a friend.', 'Together they walked home.']); // and not the whole a second time
    expect(result).toEqual({ ok: true, reply: 'A small fox found a friend. Together they walked home.' });
    expect(f.turns).toEqual([{ user: 'tell me a story', reply: 'A small fox found a friend. Together they walked home.' }]);
  });

  it('a CLI that hands over no phrase is spoken whole when its answer lands, as before', async () => {
    const f = mkLoop();
    const turn = f.svc.converse('hello');
    await f.sent();
    f.clis[0]!.answer('Hello there. How are you?');
    await turn;
    expect(f.spoken).toEqual(['Hello there. How are you?']);
  });

  it('a phrase is cleaned for speech like any spoken line, and an empty one is dropped', async () => {
    const f = mkLoop();
    const turn = f.svc.converse('hello');
    await f.sent();
    f.clis[0]!.say('**Bold** words 🙂 here.');
    f.clis[0]!.say('   ');
    f.clis[0]!.answer('**Bold** words 🙂 here.');
    await turn;
    expect(f.spoken).toHaveLength(1);
    expect(f.spoken[0]).not.toMatch(/[*🙂]/);
    expect(f.spoken[0]).toContain('Bold');
  });

  it('what is spoken across the phrases never passes the reply\'s length cap', async () => {
    const f = mkLoop();
    const turn = f.svc.converse('go on');
    await f.sent();
    for (let i = 0; i < 6; i++) f.clis[0]!.say(`${'word '.repeat(19).trim()} ${i}.`); // about 97 characters each
    f.clis[0]!.answer('x');
    await turn;
    expect(f.spoken.join(' ').length).toBeLessThanOrEqual(300 + f.spoken.length);
    expect(f.spoken.length).toBeLessThan(6);
  });

  it('the first phrase cancels the "let me think" filler: it is never spoken after the answer has begun', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const f = mkLoop({ filler: true });
    const turn = f.svc.converse('hello');
    await vi.waitFor(() => expect(f.clis[0]?.writes).toContain('\r'));
    await vi.advanceTimersByTimeAsync(300);
    f.clis[0]!.say('Here I am.');
    await vi.advanceTimersByTimeAsync(5_000);
    f.clis[0]!.answer('Here I am.');
    await turn;
    expect(f.spoken).toEqual(['Here I am.']);
  });

  it('a turn that is stopped in the middle of its answer speaks nothing more, and says why', async () => {
    const f = mkLoop();
    const turn = f.svc.converse('tell me a story');
    await f.sent();
    f.clis[0]!.say('A small fox found a friend.');
    f.clis[0]!.fail('Safety stop: Codex tried to use a helper agent.');
    const result = await turn;
    f.clis[0]!.say('Together they walked home.'); // a phrase after the stop reaches nobody
    expect(f.spoken).toEqual(['A small fox found a friend.']);
    expect(result).toEqual({ ok: false, error: 'Safety stop: Codex tried to use a helper agent.' });
    expect(f.clis[0]!.listening).toBe(0);
    expect(f.turns).toEqual([]);
  });

  it('a phrase of one turn is never spoken into the next', async () => {
    const f = mkLoop();
    const one = f.svc.converse('one');
    await f.sent();
    f.clis[0]!.say('First answer.');
    f.clis[0]!.answer('First answer.');
    await one;
    f.clis[0]!.say('A late phrase of the first turn.'); // between turns: nobody listens
    expect(f.clis[0]!.listening).toBe(0);
    expect(f.spoken).toEqual(['First answer.']);
  });

  it('the warm-up greeting is not streamed: it is spoken once, whole, after its owner is asked', async () => {
    const f = mkLoop();
    const warm = f.svc.warmUp({ greet: true, current: () => false });
    await f.sent();
    f.clis[0]!.say('Hello!');
    f.clis[0]!.answer('Hello!');
    expect(await warm).toEqual({ ok: true, spoken: false });
    expect(f.spoken).toEqual([]);
  });
});
