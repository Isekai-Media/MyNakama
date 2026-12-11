/**
 * The greeting at On sets no energy. The warm-up turn comes
 * from Nakama itself: nobody has spoken, so nobody asked for a mood, and the energy the streamer left stands. The
 * seam is the turn handling (`ConversationService.warmUp`): an energy named by the greeting is dropped in code,
 * whatever the brain wrote. The greeting prompt says so too, so the brain seldom writes one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { ConversationService } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { BODY_STATE_TAG, CompanionBody } from './body.js';
import { GREETING_KEEPS_ENERGY } from './brainTurns.js';
import { formatGreetingPrompt } from '../cli/pty/inject.js';

const REGISTRY = {
  v: 1,
  actions: [{ name: 'fly_flip', does: 'a flip in the air' }],
  places: [{ name: 'left', is: 'the left of the floor', holds: 'lands' }],
  energies: [{ name: 'calm', is: 'settled and slow' }, { name: 'lively', is: 'active: moves often' }],
  words: [{ name: 'stay', is: 'holds where it was sent until another command' }],
};

function setup(results: TurnResult[]) {
  const sent: SessionPrompt[] = [], moves: unknown[] = [], spoken: string[] = [], energies: string[] = [];
  const pool = {
    submit: (_role: string, prompt: SessionPrompt, opts?: { onInputConfirmed?: () => void }) => {
      const i = sent.length;
      sent.push(prompt);
      opts?.onInputConfirmed?.();
      return Promise.resolve(results[i] ?? { ok: false, error: 'no more turns', ms: 0 });
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  const body = new CompanionBody({ send: (cmd) => moves.push(cmd), onEnergy: (r) => { if (r.taken) energies.push(r.taken); } });
  body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
  body.ingest({ kind: 'dragonState', line: 'left, resting, calm', energy: 'calm', hold: null });
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body });
  const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
  return { svc, body, sent, moves, spoken, energies, say };
}

beforeEach(() => { vi.useFakeTimers(); for (const fn of Object.values(log)) fn.mockClear(); });

describe('the greeting at On sets no energy', () => {
  it('a greeting that ends on an energy line is spoken without it, and no energy is sent', async () => {
    const s = setup([{ ok: true, reply: 'Hey, I am up!\nMOVE energy lively', ms: 5 }]);
    expect(await s.svc.warmUp({ greet: true })).toEqual({ ok: true, spoken: true });
    expect(s.spoken).toEqual(['Hey, I am up!']);
    expect(s.moves).toEqual([]);
    expect(s.energies).toEqual([]);
    expect(s.body.energy()).toBe('calm');
  });

  it('the drop is logged, and the next turn tells the brain nobody asked', async () => {
    const s = setup([{ ok: true, reply: 'Hey!\nMOVE energy lively', ms: 5 }, { ok: true, reply: 'Sure.', ms: 5 }]);
    await s.svc.warmUp({ greet: true });
    const drops = log.warn.mock.calls.map((c) => c[0] as { evt?: string; why?: string; name?: string }).filter((f) => f.evt === 'move.dropped');
    expect(drops).toEqual([expect.objectContaining({ field: 'energy', name: 'lively', why: 'nobody asked' })]);
    await s.say('how are you');
    const full = s.sent[1]!.full;
    const fence = full.slice(full.indexOf(`<${BODY_STATE_TAG}>`), full.indexOf(`</${BODY_STATE_TAG}>`));
    expect(fence).toContain('last move asked: energy lively; refused');
    expect(fence).toContain('nobody asked');
  });

  it('a greeting that is only an energy line is no greeting and sends nothing', async () => {
    const s = setup([{ ok: true, reply: 'MOVE energy lively', ms: 5 }]);
    expect((await s.svc.warmUp({ greet: true })).ok).toBe(false);
    expect(s.moves).toEqual([]);
    expect(s.spoken).toEqual([]);
  });

  it('a greeting may still end on an action: only the energy is the streamer`s to set', async () => {
    const s = setup([{ ok: true, reply: 'Hey!\nMOVE action fly_flip', ms: 5 }]);
    expect(await s.svc.warmUp({ greet: true })).toEqual({ ok: true, spoken: true });
    expect(s.moves).toEqual([{ v: 1, cmd: 'move', action: 'fly_flip' }]);
  });

  it('a greeting that ends on a place line is spoken without it and sends no place: a place holds until told, and nobody told it', async () => {
    const s = setup([{ ok: true, reply: 'Hey, I am up!\nMOVE place left', ms: 5 }, { ok: true, reply: 'Sure.', ms: 5 }]);
    expect(await s.svc.warmUp({ greet: true })).toEqual({ ok: true, spoken: true });
    expect(s.spoken).toEqual(['Hey, I am up!']);
    expect(s.moves).toEqual([]);
    const drops = log.warn.mock.calls.map((c) => c[0] as { evt?: string; why?: string; field?: string; name?: string }).filter((f) => f.evt === 'move.dropped');
    expect(drops).toEqual([expect.objectContaining({ field: 'place', name: 'left', why: 'nobody asked' })]);
    await s.say('where are you');
    expect(s.sent[1]!.full).toContain('last move asked: place left; refused');
  });

  it('the streamer asking in a spoken turn still sets the energy', async () => {
    const s = setup([{ ok: true, reply: 'Hey!', ms: 5 }, { ok: true, reply: 'Waking up!\nMOVE energy lively', ms: 5 }]);
    await s.svc.warmUp({ greet: true });
    await s.say('be a bit more lively');
    expect(s.moves).toEqual([{ v: 1, cmd: 'move', energy: 'lively' }]);
  });

  it('the greeting turn says the energy stays as it was left, after the self brief; the bare greeting prompt is untouched', async () => {
    const s = setup([{ ok: true, reply: 'Hey!', ms: 5 }]);
    await s.svc.warmUp({ greet: true });
    const full = s.sent[0]!.full;
    expect(full).toContain(GREETING_KEEPS_ENERGY);
    expect(full.indexOf(GREETING_KEEPS_ENERGY)).toBeGreaterThan(full.indexOf('SELF BRIEF'));
    expect(GREETING_KEEPS_ENERGY).toContain('leave your energy as the streamer left it');
    expect(formatGreetingPrompt({ maxChars: 80 })).not.toContain('energy');
  });

  it('a spoken turn never carries that sentence', async () => {
    const s = setup([{ ok: true, reply: 'Hey!', ms: 5 }, { ok: true, reply: 'Fine.', ms: 5 }]);
    await s.svc.warmUp({ greet: true });
    await s.say('how are you');
    expect(s.sent[1]!.full).not.toContain(GREETING_KEEPS_ENERGY);
  });
});
