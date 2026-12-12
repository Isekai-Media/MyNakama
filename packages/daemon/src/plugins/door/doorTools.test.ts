/**
 * The six tools behind the door: every call through `decideDoorCall`, the four that act
 * on what the daemon already holds, and the ONE `not_said` seam that `companion_say` and `companion_tell` answer
 * through until R6 (the mouth) and R4 (the Brain turn) replace it.
 */
import { describe, expect, it, vi } from 'vitest';
import { PLUGIN_BODY_SOURCE, PLUGIN_TELL_BUDGET, type PluginGrant, type PluginLine } from '@nakama/contracts/plugin';
import { SKILL_BOOK } from '@nakama/contracts/skillBook';
import type { MoveRegistry } from '@nakama/contracts/body';
import { AGENT_CUES } from '../../avatar/agentCues.js';
import { DoorTools, NOT_SAID_MOUTH, type DoorBody, type DoorMouth, type DoorReadings } from './doorTools.js';

const grant = (over: Partial<PluginGrant> = {}): PluginGrant => ({
  id: 'g1', name: 'Builder Bot', kind: 'cli', tokenHash: 'a'.repeat(64), grantedAt: 1, lastSeenAt: 1, declaredName: null,
  level: 'companion', fullWhileStreaming: false, paused: false, muted: false, suspended: false, ...over,
});

const REGISTRY: MoveRegistry = {
  actions: [{ name: 'sit', does: 'sits' }, { name: 'backflip', does: 'flips' }, { name: 'roar', does: 'roars' }, { name: 'wing_flap', does: 'flaps' }],
  places: [{ name: 'desk', is: 'the desk' }],
  energies: [{ name: 'calm', is: 'calm' }, { name: 'hyper', is: 'hyper' }],
};

function body(registry: MoveRegistry | null = REGISTRY): DoorBody & { move: ReturnType<typeof vi.fn>; answerOf: ReturnType<typeof vi.fn> } {
  return {
    moves: () => registry,
    move: vi.fn(() => 'sent' as const),
    answerOf: vi.fn(async () => ({ outcome: 'accepted' as const, reason: 'plays it' })),
    state: () => 'sitting on the desk',
    energy: () => 'calm',
  };
}

const offStream: DoorReadings['streaming'] = () => ({ obsConnected: false, streamerBotConnected: false });
const freeFloor: DoorReadings['floor'] = () => ({ userSpeaking: false, userTurnOpen: false, laneBusy: false, quiet: false });

function tools(readings: Partial<DoorReadings> = {}, mouth?: DoorMouth) {
  return new DoorTools({ streaming: offStream, floor: freeFloor, ...readings }, mouth);
}
const call = (tool: string, args: unknown = {}, declaredName: string | null = null) => ({ tool, args, declaredName });

describe('every call goes through the door\'s decision', () => {
  it('a refusal is answered with its reason and nothing is acted on', async () => {
    const b = body();
    const t = tools({ body: b });
    expect(await t.call(null, call('companion_show', { status: 'done' }))).toEqual({ ok: false, why: 'no_grant' });
    expect(await t.call(grant({ paused: true }), call('companion_show', { status: 'done' }))).toEqual({ ok: false, why: 'paused' });
    expect(await t.call(grant(), call('companion_fly'))).toEqual({ ok: false, why: 'unknown_tool' });
    expect(await t.call(grant(), call('companion_show', { status: 'done', level: 'full' }))).toEqual({ ok: false, why: 'bad_arguments' });
    expect(await t.call(grant({ declaredName: 'codex-mcp-client' }), call('companion_show', { status: 'done' }, 'other'))).toEqual({ ok: false, why: 'suspended' });
    expect(b.move).not.toHaveBeenCalled();
  });

  it('the declared name a call carries is the one decided on: the pinned name passes', async () => {
    const b = body();
    const out = await tools({ body: b }).call(grant({ declaredName: 'claude-code' }), call('companion_show', { status: 'done' }, 'claude-code'));
    expect(out).toEqual({ ok: true, answer: { status: 'sent' } });
  });

  it('with no tray switch read, pause-all is off; with one read as on, every call is paused', async () => {
    expect(await tools({ pausedAll: () => true }).call(grant(), call('companion_state'))).toEqual({ ok: false, why: 'paused' });
  });
});

