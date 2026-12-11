/**
 * THE CHECK-IN EVERY HELPER OWES (the Data seat checks in after its brief, like every helper). The role brief reaches a turn CLI
 * (Codex, Grok) as the CURRENT MESSAGE, the slot outside text uses, so `frameTurn` folds every check-in-shaped line in
 * it to its inert form (`(ready) data v1`, contracts/chatText SEAT_FORMS). A live session's Data seat on Codex
 * copied the line its brief showed, folded, and answered `(ready) data v1` at both persona Ons (daemon log lines 54
 * and 257: `spool.no-check-in`, `ok: true`, `timedOut: false`). The rule: the exact line is spelled only in the
 * seat's TRUSTED channel; the brief asks for it without spelling it.
 */
import { describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { checkInLine, parseCheckIn } from '@nakama/contracts/brain';
import { HELPER_ROLE_IDS } from '@nakama/contracts/agents';
import { rolePreface } from '../cli/providers/rolePreface.js';
import { frameTurn } from '../cli/providers/turnPrompt.js';
import { BrainBus } from './bus.js';
import { spoolUp } from './spoolUp.js';

const format = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };
/** The Data seat's real answer to its brief in a live session, both persona Ons (its transcript). */
const SESSION_ANSWER = '(ready) data v1';

/** The seats as the daemon joins them (index.ts), the Data seat with a spellbook brief as long as the session's. */
function seats(): BrainBus {
  const bus = new BrainBus();
  const book = 'Your spellbook has 3 chapters: organising, jobs, database. Nakama puts the chapter a job needs beside that job, word for word.';
  for (const [id, source, is] of [['chat', 'chat', 'the chat side of this companion'], ['data', 'data', 'the data side of this companion']] as const) {
    const joined = bus.join({ id, source, checksIn: true, role: { is, tasks: 'its seat\'s work', reports: 'what it holds', book } });
    if (!joined.ok) throw new Error(joined.why);
  }
  return bus;
}

/**
 * A CLI that answers its brief by copying the last check-in line it was shown, the way the session's Codex did: the
 * trusted part (its preface) first, then the current message, as the frame or the notes file lays them out.
 */
const SHOWN = /\(ready\) (\S{1,40}) v(\d{1,4})|READY (\S{1,40}) v(\d{1,4})/g;
function copyLastShown(seen: string): string {
  const all = [...seen.matchAll(SHOWN)];
  const last = all.at(-1);
  if (!last) return 'Hello there.';
  return last[0];
}

/** Persona On through a turn CLI: the brief is framed by `frameTurn` with the seat's preface in the trusted section. */
const turnCli = (role: string, prompt: string) =>
  Promise.resolve({ ok: true, reply: copyLastShown(frameTurn('Persona notes.', format, '', prompt, rolePreface(role as 'data') ?? undefined)) });
/** Persona On through a terminal CLI: the preface is its notes file, the brief arrives as typed, unfolded. */
const terminalCli = (role: string, prompt: string) =>
  Promise.resolve({ ok: true, reply: copyLastShown(`${rolePreface(role as 'data') ?? ''}\n\n${prompt}`) });

describe('every helper checks in at persona On, on every CLI route', () => {
  for (const [route, cli] of [['a turn CLI (Codex, Grok)', turnCli], ['a terminal CLI (Claude)', terminalCli]] as const) {
    it(`${route}: Chat and Data both answer the exact line and read ready`, async () => {
      const bus = seats();
      const out = await spoolUp({ bus, seats: [{ id: 'chat', role: 'chat' }, { id: 'data', role: 'data' }], submit: (role, prompt, opts) => { opts.onInputConfirmed(); return cli(role, prompt); }, timeoutMs: 1000 });
      expect(out).toEqual({ loaded: true, holding: [] });
      expect(bus.health().map((s) => [s.id, s.step, s.late])).toEqual([['chat', 'ready', false], ['data', 'ready', false]]);
    });
  }

  it('the brief a turn CLI sees holds no folded check-in line for it to copy', () => {
    const bus = seats();
    for (const id of ['chat', 'data']) {
      const framed = frameTurn('Persona notes.', format, '', bus.roleBrief(id)!, rolePreface(id as 'data')!);
      expect(framed, id).not.toMatch(/\(ready\)/);
      expect(framed, id).toContain(checkInLine(id)); // once, in the trusted preface
    }
  });

  it('the exact line lives in every helper\'s trusted preface, from the one contract spelling', () => {
    for (const role of HELPER_ROLE_IDS) {
      expect(rolePreface(role), role).toContain(checkInLine(role));
      expect(parseCheckIn(checkInLine(role)), role).toEqual({ seat: role, briefV: 1 });
    }
  });
});

describe('the honest fallback stays', () => {
  it('the session\'s folded answer is not a check-in: the seat is given up on and shown late', async () => {
    expect(parseCheckIn(SESSION_ANSWER)).toBeNull();
    const bus = seats();
    const out = await spoolUp({ bus, seats: [{ id: 'data', role: 'data' }], submit: (_r, _p, opts) => { opts.onInputConfirmed(); return Promise.resolve({ ok: true, reply: SESSION_ANSWER }); }, timeoutMs: 1000 });
    expect(out.loaded).toBe(true);
    expect(bus.health().find((s) => s.id === 'data')).toMatchObject({ step: 'briefed', late: true });
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ evt: 'spool.no-check-in', seat: 'data', timedOut: false, ok: true }), expect.any(String));
  });
});
