// The persona start steps stay done after the hello (2026-11-28: "I got the hello from Nakama however that one two three just got reset
// and it shows that it's not ready … the overview … also shows not ready"). The case from his session's daemon log:
// the Brain and Chat checked in, the Data Scientist answered its brief with no check-in line (`spool.no-check-in`,
// `ok: true`), so the bus gave up on it at `briefed`, marked late; the greeting was then spoken.
// And ONE state: the Persona page's card and the Overview's brain box read one derivation (adapters/spool.ts) and never
// disagree; each case below is fed to both and compared.
import { describe, expect, it } from 'vitest';
import { personaFlow, seatSteps } from '@nakama/kit';
import type { BrainLoadSeat } from '../api/brainLoad.ts';
import type { LoadRead } from '../pages/brainLoad/loadView.ts';
import { describeLoad } from '../pages/brainLoad/loadView.ts';
import { brainBoxStatus, seatState, SEAT_STATE, showsSteps } from './helpers.ts';
import { personaCardView, type PersonaCardInput } from './personas.ts';
import { companionSpool } from './spool.ts';

const seat = (id: string, step: BrainLoadSeat['step'], late = false): BrainLoadSeat => ({ id, step, text: step, forMs: 1000, late });
const read = (seats: BrainLoadSeat[], voice: LoadRead['voice'], holding: string[] = []): LoadRead => ({ v: 1, loaded: holding.length === 0, holding, seats, voice });
const persona = { id: 'tovar', name: 'Tovar', displayName: '', enabled: true, cli: { command: 'claude', args: [] }, cooldowns: { perPersonaSeconds: 1 }, filters: { respondToMentions: [] } } as any;
const card = (load: LoadRead | null, state: 'running' | 'stopped' = 'running') =>
  personaCardView({ persona, settingsBrain: { status: 'read', choice: null } as any, runtime: { state }, warmup: undefined, load, turningOn: false } as PersonaCardInput);
/** The Persona page's three steps, all done. */
const flowDone = (load: LoadRead | null, state: 'running' | 'stopped' = 'running') => { const v = card(load, state); return personaFlow(v.seats, v.voice).every((s) => s.state === 'done'); };
/** The Overview box's pill, from the same read. */
const box = (load: LoadRead | null, on = true) => { const s = companionSpool(on, load); return brainBoxStatus(on, s.seats, s.voice).label; };

/** A session, 2026-11-28 17:16 local: Data given up on at `briefed`, late; Brain and Chat in; the hello spoken. */
const SESSION = read([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'briefed', true)], 'spoke');

describe('after the hello, the three steps are done and stay done', () => {
  it("the session's case: Booting, Loading and Ready all done, the card says Data did not check in, the box reads Ready", () => {
    expect(flowDone(SESSION)).toBe(true);
    const v = card(SESSION);
    expect(v.detailTone).toBe('warning');
    expect(v.detail).toMatch(/Data Scientist did not check in; Nakama goes on without it/);
    expect(box(SESSION)).toBe('Ready');
    const data = companionSpool(true, SESSION).seats.find((s) => s.id === 'data')!;
    expect(seatState(true, data, 'spoke', SEAT_STATE.idle)).toEqual(SEAT_STATE.gaveUp);
    expect(showsSteps(true, data, 'spoke')).toBe(false);
    expect(describeLoad(SESSION)).toMatchObject({ status: 'ready', holding: [] });
    expect(describeLoad(SESSION).line).toMatch(/Data Scientist did not check in/);
  });

  it('stays done on every later read: the given-up seat, a helper re-briefed after a respawn, the voice unheard', () => {
    const later = [
      SESSION,
      read([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'briefed', true)], 'spoke'),
      read([seat('brain', 'ready'), seat('chat', 'starting'), seat('data', 'ready')], 'spoke'), // Chat came back, not waited for
      read([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'briefed', true)], 'off'), // the greeting spoke nowhere: unheard
      { ...read([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'briefed', true)], 'waiting'), voiceUnheard: true as const },
    ];
    for (const l of later) { expect(flowDone(l), JSON.stringify(l.seats)).toBe(true); expect(box(l)).toBe('Ready'); }
  });

  it('every seat checked in and the hello spoken: done, no warning, every row Ready', () => {
    const all = read([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'ready')], 'spoke');
    expect(flowDone(all)).toBe(true);
    expect(card(all).detail).toBeUndefined();
    expect(companionSpool(true, all).gaveUp).toEqual([]);
    expect(box(all)).toBe('Ready');
  });
});

describe('a stop then a start runs the steps again, and they finish', () => {
  it('off: nothing done, the box Off; On: Booting, then Loading, then Ready once the voice speaks', () => {
    expect(flowDone(SESSION, 'stopped')).toBe(false);
    expect(box(SESSION, false)).toBe('Off');
    const steps = (l: LoadRead) => { const v = card(l); return personaFlow(v.seats, v.voice).map((s) => s.state); };
    const starting = read([seat('brain', 'starting'), seat('chat', 'starting'), seat('data', 'starting')], 'waiting', ['brain', 'chat', 'data']);
    expect(steps(starting)).toEqual(['active', 'pending', 'pending']);
    expect(box(starting)).toBe('Spooling up');
    // Mid spool-up a given-up seat still waits for the hello: nothing reads done early.
    const briefed = read([seat('brain', 'briefed'), seat('chat', 'ready'), seat('data', 'briefed', true)], 'waiting', ['brain']);
    expect(steps(briefed)).toEqual(['done', 'active', 'pending']);
    expect(box(briefed)).toBe('Spooling up');
    const greeted = read([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'briefed', true)], 'spoke');
    expect(steps(greeted)).toEqual(['done', 'done', 'done']);
    expect(box(greeted)).toBe('Ready');
  });
});

describe('one state: the Persona card and the Overview box never disagree', () => {
  const cases: Array<[string, LoadRead | null]> = [
    ['unknown', null],
    ['starting', read([seat('brain', 'starting'), seat('chat', 'starting'), seat('data', 'starting')], 'waiting', ['brain', 'chat', 'data'])],
    ['briefed', read([seat('brain', 'briefed'), seat('chat', 'briefed'), seat('data', 'briefed')], 'waiting', ['brain', 'chat', 'data'])],
    ['in, voice waiting', read([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'ready')], 'waiting')],
    ['session', SESSION],
    ['all in', read([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'ready')], 'spoke')],
    ['respawned', read([seat('brain', 'ready'), seat('chat', 'starting'), seat('data', 'ready')], 'spoke')],
  ];
  for (const [name, l] of cases) {
    it(`${name}: the card's Ready step is done exactly when the box reads Ready, and each seat agrees`, () => {
      expect(flowDone(l), 'card').toBe(box(l) === 'Ready');
      const v = card(l), s = companionSpool(true, l);
      expect(v.seats).toEqual(s.seats);
      expect(v.voice).toBe(s.voice);
      for (const st of s.seats) expect(seatSteps(st, s.voice).every((x) => x.state === 'done'), st.id).toBe(!showsSteps(true, st, s.voice));
    });
  }
});