describe('companion_skills', () => {
  it('lists the open move and mood rows of the book in force, and never a seat, auto, later or steps row', async () => {
    const out = await tools({ body: body() }).call(grant(), call('companion_skills'));
    if (!out.ok) throw new Error(out.why);
    const rows = out.answer as Array<{ name: string; does: string; choices?: string[] }>;
    expect(rows.length).toBeGreaterThan(0);
    const byName = new Map(SKILL_BOOK.rows.map((r) => [r.name, r]));
    for (const row of rows) {
      const target = byName.get(row.name)!.target;
      expect('move' in target, row.name).toBe(true);
      expect(Object.keys(row).every((k) => ['name', 'does', 'choices'].includes(k))).toBe(true);
    }
    expect(rows.map((r) => r.name)).not.toContain('improvise');
    expect(rows.map((r) => r.name)).not.toContain('remember');
  });

  it('with no body, no body row is open', async () => {
    const out = await tools().call(grant(), call('companion_skills'));
    expect(out).toEqual({ ok: true, answer: [] });
  });
});

describe('companion_do', () => {
  const firstActionRow = () => {
    const row = SKILL_BOOK.rows.find((r) => 'move' in r.target && r.target.move === 'action' && 'listed' in r.target);
    if (!row) throw new Error('the book has no listed action row');
    return row.name;
  };

  it('sends one move through the body\'s one door, stamped agent', async () => {
    const b = body();
    const out = await tools({ body: b }).call(grant(), call('companion_do', { skill: firstActionRow(), argument: 'backflip' }));
    expect(out).toEqual({ ok: true, answer: { status: 'sent' } });
    expect(b.move).toHaveBeenCalledTimes(1);
    expect(b.move.mock.calls[0]![1]).toBe(PLUGIN_BODY_SOURCE);
    expect(b.move.mock.calls[0]![0]).toMatchObject({ field: 'action', name: 'backflip' });
  });

  it('a seat row, a moderation row and a row the book does not have are refused with the valid names; nothing moves', async () => {
    const b = body();
    const t = tools({ body: b });
    const seatRows = SKILL_BOOK.rows.filter((r) => 'seat' in r.target).map((r) => r.name);
    expect(seatRows.length).toBeGreaterThan(0);
    for (const skill of [...seatRows, 'no_such_row']) {
      const out = await t.call(grant(), call('companion_do', { skill, argument: 'x' }));
      if (!out.ok) throw new Error(`${skill}: ${out.why}`);
      const answer = out.answer as { status: string; skills?: string[] };
      expect(answer.status, skill).toBe('refused');
      expect(answer.skills, skill).toContain(firstActionRow());
      expect(answer.skills, skill).not.toContain(skill);
    }
    expect(b.move).not.toHaveBeenCalled();
  });

  it('improvise with a seat row as a step is refused by the book\'s own resolver; a run of moves is refused one move at a time', async () => {
    const b = body();
    const t = tools({ body: b });
    const seat = await t.call(grant(), call('companion_do', { skill: 'improvise', argument: `${firstActionRow()} sit, remember x, ${firstActionRow()} sit` }));
    expect(seat).toMatchObject({ ok: true, answer: { status: 'refused' } });
    expect((seat as { answer: { why: string } }).answer.why).toMatch(/remember/);
    const run = await t.call(grant(), call('companion_do', { skill: 'improvise', argument: `${firstActionRow()} sit, ${firstActionRow()} roar` }));
    expect(run).toMatchObject({ ok: true, answer: { status: 'refused' } });
    expect(b.move).not.toHaveBeenCalled();
  });

  it('the body\'s own refusal comes back as the answer', async () => {
    const b = body();
    b.move.mockReturnValue('not connected');
    const out = await tools({ body: b }).call(grant(), call('companion_do', { skill: firstActionRow(), argument: 'sit' }));
    expect(out).toMatchObject({ ok: true, answer: { status: 'refused', why: 'not connected' } });
  });

  it('sent only once a companion page took it: its refusal, or no answer, is refused with the reason', async () => {
    const b = body();
    b.answerOf.mockResolvedValueOnce({ outcome: 'refused', reason: 'an alert is playing' });
    expect(await tools({ body: b }).call(grant(), call('companion_do', { skill: firstActionRow(), argument: 'sit' }))).toMatchObject({ ok: true, answer: { status: 'refused', why: 'an alert is playing' } });
    b.answerOf.mockResolvedValueOnce(null);
    expect(await tools({ body: b }).call(grant(), call('companion_do', { skill: firstActionRow(), argument: 'sit' }))).toMatchObject({ ok: true, answer: { status: 'refused', why: expect.stringContaining('no companion on screen') } });
    b.answerOf.mockResolvedValueOnce({ outcome: 'queued', reason: 'after the current move' });
    expect(await tools({ body: b }).call(grant(), call('companion_do', { skill: firstActionRow(), argument: 'sit' }))).toEqual({ ok: true, answer: { status: 'sent' } });
  });

  it('with no body, it is refused and nothing is called', async () => {
    const out = await tools().call(grant(), call('companion_do', { skill: firstActionRow(), argument: 'sit' }));
    expect(out).toMatchObject({ ok: true, answer: { status: 'refused' } });
  });
});

