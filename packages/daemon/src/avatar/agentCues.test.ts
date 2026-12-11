/**
 * The body's agent cues (plugin door R7): the status-to-move table is data with a labelled default made of the
 * dragon package's own clips, and `showStatus` sends the mapped move through the body's one door as `agent`.
 * The registry is built from the shipped package (`library/`), so a re-imported package never leaves a hand-typed copy.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { PLUGIN_BODY_SOURCE, SHOW_STATUSES, actOfSkillTarget } from '@nakama/contracts/plugin';
import { AGENT_CUES, isShowStatus, showStatus } from './agentCues.js';
import { CompanionBody, readMoveRegistry } from './body.js';

const SOURCE_FILE = fileURLToPath(new URL('./agentCues.ts', import.meta.url));

/** The dragon package as shipped: its brain clips (of a kind the stage offers, ui `V2_MOVE_KINDS`) and its energies. */
interface Package { brain: { clips: Array<{ clip: string; does: string }> }; energy: Record<string, string>; clips: Array<{ name: string; kind: string }> }
const DRAGON = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../library/companions/winged-quadruped/dragon/companion.json', import.meta.url)), 'utf8')) as Package;
const MOVE_KINDS = ['posture', 'gait', 'move', 'event', 'idle'];
const kinds = new Map(DRAGON.clips.map((c) => [c.name, c.kind]));
const REGISTRY = readMoveRegistry({
  v: 1,
  actions: DRAGON.brain.clips.filter((b) => MOVE_KINDS.includes(kinds.get(b.clip)!)).map((b) => ({ name: b.clip, does: b.does })),
  places: [{ name: 'left', is: 'the left of the floor', holds: 'lands' }],
  energies: Object.entries(DRAGON.energy).map(([name, is]) => ({ name, is })),
  words: [{ name: 'stay', is: 'holds where it was sent until another command' }],
})!;

let sent: unknown[], body: CompanionBody;
beforeEach(() => {
  sent = [];
  body = new CompanionBody({ send: (cmd) => sent.push(cmd) });
  body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
  for (const fn of Object.values(log)) fn.mockClear();
});

