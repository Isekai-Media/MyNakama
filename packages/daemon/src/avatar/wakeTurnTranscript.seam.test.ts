/**
 * THE SEAM of the wake test (items 1 and 5): a woken turn's reply
 * appears in the session transcript, once, as the companion's line. The turn runs through the real ConversationService
 * (item 1's rule: after the Brain asks, no second prompt); each decoded block reaches the real SessionTranscript the
 * way `PersonaModule.deliver` hands it (`transcriptReply(block.text)`); the ask's fate arrives on the bus as the
 * converse route publishes it; the Brain's spoken phrases are on the bus too and are not written twice.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const log = vi.hoisted(() => { const l: Record<string, unknown> = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }; l.child = () => l; return l; });
vi.mock('../core/logger.js', () => ({ logger: log }));

import { NOTEBOOK_SEAT } from '@nakama/contracts/skillBook';
import { ConversationService } from './conversation.js';
import type { CliPool, TurnResult } from './cliPool.js';
import { CompanionBody } from './body.js';
import { BrainBus, TurnGate, type SeatHandler } from '../brain/bus.js';
import { ReplyDecoder } from '../personas/decoder.js';
import { EventBus } from '../core/eventBus.js';
import { SessionTranscript } from '../personas/sessionTranscript.js';

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };
const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });

const WAKE_ASK = 'Hey agent, add a note to my games to play for Grand Theft Auto';
const QUESTION = 'Shall I add Grand Theft Auto to your games to play?';
const GTA = `🎤 Reply:\n${QUESTION}\nASKED\nSKILL add_to_note [games/to-play] Grand Theft Auto\n🎤 End`;
const PLAIN_ASK = 'Uh yo bot what about the color of the sky';
const PLAIN = '🎤 Reply:\nBlue on a clear day, grey over the raid.\n🎤 End';

async function session(answers: string[], ask: string, fate: 'answered') {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-wake-seam-'));
  dirs.push(dir);
  const events = new EventBus();
  const transcript = new SessionTranscript({ sessionsDir: join(dir, 'sessions'), bus: events, scope: () => 'everything', activePersona: () => 'host' }); // the real 60 s hold: lines land in the order they happened
  let i = 0;
  const pool = {
    submit: (_role: string, _prompt: unknown, opts?: { onPhrase?: (p: string) => void }) => new Promise<TurnResult>((resolve) => {
      const answer = answers[i++];
      if (!answer) { resolve({ ok: false, error: 'no more turns', ms: 0 }); return; }
      const d = new ReplyDecoder({ ...MARKERS, onBlock: (b) => {
        // What PersonaModule.deliver does with a reply block (stream's hook), then the pool settles the turn.
        if (b.kind === 'reply' && b.text.trim()) transcript.reply('host', 'conversation', b.text);
        resolve({ ok: true, reply: b.text.trim(), ...(b.lines ? { lines: b.lines } : {}), ms: 5 });
      } });
      d.feed(`\n${answer}\n`); d.dispose();
      void opts;
    }),
    warm: () => undefined,
    responseMarkers: () => ({ open: MARKERS.openMarker, close: MARKERS.closeMarker, skip: MARKERS.skipMarker }),
  } as unknown as CliPool;
  const brainBus = new BrainBus();
  const addToNote = vi.fn<SeatHandler>(async () => ['asked: the streamer\'s next spoken yes keeps "Grand Theft Auto" in games/to-play']);
  const j = brainBus.join({ id: NOTEBOOK_SEAT, source: 'data', asksFirst: true, calls: { add_to_note: addToNote } });
  if (!j.ok) throw new Error(j.why);
  const body = new CompanionBody({ send: () => undefined, book: () => brainBus.book(), seats: () => brainBus.calls() });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: [{ name: 'sit', does: 'sits' }], places: [], words: [], scene: [] } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const spoken: string[] = [];
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body, bus: brainBus, gate: new TurnGate() });
  const heardAt = Date.now() - 2_000;
  const r = await svc.converse(ask);
  // The converse route publishes the ask's fate after the turn, and the say path publishes each spoken phrase.
  events.publish({ type: 'mic.sentence', id: 'a1', personaId: 'host', text: ask, heardAt, at: Date.now(), fate, replyIds: ['r1'], wakeId: 'w1', contextIds: [] });
  for (const [k, text] of spoken.entries()) events.publish({ type: 'spoken.utterance', personaId: 'host', replyId: 'r1', phraseIndex: k, text, startedAt: Date.now(), source: 'conversation' });
  const path = transcript.pathFor('host')!;
  transcript.dispose();
  await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toContain('session transcript closed'));
  return { r, spoken, file: await readFile(path, 'utf8'), addToNote };
}

it('a woken ask and its reply are in the session file, the reply once, in order', async () => {
  const { file, r } = await session([PLAIN], PLAIN_ASK, 'answered');
  expect(r).toMatchObject({ ok: true, reply: 'Blue on a clear day, grey over the raid.' });
  const lines = file.trimEnd().split('\n');
  const ask = lines.findIndex((l) => l.includes(PLAIN_ASK));
  const reply = lines.findIndex((l) => l.includes('Blue on a clear day'));
  expect(lines[ask]).toMatch(/to the companion \(streamer\): Uh yo bot what about the color of the sky {2}\[answered\]$/);
  expect(lines[reply]).toMatch(/ {2}companion: Blue on a clear day, grey over the raid\.$/);
  expect(ask).toBeGreaterThan(0);
  expect(reply).toBeGreaterThan(ask);
  expect(file.split('Blue on a clear day').length - 1).toBe(1);
});

it('the 15:35 shape: the Brain asks; its question is in the file once, as the one companion line, after the ask', async () => {
  const { file, r, spoken, addToNote } = await session([GTA, '🎤 Skip'], WAKE_ASK, 'answered');
  expect(r).toMatchObject({ ok: true, asked: true, reply: QUESTION });
  expect(spoken).toEqual([QUESTION]);
  expect(addToNote).toHaveBeenCalledTimes(1);
  const lines = file.trimEnd().split('\n');
  const companion = lines.filter((l) => / {2}companion: /.test(l));
  expect(companion).toHaveLength(1); // no second prompt, so no Skip answer, and the spoken phrase is not written twice
  expect(companion[0]).toContain(QUESTION);
  expect(lines.findIndex((l) => l.includes(WAKE_ASK))).toBeLessThan(lines.indexOf(companion[0]!));
});

// The writer was handed the decoded block's folded `text`, so the companion's line read
// "Shall I add …? ASKED SKILL add_to_note [games/to-play] Grand Theft Auto". `sessionTranscript.reply` now passes the
// companion's line through the one exit for spoken text: the file holds what was said, the question whole.
it('no command word reaches the file: the companion line is the question as it was said', async () => {
  const { file } = await session([GTA, '🎤 Skip'], WAKE_ASK, 'answered');
  expect(file).not.toMatch(/\bSKILL\b|\bASKED\b|add_to_note|\[games\/to-play\]/);
  expect(file).toMatch(new RegExp(` {2}companion: ${QUESTION.replace(/[?]/g, '\\?')}$`, 'm'));
});
