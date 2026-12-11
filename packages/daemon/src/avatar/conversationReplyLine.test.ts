/**
 * THE REPLY LINE: a conversation reply also goes out WHOLE, once, for the reply panel, with its own line
 * breaks (a Markdown table stays a table), while what the companion SPEAKS is exactly what it was: the same phrases,
 * the same 300-character cap, the same cleaning. The real ConversationService and the real CliPool; the CLI is a recorder.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationService } from './conversation.js';
import { CliPool, type PoolModule } from './cliPool.js';
import { displayExit, type ReplyLine } from './conversationReplyLine.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';

class StreamingCli implements PoolModule {
  state = 'stopped'; bytesSeen = 0; detail: string | undefined;
  writes: string[] = [];
  private blocks = new Set<(b: DecoderBlock) => void>();
  private speech = new Set<(phrase: string) => void>();
  constructor(readonly id: string) {}
  async start(): Promise<void> { this.state = 'running'; }
  stop(): void { this.state = 'stopped'; }
  write(d: string): void { this.writes.push(d); }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.blocks.add(l); return () => this.blocks.delete(l); }
  onSpeech(l: (phrase: string) => void): () => void { this.speech.add(l); return () => this.speech.delete(l); }
  say(phrase: string): void { for (const l of this.speech) l(phrase); }
  /** The record's final answer landed: folded onto one line, and with its own line breaks (the decoder's two forms). */
  answer(lines: string): void {
    const text = lines.replace(/\s+/g, ' ').trim();
    for (const l of this.blocks) l({ kind: 'reply', text, lines, closedAt: Date.now(), fallback: false } as DecoderBlock);
  }
}

let pool: CliPool | undefined;
afterEach(() => { pool?.stopAll(); pool = undefined; });

function mkLoop(withShow = true) {
  const clis: StreamingCli[] = [];
  const order: string[] = [];
  pool = new CliPool({ bus: new EventBus(), sessionsDir: '/tmp/s', personasDir: '/tmp/p', activePersona: () => ({ id: 'tovar' }) as unknown as PersonaConfig,
    createModule: (p) => { const m = new StreamingCli(p.id); clis.push(m); return m; } });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 5000 });
  const spoken: string[] = [], shown: ReplyLine[] = [];
  const svc = new ConversationService({ pool, fillerAcks: () => false,
    speak: (text) => { spoken.push(text); order.push('speak'); },
    ...(withShow ? { show: (line: ReplyLine) => { shown.push(line); order.push('show'); } } : {}),
    thinking: () => {}, onTurn: () => {} });
  const sent = () => vi.waitFor(() => expect(clis[0]?.writes).toContain('\r'));
  return { svc, clis, spoken, shown, order, sent };
}

const TABLE = [
  'Here is the grid you asked for.',
  '| a | b | c |',
  '| --- | --- | --- |',
  '| 1 | 2 | 3 |',
  '| 4 | 5 | 6 |',
  '| 7 | 8 | 9 |',
  'Each row adds three.',
].join('\n');

/** The same turn, run with or without the panel: what is spoken must not change by a byte. */
async function streamedTurn(withShow: boolean) {
  const f = mkLoop(withShow);
  const turn = f.svc.converse('make me a 3 by 3 table');
  await f.sent();
  f.clis[0]!.say('Here is the grid you asked for.');
  f.clis[0]!.say('Each row adds three.');
  f.clis[0]!.answer(TABLE);
  await turn;
  return f;
}

describe('a reply is shown whole once, and spoken as before', () => {
  it('a streamed reply with a 3 by 3 table: ONE whole line with the table, the phrases spoken byte for byte as before', async () => {
    const before = await streamedTurn(false);
    pool?.stopAll();
    const after = await streamedTurn(true);
    expect(after.spoken).toEqual(before.spoken);
    expect(after.spoken).toEqual(['Here is the grid you asked for.', 'Each row adds three.']);
    expect(after.shown).toHaveLength(1);
    expect(after.shown[0]!.text).toBe(TABLE);
    expect(after.shown[0]!.spoken).toEqual(after.spoken);
    expect(after.order).toEqual(['speak', 'speak', 'show']); // a streamed reply is whole only when the turn ends
  });

  it('a reply spoken whole (no phrases, as Grok\'s turn) is shown before it is spoken, and spoken exactly as before', async () => {
    const run = async (withShow: boolean) => {
      const f = mkLoop(withShow);
      const turn = f.svc.converse('make me a 3 by 3 table');
      await f.sent();
      f.clis[0]!.answer(TABLE);
      await turn;
      pool?.stopAll();
      return f;
    };
    const before = await run(false);
    const after = await run(true);
    expect(after.spoken).toEqual(before.spoken);
    expect(after.spoken).toHaveLength(1);
    expect(after.spoken[0]!.length).toBeLessThanOrEqual(300);
    expect(after.order).toEqual(['show', 'speak']);
    expect(after.shown[0]).toEqual({ text: TABLE, spoken: after.spoken });
  });

  it('a long reply is shown whole even where its speech stops at the cap', async () => {
    const long = Array.from({ length: 12 }, (_, i) => `Point ${i + 1} is a sentence long enough to matter here.`).join('\n');
    const f = mkLoop();
    const turn = f.svc.converse('tell me everything');
    await f.sent();
    f.clis[0]!.answer(long);
    await turn;
    expect(f.spoken[0]!.length).toBeLessThanOrEqual(300);
    expect(f.shown[0]!.text).toBe(long);
  });
});

describe('the display line keeps the reply and drops the control lines', () => {
  it('keeps the line breaks and the Markdown', () => {
    expect(displayExit(TABLE)).toBe(TABLE);
    expect(displayExit('**Bold** and `code`\r\n- one\r\n- two')).toBe('**Bold** and `code`\n- one\n- two');
  });

  it('drops a memory ask, a skill call and the ASKED mark, and squeezes the blank lines they leave', () => {
    expect(displayExit('Let me look.\nASK-MEMORY viewer kit\nOne moment.')).toBe('Let me look.\nOne moment.');
    expect(displayExit('Watch this.\nSKILL dance\nDone.')).toBe('Watch this.\n\nDone.');
    expect(displayExit('I will spin. SKILL spin now')).toBe('I will spin.');
    expect(displayExit('That is my question. ASKED')).toBe('That is my question.');
    expect(displayExit('Done.\nASKED')).toBe('Done.');
  });

  it('a reply that is only control lines shows nothing', () => {
    expect(displayExit('ASKED')).toBe('');
    expect(displayExit('ASK-MEMORY recent')).toBe('');
  });
});
