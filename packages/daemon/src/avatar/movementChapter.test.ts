/**
 * The movement chapter, per companion (the streamer's motion brief): the same sentences said to
 * the D3 dragon and to the fox, a scripted brain's reply, and the exact command the renderer is sent. The two
 * registries below are what the stage exports for each real package on the OBS stage: the stage's own names, then the
 * package's `brain.clips` in its order, read from the shipped `library/` (the rule `stageHost.placesV2.test.ts` pins), so a
 * re-imported package never leaves a hand-typed copy behind.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { SKILL_BOOK, openRows } from '@nakama/contracts/skillBook';
import type { MoveRegistry } from '@nakama/contracts/body';
import { ConversationService } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { BODY_LIST_MAX, BODY_STATE_TAG, CompanionBody, readMoveRegistry } from './body.js';
import { BLOCK_UPDATE } from './sentBlocks.js';

const STAGE = ['hide', 'closer', 'further', 'nearest', 'farthest', 'default_depth', 'patrol', 'swoop', 'circle', 'close_up'];
/** The stage's names, then the package's own brain clips in its order, read from the shipped library. */
const packageActions = (rel: string): string[] => {
  const man = JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../library/companions/${rel}/companion.json`, import.meta.url)), 'utf8')) as { brain: { clips: Array<{ clip: string }> } };
  return [...STAGE, ...man.brain.clips.map((c) => c.clip)];
};
export const FOX_ACTIONS = packageActions('ground-quadruped/fox');
/** The D3 dragon's brain clips as its package 1.1.3 offered them, frozen here when swap part 1 archived it (the shipped
 *  library holds no flier until part 2), so the flier's chapter keeps its sentences. */
export const D3_ACTIONS = [...STAGE, 'stand', 'sit', 'lie', 'sleep', 'dance', 'walk', 'run', 'hover', 'fly_forward', 'glide', 'fly_fast', 'fly_bullet',
  'fly_bullet_roll', 'fly_dive', 'fly_flip', 'fly_roll_left', 'fly_inverted', 'fly_wingover', 'backflip', 'spin', 'jump', 'pounce', 'roar', 'wing_flap',
  'play_bow', 'stretch', 'look'];
const registry = (actions: string[], fly: boolean): MoveRegistry => readMoveRegistry({
  v: 1,
  actions: actions.map((name) => ({ name, does: `${name.replace(/_/g, ' ')}, as its package words it` })),
  places: ['left_edge', 'left', 'centre', 'right', 'right_edge'].map((name) => ({ name, is: `the ${name.replace('_', ' ')} of the floor`, holds: 'lands' })),
  energies: [{ name: 'idle', is: 'asleep or resting' }, { name: 'calm', is: 'settled and slow' }, { name: 'lively', is: 'awake and playful' }, { name: 'hyper', is: 'restless and fast' }],
  words: [{ name: 'stay', is: 'holds where it was sent until another command' }],
  body: { walk: true, fly, hover: fly, land: fly },
  scene: [{ name: 'floor', kind: 'floor', lands: true }, { name: 'left_wall', kind: 'wall', lands: false, is: 'the left border of the stream picture' }, { name: 'right_wall', kind: 'wall', lands: false, is: 'the right border of the stream picture' }],
})!;
const FOX = registry(FOX_ACTIONS, false), D3 = registry(D3_ACTIONS, true);

function setup(reg: MoveRegistry, replies: string[]) {
  const sent: SessionPrompt[] = [];
  const pool = {
    submit: (_role: string, prompt: SessionPrompt, opts?: { onInputConfirmed?: () => void }) => {
      sent.push(prompt);
      opts?.onInputConfirmed?.();
      return Promise.resolve<TurnResult>(replies[sent.length - 1] !== undefined ? { ok: true, reply: replies[sent.length - 1]!, ms: 5 } : { ok: false, error: 'no more turns', ms: 0 });
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  const moves: Array<Record<string, unknown>> = [], spoken: string[] = [];
  const body = new CompanionBody({ send: (cmd) => moves.push(cmd as unknown as Record<string, unknown>) });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, ...reg } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const svc = new ConversationService({ pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body });
  const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
  /** The renderer took the last command and the body holds again: the next one may go. */
  const done = () => {
    const m = moves.at(-1)!, field = 'action' in m ? 'action' : 'place' in m ? 'place' : 'energy';
    body.ingest({ kind: 'moveAnswer', field, name: m[field], outcome: 'accepted', reason: 'ok', state: 'centre, stand, lively' });
    if (field !== 'energy') body.ingest({ kind: 'bodyState', line: 'centre, stand, holding a while, lively', hold: 'a while', energy: 'lively' });
  };
  return { svc, body, moves, spoken, sent, say, done };
}
const cmd = (field: 'action' | 'place' | 'energy', name: string) => ({ v: 1, cmd: 'move', [field]: name });

beforeEach(() => { vi.useFakeTimers(); for (const fn of Object.values(log)) fn.mockClear(); });
afterEach(() => vi.useRealTimers());

describe('the movement chapter is each companion\'s own', () => {
  const movement = (reg: MoveRegistry) => openRows(SKILL_BOOK, { registry: reg }).filter((o) => o.open && o.row.chapter === 'movement').map((o) => o.row.name);
  const SHARED = ['go_edge', 'go_side', 'center', 'come_closer', 'fly_away', 'to_me', 'way_back', 'default_distance', 'distance', 'patrol', 'swoop', 'circle'];

  it('both registries fit the daemon\'s bound whole: the stage\'s names are never cut off', () => {
    for (const reg of [FOX, D3]) {
      expect(reg.actions.length).toBeLessThanOrEqual(BODY_LIST_MAX);
      expect(reg.actions.slice(0, STAGE.length).map((a) => a.name)).toEqual(STAGE);
    }
    expect(FOX.actions).toHaveLength(FOX_ACTIONS.length);
    expect(D3.actions).toHaveLength(D3_ACTIONS.length);
  });

  it('the dragon gets its air rows; the fox is never offered one', () => {
    expect(movement(D3)).toEqual([...SHARED, 'take_off', 'fly', 'glide', 'land', 'loop', 'dive', 'roll', 'flip', 'hide']);
    expect(movement(FOX)).toEqual([...SHARED, 'roll', 'flip', 'hide']);
    const d3 = setup(D3, []).body.page(), fox = setup(FOX, []).body.page();
    expect(d3).toContain('You can fly: take_off, fly, glide, loop and dive are your air rows, and land brings you down.');
    expect(d3).toContain('take_off: takes off and hovers in the air');
    expect(fox).not.toContain('You can fly');
    for (const row of ['take_off:', 'glide:', 'land:', 'loop:', 'dive:']) expect(fox).not.toContain(`\n${row}`);
    // What comes later is named plainly, so neither body improvises it.
    expect(fox).toMatch(/coming in a later version: .*watch_game/);
    // The places of the picture: a walker is offered none of the air rows, a flier on a stage with no air places none either.
    for (const row of ['go_up', 'go_corner', 'go_middle']) { expect(fox).not.toContain(row); expect(d3).not.toContain(`
${row}`); }
    // Every axis is taught in one line each: across, in and out, a path, and how fast.
    for (const line of ['go_edge left|right:', 'distance default|close_up|far:', 'to_me: comes right up to the screen, nose to the lens', 'way_back: goes all the way back', 'patrol:', 'swoop:', 'circle:']) expect(fox).toContain(line);
    expect(fox).toContain('A movement row may also end with an energy, as in "SKILL go_edge left hyper"');
  });
});

describe('the same sentences, said to the D3 dragon and to the fox', () => {
  it('the D3 dragon: fly around, go faster, calm down, do a roll, to the camera, way back, a patrol, and land', async () => {
    const script: Array<[string, string, Record<string, unknown>]> = [
      ['fly around', 'Wings out! SKILL fly', cmd('action', 'fly_forward')],
      ['go faster', 'Faster it is. SKILL energy hyper', cmd('energy', 'hyper')],
      ['calm down', 'Easy now. SKILL energy calm', cmd('energy', 'calm')],
      ['do a roll', 'Barrel roll! SKILL roll', cmd('action', 'fly_roll_left')],
      ['do a loop', 'Loop the loop. SKILL loop', cmd('action', 'fly_flip')],
      ['come right up to the camera', 'Boop. SKILL to_me', cmd('action', 'nearest')],
      ['now go way back', 'Off I go. SKILL way_back', cmd('action', 'farthest')],
      ['back to normal', 'SKILL default_distance', cmd('action', 'default_depth')],
      ['come up close, I have a secret', 'Ooh, tell me. SKILL distance close_up', cmd('action', 'close_up')],
      ['go far away', 'SKILL distance far', cmd('action', 'farthest')],
      ['and back to your usual spot', 'SKILL distance default', cmd('action', 'default_depth')],
      ['patrol the screen', 'On patrol. SKILL patrol', cmd('action', 'patrol')],
      ['swoop at the camera', 'SKILL swoop', cmd('action', 'swoop')],
      ['fly in a circle', 'SKILL circle', cmd('action', 'circle')],
      ['take off', 'Up! SKILL take_off', cmd('action', 'hover')],
      ['okay, land', 'Coming down. SKILL land', cmd('action', 'stand')],
    ];
    const t = setup(D3, script.map((s) => s[1]));
    for (const [sentence, , want] of script) {
      await t.say(sentence);
      expect(t.moves.at(-1), sentence).toEqual(want);
      t.done();
    }
    expect(t.moves).toHaveLength(script.length); // one command a sentence, nothing sent twice
    expect(t.spoken).not.toEqual(expect.arrayContaining([expect.stringContaining('SKILL')]));
  });

  it('the fox: the same asks get a ground answer, never a refusal and never a flight', async () => {
    const script: Array<[string, string, Record<string, unknown>]> = [
      ['fly around', "I can't fly, but watch me run laps. SKILL patrol", cmd('action', 'patrol')],
      ['go faster', 'Zoom. SKILL energy hyper', cmd('energy', 'hyper')],
      ['calm down', 'Okay, okay. SKILL energy calm', cmd('energy', 'calm')],
      ['do a roll', 'Rolling! SKILL roll', cmd('action', 'roll')],
      ['do a flip', 'SKILL flip', cmd('action', 'backflip')],
      ['come right up to the camera', 'SKILL to_me', cmd('action', 'nearest')],
      ['go way back', 'SKILL way_back', cmd('action', 'farthest')],
      ['run in a circle', 'SKILL circle', cmd('action', 'circle')],
    ];
    const t = setup(FOX, script.map((s) => s[1]));
    for (const [sentence, , want] of script) {
      await t.say(sentence);
      expect(t.moves.at(-1), sentence).toEqual(want);
      t.done();
    }
    expect(t.moves).toHaveLength(script.length);
  });

  it('the fox asked to fly by a brain that tries an air row anyway: nothing is sent, and it is told why once', async () => {
    const t = setup(FOX, ['Taking off! SKILL take_off', 'Sorry, I run instead. SKILL improvise go_edge left, flip']);
    await t.say('fly up there');
    expect(t.moves).toEqual([]);
    await t.say('well?');
    const turn = t.sent[1]!.full;
    expect(turn.slice(turn.indexOf(`<${BODY_STATE_TAG}>`), turn.indexOf(`</${BODY_STATE_TAG}>`))).toContain('take_off: this body does not fly');
    // Its second try is built from what it can do: the run to the wall, then the flip when it has arrived.
    expect(t.moves).toEqual([cmd('place', 'left_edge')]);
    t.done();
    expect(t.moves.at(-1)).toEqual(cmd('action', 'backflip'));
  });

  it('how fast: an energy as the last word of a movement row sets the mood first, then the move goes', async () => {
    const t = setup(D3, ['On it! SKILL go_edge left hyper', 'SKILL to_me calm stay', 'SKILL go_edge calm', 'SKILL energy calm']);
    await t.say('run to the left edge, fast');
    expect(t.moves).toEqual([cmd('energy', 'hyper')]);
    t.done(); // the renderer took the mood: the move goes at once, with no wait for a hold
    expect(t.moves).toEqual([cmd('energy', 'hyper'), cmd('place', 'left_edge')]);
    t.done();
    await t.say('come to me slowly and stay');
    t.done();
    expect(t.moves.slice(2)).toEqual([cmd('energy', 'calm'), { ...cmd('action', 'nearest'), stay: true }]);
    // A row's own one-word argument is never read as a mood, and the energy row is unchanged.
    await t.say('go to the edge');
    expect(t.moves).toHaveLength(4);
    expect(t.body.stateBlock()).toContain('go_edge: it takes one of: left, right');
    await t.say('calm down');
    expect(t.moves.at(-1)).toEqual(cmd('energy', 'calm'));
  });
});

describe('a companion swap', () => {
  it('re-sends the body\'s part of the brief alone: who it is and its chapter, never the rules again', async () => {
    const t = setup(FOX, ['Hi.', 'Whoa, wings.', 'Still here.']);
    await t.say('hello');
    const rules = 'Nakama runs a row the same way every time';
    expect(t.sent[0]!.full).toContain(rules);
    // The streamer picks the dragon: the renderer exports the new body's registry.
    t.body.ingest({ kind: 'moveRegistry', registry: { v: 1, ...D3 } });
    await t.say('you look different');
    const brief = t.sent[1]!.brief!;
    expect(brief).toContain(`${BLOCK_UPDATE}: the first part of the self brief`);
    expect(brief).toContain('take_off: takes off and hovers in the air');
    expect(brief).toContain('You can fly');
    expect(brief).not.toContain(rules);
    expect(brief).not.toContain('second part of the self brief');
    // And once it holds the new body, nothing of the brief rides the next turn.
    await t.say('okay');
    expect(t.sent[2]!.brief).not.toContain('self brief');
    expect(t.sent[2]!.brief).not.toContain('take_off');
  });
});