describe('the table is data, in one file', () => {
  it('maps every contract status, and only those, to one move request', () => {
    expect(Object.keys(AGENT_CUES).sort()).toEqual([...SHOW_STATUSES].sort());
    for (const s of SHOW_STATUSES) expect(['action', 'energy']).toContain(AGENT_CUES[s].field);
  });

  it('the map is labelled as the default, and no code outside the map names a clip', () => {
    const src = readFileSync(SOURCE_FILE, 'utf8');
    expect(src).toMatch(/THE DEFAULT, to be replaced by the companion's own content/);
    const mapStart = src.indexOf('export const AGENT_CUES'), mapEnd = src.indexOf('satisfies Record<ShowStatus, MoveRequest>', mapStart);
    expect(mapStart).toBeGreaterThan(0);
    expect(mapEnd).toBeGreaterThan(mapStart);
    const outside = src.slice(0, mapStart) + src.slice(mapEnd);
    for (const s of SHOW_STATUSES) expect(outside).not.toContain(`'${AGENT_CUES[s].name}'`);
  });
});

describe('the default uses only the package`s clips', () => {
  it('every default name is an action or an energy the shipped dragon package offers', () => {
    const actions = new Set(REGISTRY.actions.map((a) => a.name)), energies = new Set((REGISTRY.energies ?? []).map((e) => e.name));
    expect(actions.size).toBeGreaterThan(0);
    for (const s of SHOW_STATUSES) {
      const cue = AGENT_CUES[s];
      expect(cue.field === 'action' ? actions.has(cue.name) : energies.has(cue.name), `${s} -> ${cue.field} ${cue.name}`).toBe(true);
    }
  });

  it('a name the package lacks would fail: the check is not an empty walk', () => {
    expect(REGISTRY.actions.some((a) => a.name === 'cry')).toBe(false);
    expect(showStatus(body, 'done', { ...AGENT_CUES, done: { field: 'action', name: 'cry' } })).toBe('unknown action');
    expect(sent).toEqual([]);
  });

  it('no default move is a seat row, and none carries stay', () => {
    for (const s of SHOW_STATUSES) {
      const cue = AGENT_CUES[s];
      const act = actOfSkillTarget(cue.field === 'energy' ? { move: 'energy', listed: true } : { move: cue.field as 'action' | 'place', name: cue.name });
      expect(act, s).not.toBe('seat');
      expect(['move', 'mood']).toContain(act);
      expect(Object.hasOwn(cue, 'stay'), s).toBe(false);
    }
  });
});

describe('through the body`s door as agent', () => {
  it('every status sends its mapped move once and answers the door`s outcome', () => {
    for (const s of SHOW_STATUSES) {
      sent = [];
      expect(showStatus(body, s)).toBe('sent');
      const cue = AGENT_CUES[s];
      expect(sent).toEqual([cue.field === 'action' ? { v: 1, cmd: 'move', action: cue.name } : { v: 1, cmd: 'move', energy: cue.name }]);
    }
  });

  it('the move is stamped agent and logged with that source', () => {
    const move = vi.spyOn(body, 'move');
    showStatus(body, 'needs_you');
    expect(move).toHaveBeenCalledWith(AGENT_CUES.needs_you, PLUGIN_BODY_SOURCE);
    expect(PLUGIN_BODY_SOURCE).toBe('agent');
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({ evt: 'move.sent', name: AGENT_CUES.needs_you.name, source: 'agent' }), expect.any(String));
  });

  it('a dropped cue is logged with the agent source too', () => {
    const empty = new CompanionBody({ send: (cmd) => sent.push(cmd) });
    expect(showStatus(empty, 'problem')).toBe('not connected');
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ evt: 'move.dropped', why: 'not connected', source: 'agent' }), expect.any(String));
  });

  it('the brain`s asked and last are untouched by a cue', () => {
    // The brain asked and waits: a cue leaves it waiting, and the brain's own answer still lands.
    expect(body.move({ field: 'action', name: 'walk' }, 'brain')).toBe('sent');
    expect(body.pending()).toBe(true);
    for (const s of SHOW_STATUSES) showStatus(body, s);
    expect(body.pending()).toBe(true);
    expect(body.answer()).toBeNull();
    body.ingest({ kind: 'moveAnswer', field: 'action', name: 'walk', outcome: 'accepted' });
    expect(body.answer()).toMatchObject({ field: 'action', name: 'walk', outcome: 'accepted' });
    const waiting = body.pending(); // an accepted walk is still on its way: the body's own rule, read not assumed
    // A cue after the answer leaves the brain's last answer as it was, even a cue the door drops.
    showStatus(body, 'done');
    showStatus(body, 'waiting', { ...AGENT_CUES, waiting: { field: 'action', name: 'cry' } });
    expect(body.answer()).toMatchObject({ field: 'action', name: 'walk', outcome: 'accepted' });
    expect(body.pending()).toBe(waiting);
  });

  it('a status outside the contract is refused before the body is called', () => {
    const move = vi.fn(() => 'sent' as const);
    for (const bad of ['sleeping', 'WORKING', '', 'done ', undefined, null, 3, { status: 'done' }, '__proto__', 'toString']) {
      expect(isShowStatus(bad)).toBe(false);
      expect(showStatus({ move }, bad)).toBe('unknown status');
    }
    expect(move).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('the cue sent is a copy: a body that mutates its request never edits the table', () => {
    const before = JSON.stringify(AGENT_CUES);
    showStatus({ move: (req) => { (req as { name: string }).name = 'x'; return 'sent'; } }, 'done');
    expect(JSON.stringify(AGENT_CUES)).toBe(before);
    expect(Object.isFrozen(AGENT_CUES.done)).toBe(true);
  });
});
