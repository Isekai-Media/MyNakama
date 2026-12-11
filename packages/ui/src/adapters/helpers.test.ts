/**
 * Overview's Helpers card (brain topology S3): EXACTLY Brain, Chat and Data Scientist, in that order, under the
 * contract's names (`AGENT_ROLE_LABEL`). A row the daemon lists that is none of the three (the retired memory analyst)
 * is not shown; one of the three it does not list reads Off.
 */
import { describe, expect, it, vi } from 'vitest';
import type { BrainBrief } from '@nakama/contracts/brain';

import { readBrainBrief } from '../api/brainBrief.ts';

vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://daemon${p}` }));
import { AGENT_ROLE_LABEL } from '@nakama/contracts/agents';
import type { CliInfo } from '../api/avatar.ts';
import type { SpoolSeat } from '@nakama/kit';
import { BRAIN_BOX_GROUPS, SEAT_STATE, brainBoxStatus, briefLine, helperRows, onPersona, seatState, showsSteps } from './helpers.ts';

const row = (over: Partial<CliInfo>): CliInfo => ({ personaId: 'tovar', cliId: 'tovar', role: 'main', label: 'Chat', state: 'running', bytes: 0, ...over });
/** What `/api/clis` answers: the main CLI, then the pool's rows, a stale analyst row among them. */
const LIST: CliInfo[] = [
  row({}),
  row({ cliId: 'tovar.conversation', role: 'conversation', label: 'Conversation (mic)' }),
  row({ cliId: 'tovar.data', role: 'data', label: 'Data Scientist', state: 'idle' }),
  row({ cliId: 'tovar.analyst', role: 'analyst', label: 'Memory analyst', state: 'idle' }),
];

it('lists exactly Brain, Chat and Data Scientist, in that order, with the contract labels', () => {
  const rows = helperRows(LIST);
  expect(rows.map((r) => r.title)).toEqual([AGENT_ROLE_LABEL.brain, AGENT_ROLE_LABEL.chat, AGENT_ROLE_LABEL.data]);
  expect(rows.map((r) => r.title)).toEqual(['Brain', 'Chat', 'Data Scientist']);
  expect(rows.map((r) => r.cliId)).toEqual(['tovar.conversation', 'tovar', 'tovar.data']);
});

it('never shows the memory analyst, nor any role that is not one of the three, nor the old "Chat and alerts" name', () => {
  const titles = helperRows([...LIST, row({ cliId: 'tovar.scout', role: 'scout', label: 'Scout' })]).map((r) => r.title);
  expect(titles).toHaveLength(3);
  expect(titles.join(' ')).not.toMatch(/analyst|Scout|Chat and alerts|Chat & alerts/i);
});

it('one of the three the daemon does not list reads Off, with no CLI page', () => {
  const rows = helperRows([]);
  expect(rows.map((r) => r.title)).toEqual(['Brain', 'Chat', 'Data Scientist']);
  for (const r of rows) expect(r).toMatchObject({ cliId: null, state: { tone: 'idle', label: 'Off' }, openCli: null });
});

it("a listed CLI's off state is Idle whatever the pool says (Error only when it failed), and no row can start a CLI", () => {
  expect(helperRows(LIST).map((r) => r.state)).toEqual([SEAT_STATE.idle, SEAT_STATE.idle, SEAT_STATE.idle]);
  expect(helperRows([row({ state: 'error' })])[1]!.state).toEqual({ tone: 'error', label: 'Error' });
  for (const r of helperRows(LIST)) expect(r).not.toHaveProperty('start');
});

it('with two personas listed, the row of the one that runs is shown', () => {
  const rows = helperRows([row({ personaId: 'brisa', cliId: 'brisa', state: 'stopped' }), row({})]);
  expect(rows[1]!.cliId).toBe('tovar');
  expect(onPersona([row({ personaId: 'brisa', cliId: 'brisa', state: 'stopped' }), row({})])).toBe('tovar');
  expect(onPersona([row({ state: 'stopped' })])).toBeNull();
});

it('the detail line keeps whose CLI it is, its reply time once it has turns, its pid', () => {
  const detail = helperRows([row({ cliId: 'tovar.conversation', role: 'conversation', pid: 4242, turns: 3, avgMs: 1840, lastMs: 900, queued: 2 })])[0]!.detail;
  expect(detail).toContain('tovar');
  expect(detail).toContain('replies in about 1.8s over 3 turns, 2 queued');
  expect(detail).toContain('pid 4242');
});

const seat = (id: string, step: SpoolSeat['step'], waitsForVoice = false): SpoolSeat => ({ id, label: id, step, ...(waitsForVoice ? { waitsForVoice } : {}) });

it('the box puts the Brain under its own heading first, then Chat and Data Scientist under Helpers', () => {
  expect(BRAIN_BOX_GROUPS.map((g) => [g.title, [...g.roles]])).toEqual([['Brain', ['brain']], ['Helpers', ['chat', 'data']]]);
});

