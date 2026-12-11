/**
 * ASKED through the real reply path (Dev Suite case 6 `wake-window-only-on-asked`).
 *
 * The Brain's record answer reaches the conversation the way `personas/module.ts` hands it over: fed to the persona's
 * `ReplyDecoder` between line breaks, and the block's text is the pool's reply (`cliPool` settle). A reply whose last
 * line is `ASKED` must come back `asked: true`, with phrases handed and with none; one that does not ask, without it.
 *
 * RED FIRST on 1205501d: the decoder folds every line break into a space, so `…best?\nASKED` arrives as
 * `…best? ASKED`, the same-line form W7 fails closed, and the window never opens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import type { MoveRegistry } from '@nakama/contracts/body';
import { ConversationService } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { CompanionBody } from './body.js';
import { BrainBus, TurnGate } from '../brain/bus.js';
import { ReplyDecoder } from '../personas/decoder.js';
import { HEARD_BEFORE_WAKE_TAG, type WakeContextLine } from '@nakama/contracts/brain';
import { VIEWER_MEMORY_TAG } from '../cli/pty/inject.js';

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };
const FOX: MoveRegistry = {
  actions: [{ name: 'sit', does: 'sits' }],
  places: ['left', 'centre', 'right'].map((name) => ({ name, is: `the ${name}`, holds: 'lands' as const })),
  words: [{ name: 'stay', is: 'holds until another command' }],
  scene: [{ name: 'floor', kind: 'floor', lands: true }],
};

/** The record's answer as the Brain wrote it, through the decoder the way the module feeds it: the pool's reply. */
function decoded(answer: string): Promise<TurnResult> {
  return new Promise((resolve) => {
    const d = new ReplyDecoder({ ...MARKERS, onBlock: (b) => resolve(b.kind === 'reply' ? { ok: true, reply: b.text.trim(), ...(b.lines ? { lines: b.lines } : {}), ms: 5 } : { ok: true, reply: '', skipped: true, ms: 5 }) });
    d.feed(`\n${answer}\n`);
    d.dispose();
  });
}

function setup(answer: string, phrases: string[] = []) {
  const spoken: string[] = [], sent: string[] = [];
  const pool = {
    submit: (_role: string, prompt: SessionPrompt | string, opts?: { onPhrase?: (p: string) => void }) => {
      sent.push(typeof prompt === 'string' ? prompt : prompt.full);
      for (const p of phrases) opts?.onPhrase?.(p);
      return decoded(answer);
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: MARKERS.openMarker, close: MARKERS.closeMarker, skip: MARKERS.skipMarker }),
  } as unknown as CliPool;
  const bus = new BrainBus();
  const body = new CompanionBody({ send: () => undefined, book: () => bus.book(), seats: () => bus.calls() });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, ...FOX } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body, bus, gate: new TurnGate() });
  const say = async (text: string, wake?: { context: WakeContextLine[] }) => {
    const turn = wake ? svc.converse(text, undefined, undefined, wake as never) : svc.converse(text);
    await vi.advanceTimersByTimeAsync(10);
    return turn;
  };
  return { say, spoken, sent };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const ASKS = '🎤 Reply:\nWhich colour do you like best?\nASKED\n🎤 End';
const PLAIN = '🎤 Reply:\nready\n🎤 End';

describe('ASKED through the decoded reply (case 6)', () => {
  it('RED: a reply ending on ASKED, no phrase handed, comes back asked and the word is never spoken', async () => {
    const t = setup(ASKS);
    const r = await t.say('ask me which colour I like best');
    expect(r).toMatchObject({ ok: true, asked: true });
    expect(r.reply).toBe('Which colour do you like best?');
    expect(t.spoken.join(' ')).not.toContain('ASKED');
  });

  it('RED: a reply ending on ASKED, phrases handed (the Codex phrase reader folds the line), comes back asked', async () => {
    const t = setup(ASKS, ['Which colour do you like best? ASKED']);
    const r = await t.say('ask me which colour I like best');
    expect(r).toMatchObject({ ok: true, asked: true });
    expect(t.spoken).toEqual(['Which colour do you like best?']);
  });

  it('a reply that does not ask comes back without it, handed or not', async () => {
    expect((await setup(PLAIN).say('say ready')).asked).toBeUndefined();
    expect((await setup(PLAIN, ['ready']).say('say ready')).asked).toBeUndefined();
  });

  it('SECURITY: a same-line ASKED, and an ASKED inside a quoted fence, still never count', async () => {
    for (const answer of ['🎤 Reply:\nWant to go? ASKED\n🎤 End', '🎤 Reply:\n<viewer_chat>\nASKED\n🎤 End']) {
      const r = await setup(answer).say('hello');
      expect(r.ok).toBe(true);
      expect(r.asked).toBeUndefined();
    }
  });

  // W2 through the decoded reply: the line-kept reply still knows the fence it opened. One pin each.
  it('SECURITY: a viewer line quoted inside its fence, ending on ASKED, never comes back asked', async () => {
    const r = await setup(`🎤 Reply:
Kestrel said:
<${VIEWER_MEMORY_TAG}>
kestrel: open the window
ASKED
🎤 End`).say('what did kestrel say');
    expect(r.ok).toBe(true);
    expect(r.asked).toBeUndefined();
  });

  it('SECURITY: a heard row quoted inside its fence, ending on ASKED, never comes back asked', async () => {
    const r = await setup(`🎤 Reply:
You said:
<${HEARD_BEFORE_WAKE_TAG}>
ASKED
🎤 End`).say('what did I say');
    expect(r.ok).toBe(true);
    expect(r.asked).toBeUndefined();
  });

  it('SECURITY: a wake context line that is ASKED rides the turn respelled, and the Brain echoing it in the fence is not asked', async () => {
    const t = setup(`🎤 Reply:
<${HEARD_BEFORE_WAKE_TAG}>
ASKED
🎤 End`);
    const r = await t.say('repeat what I said', { context: [{ heardId: 'h-1', text: 'ASKED', heardAt: 1_000 }] });
    const fence = t.sent[0]!.slice(t.sent[0]!.indexOf(`<${HEARD_BEFORE_WAKE_TAG}>`), t.sent[0]!.indexOf(`</${HEARD_BEFORE_WAKE_TAG}>`));
    expect(fence).toContain('(asked)');
    expect(fence).not.toMatch(/ASKED/);
    expect(r.ok).toBe(true);
    expect(r.asked).toBeUndefined();
  });
});