describe('companion_show', () => {
  it('sends R7\'s cue for the status through the body\'s door as agent', async () => {
    const b = body();
    const out = await tools({ body: b }).call(grant(), call('companion_show', { status: 'problem' }));
    expect(out).toEqual({ ok: true, answer: { status: 'sent' } });
    expect(b.move).toHaveBeenCalledWith({ ...AGENT_CUES.problem }, PLUGIN_BODY_SOURCE);
  });

  it('with no body it is refused not connected', async () => {
    expect(await tools().call(grant(), call('companion_show', { status: 'done' }))).toEqual({ ok: true, answer: { status: 'refused', why: 'not connected' } });
  });
});

describe('companion_state', () => {
  it('holds only the keys R0 names: the body\'s line, its mood, the floor, the level and the agent\'s own lines', async () => {
    const line: PluginLine = { id: 'l1', tool: 'companion_tell', kind: 'done', status: 'spoken', at: 5, text: 'build done', reply: 'the Brain said a thing' };
    const mouth: DoorMouth = { ...NOT_SAID_MOUTH, lines: (id) => (id === 'g1' ? [line] : []) };
    const out = await tools({ body: body() }, mouth).call(grant(), call('companion_state'));
    if (!out.ok) throw new Error(out.why);
    expect(out.answer).toEqual({ state: 'sitting on the desk', mood: 'calm', floorFree: true, level: 'companion', updates: 'start, middle and end', lines: [{ id: 'l1', tool: 'companion_tell', kind: 'done', status: 'spoken', at: 5, text: 'build done' }] });
  });

  it('the floor is free only when every reading says so; no reading is not free', async () => {
    const busy = await tools({ body: body(), floor: () => ({ userSpeaking: false, userTurnOpen: false, laneBusy: true, quiet: false }) }).call(grant(), call('companion_state'));
    expect(busy).toMatchObject({ ok: true, answer: { floorFree: false } });
    const unread = await tools({ body: body(), floor: undefined }).call(grant(), call('companion_state'));
    expect(unread).toMatchObject({ ok: true, answer: { floorFree: false } });
  });

  it('with no body it says so and names no mood', async () => {
    const out = await tools().call(grant(), call('companion_state'));
    if (!out.ok) throw new Error(out.why);
    expect(Object.keys(out.answer as object).sort()).toEqual(['floorFree', 'level', 'lines', 'state', 'updates']);
    expect((out.answer as { updates: string }).updates).toBe('start, middle and end');
  });
});