it("a row's state is the spool-up: Off or Idle while the companion is off, Starting, then Ready", () => {
  // Off: the row's own off state, whatever the load says.
  expect(seatState(false, seat('chat', 'ready'), 'spoke', SEAT_STATE.off)).toEqual(SEAT_STATE.off);
  expect(seatState(false, seat('chat', null), 'off', SEAT_STATE.idle)).toEqual({ tone: 'idle', label: 'Idle' });
  // On: not reported yet, briefed, and checked in but the Brain still waiting for its voice are all Starting.
  expect(seatState(true, seat('chat', null), 'off', SEAT_STATE.idle)).toEqual({ tone: 'loading', label: 'Starting' });
  expect(seatState(true, seat('chat', 'starting'), 'waiting', SEAT_STATE.idle)).toEqual(SEAT_STATE.starting);
  expect(seatState(true, seat('data', 'briefed'), 'waiting', SEAT_STATE.idle)).toEqual(SEAT_STATE.starting);
  expect(seatState(true, seat('brain', 'ready', true), 'waiting', SEAT_STATE.idle)).toEqual(SEAT_STATE.starting);
  expect(seatState(true, seat('brain', 'ready', true), 'spoke', SEAT_STATE.idle)).toEqual({ tone: 'ok', label: 'Ready' });
  expect(seatState(true, seat('data', 'ready'), 'waiting', SEAT_STATE.idle)).toEqual(SEAT_STATE.ready);
  expect(seatState(true, seat('data', 'silent'), 'spoke', SEAT_STATE.idle)).toEqual({ tone: 'warning', label: 'Silent' });
});

it('the steps show under a row only while the companion is on and that row is not Ready', () => {
  expect(showsSteps(false, seat('chat', null), 'off')).toBe(false);
  expect(showsSteps(true, seat('chat', 'briefed'), 'waiting')).toBe(true);
  expect(showsSteps(true, seat('chat', 'ready'), 'waiting')).toBe(false);
  expect(showsSteps(true, seat('brain', 'ready', true), 'waiting')).toBe(true);
});

it("the box's own pill: Off, Spooling up until all three are Ready, Ready, Held up on a silent seat", () => {
  const three = (b: SpoolSeat['step'], c: SpoolSeat['step'], d: SpoolSeat['step']) => [seat('brain', b, true), seat('chat', c), seat('data', d)];
  expect(brainBoxStatus(false, three(null, null, null), 'off')).toEqual(SEAT_STATE.off);
  expect(brainBoxStatus(true, three('starting', 'briefed', 'ready'), 'waiting')).toEqual({ tone: 'loading', label: 'Spooling up' });
  expect(brainBoxStatus(true, three('ready', 'ready', 'ready'), 'waiting')).toEqual({ tone: 'loading', label: 'Spooling up' });
  expect(brainBoxStatus(true, three('ready', 'ready', 'ready'), 'spoke')).toEqual(SEAT_STATE.ready);
  expect(brainBoxStatus(true, three('ready', 'silent', 'ready'), 'spoke')).toEqual({ tone: 'warning', label: 'Held up' });
});

it('every row opens its persona\'s CLI page', () => {
  expect(helperRows(LIST).map((r) => r.openCli)).toEqual(['/personas/tovar/cli', '/personas/tovar/cli', '/personas/tovar/cli']);
});

describe('the brief flag under the Brain row', () => {
  const session = (o: Partial<BrainBrief>): BrainBrief => ({ v: 1, mode: 'session', current: true, stale: [], last: null, ...o });
  it('is green while the session holds the brief, and names the last re-brief', () => {
    expect(briefLine(true, session({}))).toMatchObject({ tone: 'ok', label: 'Brief current' });
    expect(briefLine(true, session({ last: { what: ['companion', 'spellbook'], at: 1 } }))?.detail).toBe('re-briefed: companion, spellbook');
  });
  it('is amber while a change waits for the next turn', () => {
    expect(briefLine(true, session({ current: false, stale: ['notes folder'] }))).toEqual({ tone: 'warning', label: 'Brief stale', detail: 'changed: notes folder. The next turn re-briefs the Brain.' });
  });
  it('says so for a brain that keeps no session', () => {
    expect(briefLine(true, session({ mode: 'every-turn' }))).toMatchObject({ label: 'Brief every turn' });
  });
  it('shows nothing while the companion is off or the flag is unknown', () => {
    expect(briefLine(false, session({}))).toBeNull();
    expect(briefLine(true, null)).toBeNull();
    expect(briefLine(true, session({ mode: 'off' }))).toBeNull();
  });
  it('reads the route strictly: a broken shape is unknown, never a guess', async () => {
    const answer = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
    answer(session({ stale: ['companion'], current: false }));
    expect(await readBrainBrief()).toEqual(session({ stale: ['companion'], current: false }));
    answer({ v: 1, mode: 'session', current: 'yes', stale: [], last: null });
    expect(await readBrainBrief()).toBeNull();
    answer({ v: 2, mode: 'session', current: true, stale: [], last: null });
    expect(await readBrainBrief()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect(await readBrainBrief()).toBeNull();
    vi.unstubAllGlobals();
  });
});
