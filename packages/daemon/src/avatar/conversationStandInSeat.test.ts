/**
 * The stand-in door runs a seat row as a spoken turn does: `SKILL range air` through `standIn` reaches the settings
 * seat by the same path `afterSeatCall` uses, so the
 * session range is air only, and the same row on a spoken turn does the same. The door stays a streamer-turn stand-in:
 * no model is called, a row that asks first is never run from it, and it mints no notebook turn.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import type { MoveRegistry } from '@nakama/contracts/body';
import { DATA_SEAT, OBS_SEAT, RANGE_CALL, SETTINGS_SEAT } from '@nakama/contracts/skillBook';
import { ConversationService } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { CompanionBody } from './body.js';
import { BrainBus, TurnGate, type SeatCall } from '../brain/bus.js';
import { SessionRange } from '../settings/sessionRange.js';
import { ACT_REMINDER } from './brainTurns.js';

const DRAGON: MoveRegistry = {
  actions: [{ name: 'sit', does: 'sits' }, { name: 'stand', does: 'stands up' }, { name: 'walk', does: 'walks about' }],
  places: ['left', 'centre', 'right'].map((name) => ({ name, is: `the ${name}`, holds: 'lands' as const })),
  words: [{ name: 'stay', is: 'holds until another command' }],
  body: { walk: true, fly: true, hover: true, land: true },
  scene: [{ name: 'floor', kind: 'floor', lands: true }],
};

function setup(replies: string[] = []) {
  const sent: string[] = [], briefs: string[] = [], spoken: string[] = [], rangeCalls: SeatCall[] = [], mints: string[] = [], order: string[] = [];
  const pool = {
    submit: (_role: string, prompt: SessionPrompt | string) => {
      sent.push(typeof prompt === 'string' ? prompt : prompt.full);
      briefs.push(typeof prompt === 'string' ? prompt : prompt.brief!);
      const reply = replies[sent.length - 1];
      return Promise.resolve<TurnResult>(reply === undefined ? { ok: false, error: 'no more turns', ms: 0 } : { ok: true, reply, ms: 5 });
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  const bus = new BrainBus();
  const range = new SessionRange({ saved: () => null, flies: () => true });
  // The settings seat as index.ts joins it.
  const joined = bus.join({ id: SETTINGS_SEAT, source: 'data', calls: { [RANGE_CALL]: (c) => { rangeCalls.push(c); order.push(`range ${c.words}`); return [range.ask(c.words).text]; } } });
  if (!joined.ok) throw new Error(joined.why);
  const body = new CompanionBody({ send: (cmd) => { const c = cmd as { action?: string; place?: string; energy?: string }; order.push(`move ${c.action ?? c.place ?? c.energy}`); }, book: () => bus.book(), seats: () => bus.calls() });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, ...DRAGON } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const notebook = { mint: (t: string) => { mints.push(t); return { t }; }, settled: () => null, end: () => undefined };
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body, bus, gate: new TurnGate(), notebook });
  return { svc, bus, body, range, sent, briefs, spoken, rangeCalls, mints, order };
}

beforeEach(() => { for (const fn of Object.values(log)) fn.mockClear(); });

describe('a seat row through the stand-in door', () => {
  it('SKILL range air sets the session range to air only, by the seat call a spoken turn makes', async () => {
    const t = setup();
    const r = await t.svc.standIn('Up I stay. SKILL range air', 0);
    expect(r).toMatchObject({ ok: true, said: 'Up I stay.', sent: null, seat: { row: RANGE_CALL, lines: ['range: now air only'] } });
    expect(t.range.current()).toBe('air');
    expect(t.rangeCalls).toHaveLength(1);
    expect(t.rangeCalls[0]!.words).toBe('air');
    // No model was called, nothing was spoken, no notebook turn was minted, and the body was not told it was refused.
    expect(t.sent).toHaveLength(0);
    expect(t.spoken).toHaveLength(0);
    expect(t.mints).toHaveLength(0);
    expect(t.body.stateBlock()).not.toMatch(/nothing answers it on this turn/);
    // The daemon log carries the seat's own line.
    expect(JSON.stringify(log.info.mock.calls)).toContain('range: now air only');
  });

  it('the same row on a spoken turn sets the same range', async () => {
    const t = setup(['Up I stay. SKILL range air', 'Air only it is.']);
    await t.svc.converse('stay up in the air');
    expect(t.range.current()).toBe('air');
    expect(t.rangeCalls).toHaveLength(1);
    expect(t.rangeCalls[0]!.words).toBe('air');
  });

  it('a seat row the body refuses comes back refused, and a reply with no seat row carries no seat', async () => {
    const t = setup();
    const bad = await t.svc.standIn('SKILL range sideways', 0);
    expect(bad).toMatchObject({ ok: true, seat: { row: RANGE_CALL } });
    expect(t.range.current()).toBe('everywhere');
    const plain = await t.svc.standIn('just words', 0);
    expect(plain).toMatchObject({ ok: true, said: 'just words', sent: null });
    expect((plain as { seat?: unknown }).seat).toBeUndefined();
  });

  it('a row that asks first is never run from the stand-in, and leaves no held yes for a spoken turn', async () => {
    const t = setup(['Hello. SKILL brb']);
    const asked: SeatCall[] = [];
    const j = t.bus.join({ id: OBS_SEAT, source: 'data', calls: { brb: (c) => { asked.push(c); return []; } } });
    expect(j.ok).toBe(true);
    const r = await t.svc.standIn('Be right back. SKILL brb', 0);
    expect(r).toMatchObject({ ok: true, said: 'Be right back.', seat: { row: 'brb', lines: [] } });
    expect(t.body.stateBlock()).toMatch(/brb: it asks first, and the stand-in cannot hear a yes/);
    expect(asked).toHaveLength(0);
    // The streamer's next spoken turn is not a yes to it: the Brain's same line there is held, as any first ask is.
    await t.svc.converse('ok');
    expect(asked).toHaveLength(0);
  });

  it('a seat that asks by itself (the notebook kind) is never called from the stand-in', async () => {
    const t = setup();
    const asked: SeatCall[] = [];
    const j = t.bus.join({ id: DATA_SEAT, source: 'data', asksFirst: true, calls: { recall: (c) => { asked.push(c); return ['x']; } } });
    expect(j.ok).toBe(true);
    await t.svc.standIn('SKILL recall viewer maple', 0);
    expect(asked).toHaveLength(0);
  });
});

describe('improvise with a range step: the range reaches the settings seat before the moves', () => {
  /** The renderer says a step is done: answered, then holding, so the run sends the next one. */
  const done = (t: ReturnType<typeof setup>, name: string) => {
    t.body.ingest({ kind: 'moveAnswer', field: 'action', name, outcome: 'accepted', reason: 'ok', state: `centre, ${name}, lively` });
    t.body.ingest({ kind: 'bodyState', line: `centre, ${name}, holding until told, lively`, hold: 'until told', energy: 'lively' });
  };

  it('a spoken turn: SKILL improvise range ground, land, play walk sets the range, then sends land, then walk', async () => {
    const t = setup(["I'll come down and take a little stroll. SKILL improvise range ground, land, play walk"]);
    await t.svc.converse('come down and walk around');
    expect(t.range.current()).toBe('ground');
    expect(t.order).toEqual(['range ground', 'move stand']);
    done(t, 'stand');
    expect(t.order).toEqual(['range ground', 'move stand', 'move walk']);
    expect(t.spoken).toEqual(["I'll come down and take a little stroll."]);
    // One send to the Brain: a range step reads no seat answer back.
    expect(t.sent).toHaveLength(1);
    expect(t.body.stateBlock()).not.toMatch(/refused/);
  });

  it('the stand-in runs it by the same door', async () => {
    const t = setup();
    const r = await t.svc.standIn('Down we go. SKILL improvise range ground, land', 0);
    expect(r).toMatchObject({ ok: true, said: 'Down we go.', sent: 'sent', seat: { row: 'improvise', lines: ['range: now ground only'] } });
    expect(t.order).toEqual(['range ground', 'move stand']);
  });

  it('a range word the row refuses refuses the whole line: no range call, no move', async () => {
    const t = setup(['Sideways! SKILL improvise range sideways, land']);
    await t.svc.converse('go sideways');
    expect(t.order).toEqual([]);
    expect(t.range.current()).toBe('everywhere');
    expect(t.body.stateBlock()).toMatch(/improvise: step 'range': it takes one of everywhere, ground, air/);
  });

  it('a turn the streamer\'s voice did not begin calls no seat and sends no move (promise 1)', async () => {
    const t = setup();
    // Through the act gate itself, as a chat turn and the warm-up reach it: the range step is refused whole.
    const gate = (t.svc as unknown as { moveOff: (reply: string, trigger: string) => { hand: (send: () => boolean) => boolean } }).moveOff.bind(t.svc);
    let handed = 0;
    expect(gate('SKILL improvise range ground, land', 'chat').hand(() => { handed++; return true; })).toBe(false);
    expect(gate('SKILL improvise range ground, land', 'streamer-on').hand(() => { handed++; return true; })).toBe(false);
    expect(handed).toBe(0);
    expect(t.order).toEqual([]);
    expect(t.rangeCalls).toHaveLength(0);
    expect(t.body.stateBlock()).toMatch(/range: nothing answers it on this turn/);
  });
});

describe('the act reminder rides every slim turn', () => {
  it('the second spoken turn is slim and carries the one fixed act line; the full form does not change', async () => {
    const t = setup(['Hi. SKILL play sit', 'The middle it is.']);
    await t.svc.converse('hello');
    await t.svc.converse('go to the middle');
    expect(t.briefs[1]).toContain(ACT_REMINDER);
    expect(t.briefs[1]!.split(ACT_REMINDER)).toHaveLength(2);
    expect(t.sent[0]).not.toContain(ACT_REMINDER);
  });
});