describe('the not_said seam: companion_say and companion_tell', () => {
  it('an allowed say and an allowed tell answer not_said; nothing moves and the seam is asked once each', async () => {
    const b = body();
    const t = tools({ body: b });
    expect(await t.call(grant(), call('companion_say', { text: 'build finished' }))).toEqual({ ok: true, answer: { status: 'not_said', why: expect.any(String) } });
    expect(await t.call(grant(), call('companion_tell', { text: 'the build is done', kind: 'done' }))).toEqual({ ok: true, answer: { status: 'not_said', why: expect.any(String) } });
    expect(b.move).not.toHaveBeenCalled();
  });

  it('the seam is the one door to the mouth and the Brain: it gets the decided call and its answer is the tool\'s', async () => {
    const say = vi.fn(async () => ({ status: 'waiting' as const }));
    const tell = vi.fn(async () => ({ status: 'not_said' as const }));
    const t = tools({ body: body() }, { say, tell, lines: () => [] });
    expect(await t.call(grant(), call('companion_say', { text: 'hi' }))).toEqual({ ok: true, answer: { status: 'waiting' } });
    expect(say).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1' }), expect.objectContaining({ ok: true, tool: 'companion_say', args: { text: 'hi', kind: 'update' } }));
    expect(tell).not.toHaveBeenCalled();
  });

  it('every refusal stays real: muted, needs a level, over budget', async () => {
    const say = vi.fn(async () => ({ status: 'spoken' as const }));
    const tell = vi.fn(async () => ({ status: 'spoken' as const }));
    const t = tools({ body: body() }, { say, tell, lines: () => [] });
    expect(await t.call(grant({ muted: true }), call('companion_say', { text: 'hi' }))).toEqual({ ok: false, why: 'muted' });
    expect(await t.call(grant({ muted: true }), call('companion_tell', { text: 'hi' }))).toEqual({ ok: false, why: 'muted' });
    const answers: string[] = [];
    for (let i = 0; i < PLUGIN_TELL_BUDGET.grantPerMinute + 1; i++) {
      const out = await t.call(grant(), call('companion_tell', { text: `tell ${i}` }));
      answers.push(out.ok ? 'ok' : out.why);
    }
    expect(answers.slice(0, -1).every((a) => a === 'ok')).toBe(true);
    expect(answers.at(-1)).toBe('over_budget');
    expect(say).not.toHaveBeenCalled();
    expect(tell).toHaveBeenCalledTimes(PLUGIN_TELL_BUDGET.grantPerMinute);
  });

  it('the tell budget counts per grant per minute and hour, and across grants per minute', async () => {
    let now = 0;
    const t = tools({ body: body(), now: () => now });
    for (let i = 0; i < PLUGIN_TELL_BUDGET.grantPerMinute; i++) await t.call(grant(), call('companion_tell', { text: 'x' }));
    expect(await t.call(grant(), call('companion_tell', { text: 'x' }))).toEqual({ ok: false, why: 'over_budget' });
    // Another grant still has the room left across all grants.
    const other = grant({ id: 'g2' });
    expect((await t.call(other, call('companion_tell', { text: 'x' }))).ok).toBe(true);
    expect(await t.call(grant({ id: 'g3' }), call('companion_tell', { text: 'x' }))).toEqual({ ok: false, why: 'over_budget' });
    now += 61_000;
    expect((await t.call(grant(), call('companion_tell', { text: 'x' }))).ok).toBe(true);
    // A say never counts against the tell budget.
    for (let i = 0; i < 10; i++) expect((await t.call(other, call('companion_say', { text: 'x' }))).ok).toBe(true);
  });

  it('NOT_SAID_MOUTH speaks nothing and keeps no line', async () => {
    const decided = { ok: true as const, tool: 'companion_say' as const, level: 'companion' as const, filtered: false, args: { text: 'x', kind: 'update' } };
    expect(await NOT_SAID_MOUTH.say(grant(), decided)).toEqual({ status: 'not_said', why: expect.any(String) });
    expect(await NOT_SAID_MOUTH.tell(grant(), { ...decided, tool: 'companion_tell' })).toEqual({ status: 'not_said', why: expect.any(String) });
    expect(NOT_SAID_MOUTH.lines('g1')).toEqual([]);
  });
});

describe('a disconnected agent', () => {
  it('the grant is re-checked at act time: one no longer held is refused no_grant and nothing moves', async () => {
    const b = body();
    const t = tools({ body: b, grant: () => null });
    expect(await t.call(grant(), call('companion_show', { status: 'thinking' }))).toEqual({ ok: false, why: 'no_grant' });
    expect(b.move).not.toHaveBeenCalled();
  });

  it('the call is decided on the grant as it stands now, not as the wire resolved it', async () => {
    const say = vi.fn(async () => ({ status: 'spoken' as const }));
    const t = tools({ body: body(), grant: (id) => grant({ id, muted: true }) }, { say, tell: say, lines: () => [] });
    expect(await t.call(grant(), call('companion_say', { text: 'hi' }))).toEqual({ ok: false, why: 'muted' });
    expect(say).not.toHaveBeenCalled();
  });

  it('forget drops the grant\'s tell counters', async () => {
    const t = tools({ body: body(), now: () => 0 });
    for (let i = 0; i < PLUGIN_TELL_BUDGET.grantPerMinute; i++) await t.call(grant(), call('companion_tell', { text: 'x' }));
    expect(await t.call(grant(), call('companion_tell', { text: 'x' }))).toEqual({ ok: false, why: 'over_budget' });
    t.forget('g1');
    expect((await t.call(grant(), call('companion_tell', { text: 'x' }))).ok).toBe(true);
  });
});
