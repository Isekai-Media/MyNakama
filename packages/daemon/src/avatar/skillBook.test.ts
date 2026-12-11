/**
 * The skill book (`@nakama/contracts/skillBook`): one versioned table, one line shape,
 * one resolver. Proven here: the book itself, the brief's table, and a scripted transcript at the conversation service
 * (the streamer's sentence in, a scripted brain's reply, the exact command the renderer is sent).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import {
  SKILL_BOOK, SKILL_BOOK_V, SKILL_CHAPTERS, SOON, openRows, resolveSkill, skillLines, takeSkill, withChapter, type SkillWorld,
} from '@nakama/contracts/skillBook';
import type { MoveRegistry } from '@nakama/contracts/body';
import { ConversationService } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { BODY_STATE_TAG, CompanionBody, SKILL_BOOK_TAG, STEPS_MAX_WAIT_MS } from './body.js';
import { inertCommandWords } from '../cli/pty/inject.js';

/** What the new engine's stage exports for the fox on the OBS stage (ui `stageHost.placesV2.test.ts`). */
const FOX: MoveRegistry = {
  actions: [{ name: 'sit', does: 'sit: a posture it settles into and stays in a while' }, { name: 'spin', does: 'spin: a move it plays once, where it stands' }, { name: 'hide', does: 'goes off screen on purpose and stays out until told to come back' }],
  places: ['left_edge', 'left', 'centre', 'right', 'right_edge'].map((name) => ({ name, is: `the ${name.replace('_', ' ')} of the floor`, holds: 'lands' as const })),
  energies: [{ name: 'calm', is: 'settled and slow' }, { name: 'lively', is: 'awake and playful' }],
  words: [{ name: 'stay', is: 'holds where it was sent until another command' }],
  body: { walk: true, fly: false, hover: false, land: false },
  scene: [{ name: 'floor', kind: 'floor', lands: true }, { name: 'left_wall', kind: 'wall', lands: false, is: 'the left border of the stream picture' }, { name: 'right_wall', kind: 'wall', lands: false, is: 'the right border of the stream picture' }],
};
const world: SkillWorld = { registry: FOX };
const line = (text: string) => takeSkill(text).line!;

describe('the book', () => {
  it('is version 1: every row in a chapter, named once, in chapter order, with its version and status', () => {
    expect(SKILL_BOOK.v).toBe(SKILL_BOOK_V);
    // Named once: as many names as rows. The count itself is a tripwire for a row added unseen.
    expect(new Set(SKILL_BOOK.rows.map((r) => r.name)).size).toBe(SKILL_BOOK.rows.length);
    expect(SKILL_BOOK.rows).toHaveLength(79); // 79 rows, added over time: `step_side`, a little to the left or right (79); `go_middle`, `go_facecam` and `go_spot`, with `go_up` and `go_corner` turned live (78); `notes_learn`, the streamer's spoken ask to learn from the stream (75); `update_note` and `delete_note`, the Brain's notebook changes behind the spoken yes (74); `notes_confirm`, the streamer's spoken yes to a folder change (72); `notes_job`, the Brain's hand-over to its Data Scientist (71); `range` (70); the helpers chapter's `chat_helper`, `data_helper` and `streamer_only` (69); `distance` (66).
    const chapters = SKILL_CHAPTERS.map((c) => c.id as string);
    expect(SKILL_BOOK.rows.map((r) => chapters.indexOf(r.chapter))).toEqual(SKILL_BOOK.rows.map((r) => chapters.indexOf(r.chapter)).sort((a, b) => a - b));
    for (const r of SKILL_BOOK.rows) {
      const chapter = SKILL_CHAPTERS.find((c) => c.id === r.chapter)!;
      expect(chapter).toBeDefined();
      // A chapter of a later version holds only rows of a later version, and a row that is not in this build resolves to nothing.
      if (chapter.status === 'coming-soon') expect(r.status).toBe('coming-soon');
      expect(r.since).toBeGreaterThanOrEqual(chapter.since);
      expect(r.status === 'available').toBe(r.since === 1);
      expect('later' in r.target).toBe(r.status === 'coming-soon');
    }
    expect(SKILL_CHAPTERS.filter((c) => c.status === 'available').every((c) => c.since === 1)).toBe(true);
    expect(SKILL_CHAPTERS.filter((c) => c.status === 'coming-soon').map((c) => [c.id, c.since])).toEqual([['desktop', 2], ['polls', 2], ['redemptions', 2], ['engagement', 2], ['plugins', 3], ['effects', 3]]);
    // A row of a later version inside a chapter of this build: named, greyed, never run.
    expect(SKILL_BOOK.rows.filter((r) => r.status === 'coming-soon' && r.since === 2 && ['obs', 'memory', 'etiquette'].includes(r.chapter)).map((r) => r.name)).toEqual(['watch_game', 'plan_project', 'wake_word', 'quiet']);
  });

  it('the version gate: a coming-soon row never resolves, improvise never reaches it, and a seat that joined cannot open it', () => {
    const eager: SkillWorld = { registry: FOX, seats: { desktop: ['desktop_mode'], obs: ['switch', 'brb', 'mark', 'look', 'watch_game'], etiquette: ['quiet'] } };
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL desktop_mode'))).toEqual({ ok: false, row: 'desktop_mode', why: SOON });
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL improvise center, desktop_mode'))).toMatchObject({ ok: false, why: "step 'desktop_mode' is not a movement or actions row" });
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL improvise brb'))).toMatchObject({ ok: false });
    expect(openRows(SKILL_BOOK, eager).filter((o) => o.row.status === 'coming-soon').every((o) => !o.open && o.why === SOON)).toBe(true);
    // A row of this build opens the moment its seat answers it, and one the companion does by itself takes no line.
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL watch_game'))).toEqual({ ok: false, row: 'watch_game', why: SOON });
    // Looking at the scene is a read: it runs straight away and its answer comes back.
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL look'))).toEqual({ ok: true, row: 'look', act: { kind: 'seat', seat: 'obs', call: 'look', words: '', answers: true } });
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL quiet'))).toEqual({ ok: false, row: 'quiet', why: SOON });
    // A row that controls the scene carries "asks first" to whoever runs it; one that only marks a moment does not.
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL brb'))).toEqual({ ok: true, row: 'brb', act: { kind: 'seat', seat: 'obs', call: 'brb', words: '', answers: false, confirm: true } });
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL mark'))).toEqual({ ok: true, row: 'mark', act: { kind: 'seat', seat: 'obs', call: 'mark', words: '', answers: false } });
    expect(skillLines(SKILL_BOOK, eager)).toContain('brb (asks first): switches OBS to the be-right-back scene');
    expect(resolveSkill(SKILL_BOOK, world, line('SKILL brb'))).toMatchObject({ ok: false, why: 'nothing answers it right now' });
    expect(resolveSkill(SKILL_BOOK, eager, line('SKILL speak'))).toMatchObject({ ok: false, why: 'it happens by itself: no line asks for it' });
    expect(skillLines(SKILL_BOOK, eager).some((l) => l.startsWith('speak'))).toBe(false);
    expect(SKILL_BOOK.rows.filter((r) => r.confirm).map((r) => r.name)).toEqual(['switch_scene', 'brb', 'back', 'show_source', 'hide_source', 'stream_start', 'stream_stop', 'remember', 'update_note', 'delete_note', 'hide_chatter', 'show_chatter']);
    // Every row that asks first is a call on a seat: a move of the body never needs a yes, a read never does.
    expect(SKILL_BOOK.rows.filter((r) => r.confirm).every((r) => 'seat' in r.target)).toBe(true);
  });

  it('the line is read only at the end of a reply, with or without an argument, a closing stop, or code ticks', () => {
    expect(takeSkill('On my way.\nSKILL go_edge left')).toEqual({ text: 'On my way.', line: { row: 'go_edge', arg: 'left' } });
    expect(takeSkill('Sure. SKILL center.')).toEqual({ text: 'Sure.', line: { row: 'center', arg: '' } });
    expect(takeSkill('`SKILL go_side right stay`')).toEqual({ text: '', line: { row: 'go_side', arg: 'right stay' } });
    expect(takeSkill('I would write SKILL center if you asked.').line).toBeNull();
    expect(takeSkill('That takes skill and practice').line).toBeNull();
    expect(takeSkill('Ok.\nSKILL Go-Edge left')).toEqual({ text: 'Ok.', line: null, refused: 'not a name' });
  });

  it('a row resolves the same way every time: the wall, the side, the middle, a listed name, with stay', () => {
    const move = (text: string) => { const r = resolveSkill(SKILL_BOOK, world, line(text)); return r.ok && r.act.kind === 'move' ? r.act.request : r; };
    expect(move('SKILL go_edge left')).toEqual({ field: 'place', name: 'left_edge' });
    expect(move('SKILL go_edge right')).toEqual({ field: 'place', name: 'right_edge' });
    expect(move('SKILL go_side right')).toEqual({ field: 'place', name: 'right' });
    expect(move('SKILL center')).toEqual({ field: 'place', name: 'centre' });
    expect(move('SKILL play spin')).toEqual({ field: 'action', name: 'spin' });
    expect(move('SKILL hide')).toEqual({ field: 'action', name: 'hide' });
    expect(move('SKILL energy calm')).toEqual({ field: 'energy', name: 'calm' });
    expect(move('SKILL go_edge left stay')).toEqual({ field: 'place', name: 'left_edge', stay: true });
    for (let i = 0; i < 3; i++) expect(move('SKILL go_edge left')).toEqual({ field: 'place', name: 'left_edge' });
  });

  it('a wrong argument, an unknown row and a closed row are refused with a plain reason, never guessed', () => {
    const why = (text: string) => { const r = resolveSkill(SKILL_BOOK, world, line(text)); return r.ok ? r : r.why; };
    expect(why('SKILL go_edge up')).toBe('it takes one of: left, right');
    expect(why('SKILL go_edge')).toBe('it takes one of: left, right');
    expect(why('SKILL center now')).toBe('it takes no argument');
    expect(why('SKILL moonwalk')).toBe('no such row');
    // A fixed row covers hide: play lists the rest, and a covered name is answered by its row (B2 wake book).
    expect(why('SKILL play hide')).toEqual({ ok: true, row: 'play', act: { kind: 'move', request: { field: 'action', name: 'hide' } } });
    expect(why('SKILL play moonwalk')).toBe('it takes one of: sit, spin');
    expect(why('SKILL come_closer')).toBe('this body cannot do it here'); // this stage offers no depth step
    expect(why('SKILL go_place perch')).toBe('this body lists none');
    expect(why('SKILL recall earlier')).toBe('nothing answers it right now'); // no data seat has joined
    expect(resolveSkill(SKILL_BOOK, { registry: null }, line('SKILL center'))).toEqual({ ok: false, row: 'center', why: 'the body is not connected' });
  });

  it('red (the walk of 2026-11-20): a perch the stage report names is reached by one row, whose words carry "jump onto", "sit on" and "go to the perch"', () => {
    // The log: the scene said "camera: perch", the book had no row to it, and the brain improvised a jump and a sit in place.
    const perched: MoveRegistry = {
      ...FOX,
      places: [...FOX.places, { name: 'camera', is: 'the top of that OBS source: it jumps up on to it and sits', holds: 'lands' }],
      scene: [...FOX.scene!, { name: 'camera', kind: 'perch', lands: true, is: 'an OBS source it can jump up on to and sit on top of (right third, bottom)' }],
    };
    const w: SkillWorld = { registry: perched };
    const row = SKILL_BOOK.rows.find((r) => r.name === 'go_perch')!;
    for (const words of ['jumps onto', 'sits on', 'goes to the perch']) expect(row.does).toContain(words);
    expect(skillLines(SKILL_BOOK, w)).toContain(`go_perch NAME: ${row.does}`);
    expect(resolveSkill(SKILL_BOOK, w, line('SKILL go_perch camera'))).toEqual({ ok: true, row: 'go_perch', act: { kind: 'move', request: { field: 'place', name: 'camera' } } });
    expect(resolveSkill(SKILL_BOOK, w, line('SKILL go_perch'))).toEqual({ ok: true, row: 'go_perch', act: { kind: 'move', request: { field: 'place', name: 'camera' } } }); // the one perch
    expect(resolveSkill(SKILL_BOOK, w, line('SKILL go_place camera'))).toMatchObject({ ok: false }); // one road to a top
    expect(resolveSkill(SKILL_BOOK, world, line('SKILL go_perch'))).toEqual({ ok: false, row: 'go_perch', why: 'there is no perch it can reach in the scene now' });
  });

  it('improvise is one to three movement or actions rows, in order; nothing else can ride it', () => {
    const r = resolveSkill(SKILL_BOOK, world, line('SKILL improvise go_edge left, play spin, center'));
    expect(r).toEqual({ ok: true, row: 'improvise', act: { kind: 'steps', steps: [{ field: 'place', name: 'left_edge' }, { field: 'action', name: 'spin' }, { field: 'place', name: 'centre' }] } });
    const why = (text: string) => { const x = resolveSkill(SKILL_BOOK, world, line(text)); return x.ok ? x : x.why; };
    expect(why('SKILL improvise center, center, center, center')).toBe('it takes one to 3 steps');
    // `energy` is an actions row, so a step may set the mood (B2 wake book): the body takes it as the mood form's first step.
    expect(why('SKILL improvise energy calm')).toEqual({ ok: true, row: 'improvise', act: { kind: 'steps', steps: [{ field: 'energy', name: 'calm' }] } });
    expect(why('SKILL improvise energy sleepy')).toBe("step 'energy': it takes one of: calm, lively");
    expect(why('SKILL improvise recall earlier')).toBe("step 'recall' is not a movement or actions row");
    expect(why('SKILL improvise go_edge up')).toBe("step 'go_edge': it takes one of: left, right");
  });

  describe('the wake orders reach the body (B2 wake book): a name a fixed row covers is answered by that row', () => {
    // A flying body asleep: `stand` is listed, and `land`'s `first: ['land', 'stand']` covers it, so `play` does not print it.
    const DRAGON: MoveRegistry = {
      actions: [{ name: 'sleep', does: 'sleeps' }, { name: 'stand', does: 'stands up' }, { name: 'sit', does: 'sits' }, { name: 'hover', does: 'hovers' }],
      places: [{ name: 'centre', is: 'the middle of the floor', holds: 'lands' }],
      energies: [{ name: 'idle', is: 'still' }, { name: 'calm', is: 'settled' }, { name: 'lively', is: 'playful' }],
      body: { walk: true, fly: true, hover: true, land: true },
    };
    const dragon: SkillWorld = { registry: DRAGON };
    const wake = { kind: 'move', request: { field: 'action', name: 'stand' } };

    it('play stand is taken as land\'s act; the printed choices stay the uncovered names', () => {
      expect(resolveSkill(SKILL_BOOK, dragon, line('SKILL play stand'))).toEqual({ ok: true, row: 'play', act: wake });
      expect(resolveSkill(SKILL_BOOK, dragon, line('SKILL land'))).toEqual({ ok: true, row: 'land', act: wake });
      // A body that names the move `land` is answered with `land`, the row's own first name, never a second road.
      const named: SkillWorld = { registry: { ...DRAGON, actions: [...DRAGON.actions, { name: 'land', does: 'lands' }] } };
      expect(resolveSkill(SKILL_BOOK, named, line('SKILL play stand'))).toEqual({ ok: true, row: 'play', act: { kind: 'move', request: { field: 'action', name: 'land' } } });
      expect(openRows(SKILL_BOOK, dragon).find((o) => o.row.name === 'play')).toMatchObject({ open: true, choices: ['sleep', 'sit'] });
      expect(resolveSkill(SKILL_BOOK, dragon, line('SKILL play sleep'))).toEqual({ ok: true, row: 'play', act: { kind: 'move', request: { field: 'action', name: 'sleep' } } });
      expect(resolveSkill(SKILL_BOOK, dragon, line('SKILL play dance'))).toEqual({ ok: false, row: 'play', why: 'it takes one of: sleep, sit' });
    });

    it('the covering row keeps its own gate: a body that does not fly is not taken off the ground through play', () => {
      const ground: SkillWorld = { registry: { ...DRAGON, body: { walk: true, fly: false, hover: false, land: false } } };
      expect(resolveSkill(SKILL_BOOK, ground, line('SKILL play hover'))).toEqual({ ok: false, row: 'play', why: "it is the 'take_off' row: this body does not fly" });
      expect(resolveSkill(SKILL_BOOK, ground, line('SKILL play stand'))).toEqual({ ok: false, row: 'play', why: "it is the 'land' row: this body does not fly" });
    });

    it('improvise energy calm, play stand is taken: the mood, then the wake', () => {
      expect(resolveSkill(SKILL_BOOK, dragon, line('SKILL improvise energy calm, play stand'))).toEqual({
        ok: true, row: 'improvise', act: { kind: 'steps', steps: [{ field: 'energy', name: 'calm' }, { field: 'action', name: 'stand' }] },
      });
      expect(resolveSkill(SKILL_BOOK, dragon, line('SKILL land calm'))).toEqual({
        ok: true, row: 'land', act: { kind: 'steps', steps: [{ field: 'energy', name: 'calm' }, { field: 'action', name: 'stand' }] },
      });
    });
  });

  describe('improvise takes a range step: the range first, then the moves', () => {
    // The capture of movement-phrasing on ccf68673: "come down and walk" was written `improvise range ground, land, play walk`.
    const WALKER_DRAGON: MoveRegistry = {
      actions: [{ name: 'sleep', does: 'sleeps' }, { name: 'stand', does: 'stands up' }, { name: 'walk', does: 'walks about' }, { name: 'hover', does: 'hovers' }],
      places: [{ name: 'centre', is: 'the middle of the floor', holds: 'lands' }],
      energies: [{ name: 'calm', is: 'settled' }, { name: 'lively', is: 'playful' }],
      body: { walk: true, fly: true, hover: true, land: true },
    };
    const flies: SkillWorld = { registry: WALKER_DRAGON, seats: { settings: ['range'] } };
    const rangeAct = (words: string) => ({ kind: 'seat', seat: 'settings', call: 'range', words, answers: true });

    it('improvise range ground, land, play walk resolves: the range call, then land, then walk', () => {
      expect(resolveSkill(SKILL_BOOK, flies, line('SKILL improvise range ground, land, play walk'))).toEqual({
        ok: true, row: 'improvise', act: { kind: 'steps', seat: rangeAct('ground'), steps: [{ field: 'action', name: 'stand' }, { field: 'action', name: 'walk' }] },
      });
      // The core-ccf68673 shape: the range alone with an energy step, and a range word the Brain wrote in capitals.
      expect(resolveSkill(SKILL_BOOK, flies, line('SKILL improvise range Everywhere, energy calm'))).toMatchObject({ ok: true, act: { seat: rangeAct('everywhere'), steps: [{ field: 'energy', name: 'calm' }] } });
    });

    it('a range word the row refuses still refuses, and so does the whole line', () => {
      const why = (text: string) => { const r = resolveSkill(SKILL_BOOK, flies, line(text)); return r.ok ? r : r.why; };
      expect(why('SKILL improvise range sideways, land')).toBe("step 'range': it takes one of everywhere, ground, air");
      expect(why('SKILL improvise range, land')).toBe("step 'range': it needs a few words");
      expect(why('SKILL improvise range ground air, land')).toBe("step 'range': it takes one of everywhere, ground, air");
    });

    it('the range row keeps its own gates: a body that does not fly, and no settings seat, refuse it in improvise too', () => {
      const ground: SkillWorld = { registry: { ...WALKER_DRAGON, body: { walk: true, fly: false, hover: false, land: false } }, seats: { settings: ['range'] } };
      expect(resolveSkill(SKILL_BOOK, ground, line('SKILL improvise range ground, play walk'))).toEqual({ ok: false, row: 'improvise', why: "step 'range': this body does not fly" });
      const unseated: SkillWorld = { registry: WALKER_DRAGON };
      expect(resolveSkill(SKILL_BOOK, unseated, line('SKILL improvise range ground, play walk'))).toEqual({ ok: false, row: 'improvise', why: "step 'range': nothing answers it right now" });
    });

    it('one range step, written first: it sets where the moves may go, so it never comes after one', () => {
      expect(resolveSkill(SKILL_BOOK, flies, line('SKILL improvise land, range ground'))).toEqual({ ok: false, row: 'improvise', why: "step 'range' comes first: it sets where the moves after it may go" });
      expect(resolveSkill(SKILL_BOOK, flies, line('SKILL improvise range ground, range air'))).toMatchObject({ ok: false, why: "step 'range' comes first: it sets where the moves after it may go" });
      // Every other seat row still cannot ride improvise.
      expect(resolveSkill(SKILL_BOOK, { ...flies, seats: { settings: ['range'], data: ['recall'] } }, line('SKILL improvise recall earlier, land'))).toMatchObject({ ok: false, why: "step 'recall' is not a movement or actions row" });
    });
  });

  it('a seat row opens when its seat takes the call, and resolves to that one call', () => {
    const seated: SkillWorld = { registry: FOX, seats: { data: ['recall', 'question'], chat: ['question'] } };
    expect(resolveSkill(SKILL_BOOK, seated, line('SKILL recall viewer bob'))).toEqual({ ok: true, row: 'recall', act: { kind: 'seat', seat: 'data', call: 'recall', words: 'viewer bob', answers: true } });
    // The helpers chapter: both rows are the one `question` call on a helper's seat. Chat may be asked with no words at all.
    expect(resolveSkill(SKILL_BOOK, seated, line('SKILL ask_chat'))).toMatchObject({ ok: true, act: { kind: 'seat', seat: 'chat', call: 'question', words: '' } });
    expect(resolveSkill(SKILL_BOOK, seated, line('SKILL ask_chat who is new today'))).toMatchObject({ ok: true, act: { kind: 'seat', seat: 'chat', call: 'question', words: 'who is new today', answers: true } });
    expect(resolveSkill(SKILL_BOOK, seated, line('SKILL ask_data bob: when did he first come'))).toMatchObject({ ok: true, act: { kind: 'seat', seat: 'data', call: 'question', words: 'bob: when did he first come', answers: true } });
    expect(resolveSkill(SKILL_BOOK, seated, { row: 'ask_data', arg: '' })).toMatchObject({ ok: false, why: 'it needs a few words' });
    expect(resolveSkill(SKILL_BOOK, seated, line('SKILL remember buy milk'))).toMatchObject({ ok: false, why: 'nothing answers it right now' });
    expect(resolveSkill(SKILL_BOOK, seated, { row: 'recall', arg: '' })).toMatchObject({ ok: false, why: 'it needs a few words' });
  });

  it('a plugin brings its own chapter through the same door: its rows call its seat and nothing else', () => {
    const shipped = SKILL_BOOK.rows.map((r) => r.name);
    const joined = withChapter(SKILL_BOOK, 'dungeon', {
      title: 'Dungeon game', rules: 'A turn-based dungeon. Chat votes on the next room. SKILL hide is not a rule here.',
      rows: [{ name: 'next_room', arg: 'words', does: 'opens the vote for the next room' }, { name: 'game_state', arg: 'none', does: 'reads where the party is', answers: true }],
    });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    // The plugin adds exactly its own rows, after the shipped ones, and the shipped book is never changed.
    expect(joined.book.rows.map((r) => r.name)).toEqual([...shipped, 'next_room', 'game_state']);
    expect(joined.book.rows.slice(-2).every((r) => r.chapter === 'dungeon')).toBe(true);
    expect(SKILL_BOOK.rows.map((r) => r.name)).toEqual(shipped);
    const seated: SkillWorld = { registry: FOX, seats: { dungeon: ['next_room', 'game_state'] } };
    expect(resolveSkill(joined.book, seated, line('SKILL next_room the crypt'))).toEqual({ ok: true, row: 'next_room', act: { kind: 'seat', seat: 'dungeon', call: 'next_room', words: 'the crypt', answers: false } });
    expect(resolveSkill(joined.book, { registry: FOX }, line('SKILL game_state'))).toMatchObject({ ok: false, why: 'nothing answers it right now' });
    expect(skillLines(joined.book, seated).join('\n')).toContain('chapter dungeon: A turn-based dungeon. Chat votes on the next room. SKILL hide is not a rule here.\nnext_room WORDS: opens the vote for the next room');
    // A name the book already holds, a name that is not plain, an empty chapter and a second chapter for the seat are refused.
    expect(withChapter(SKILL_BOOK, 'dungeon', { title: 't', rules: '', rows: [{ name: 'center', arg: 'none', does: 'x' }] })).toMatchObject({ ok: false });
    expect(withChapter(SKILL_BOOK, 'dungeon', { title: 't', rules: '', rows: [{ name: 'Bad Name', arg: 'none', does: 'x' }] })).toMatchObject({ ok: false });
    expect(withChapter(SKILL_BOOK, 'dungeon', { title: 't', rules: '', rows: [] })).toMatchObject({ ok: false });
    expect(withChapter(joined.book, 'dungeon', { title: 't', rules: '', rows: [{ name: 'other', arg: 'none', does: 'x' }] })).toMatchObject({ ok: false });
    expect(withChapter(SKILL_BOOK, 'movement', { title: 't', rules: '', rows: [{ name: 'other', arg: 'none', does: 'x' }] })).toMatchObject({ ok: false });
  });

  it('the capabilities view is the same rows: open with their choices, or closed with the reason', () => {
    const rows = openRows(SKILL_BOOK, world);
    expect(rows.find((o) => o.row.name === 'go_edge')).toMatchObject({ open: true, choices: ['left', 'right'] });
    expect(rows.find((o) => o.row.name === 'come_closer')).toMatchObject({ open: false, why: 'this body cannot do it here' });
    expect(rows.filter((o) => o.open).map((o) => o.row.name)).toEqual(['go_edge', 'go_side', 'center', 'hide', 'play', 'energy', 'speak', 'chat_helper', 'data_helper', 'streamer_only', 'answer_mention', 'react_alert', 'streamer_first', 'always_listening', 'improvise']);
  });
});

interface Sent { role: string; prompt: SessionPrompt }
function fakePool(results: TurnResult[]) {
  const sent: Sent[] = [];
  const pool = {
    submit: (role: string, prompt: SessionPrompt, opts?: { onInputConfirmed?: () => void }) => {
      sent.push({ role, prompt });
      opts?.onInputConfirmed?.();
      return Promise.resolve(results[sent.length - 1] ?? { ok: false, error: 'no more turns', ms: 0 });
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  return { pool, sent };
}

function setup(replies: string[]) {
  const f = fakePool(replies.map((reply) => ({ ok: true, reply, ms: 5 })));
  const moves: unknown[] = [], spoken: string[] = [];
  let now = 0;
  const body = new CompanionBody({ send: (cmd) => moves.push(cmd), now: () => now });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, ...FOX } });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const svc = new ConversationService({ pool: f.pool, speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => false, body });
  const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
  return { ...f, svc, body, moves, spoken, say, tick: (ms: number) => { now += ms; } };
}

beforeEach(() => { vi.useFakeTimers(); for (const fn of Object.values(log)) fn.mockClear(); });
afterEach(() => vi.useRealTimers());

describe('the brief teaches the book', () => {
  it('lists the open rows in one fence, by chapter, names the walls, and offers improvise', () => {
    const { body } = setup([]);
    const page = body.page();
    const table = page.slice(page.indexOf(`<${SKILL_BOOK_TAG}>\n`) + SKILL_BOOK_TAG.length + 3, page.indexOf(`\n</${SKILL_BOOK_TAG}>`)).split('\n');
    expect(table).toEqual([
      'chapter movement',
      'go_edge left|right: goes all the way to the left or right wall of the picture',
      'go_side left|right: goes to the middle of the left or right third of the floor',
      'center: goes to the middle of the floor',
      'hide: goes off screen on purpose, until told to come back',
      'chapter actions',
      'play NAME: plays one action of the body_moves block',
      'energy NAME: sets the mood, which lasts until it is changed',
      'chapter custom',
      'improvise ROW, ROW, ROW: plays one to 3 movement or actions rows in order, separated by commas, for anything no row names',
      'coming in a later version: desktop mode; polls and predictions; channel point redemptions; quiet chat engagement; game plugins; alert tiers and auras; watch_game; plan_project; wake_word; quiet',
    ]);
    expect(page).toContain('say it is coming later, never improvise it');
    expect(page).toContain('scene left_wall: wall, cannot be stood on; the left border of the stream picture');
    expect(page).toContain('your left wall and your right wall');
    expect(page).toContain('never say you cannot');
    expect(page).toContain('skill book (version 1)');
    expect(page).not.toContain('MOVE action');
    expect(page.length).toBeLessThanOrEqual(4_700);
  });
});

describe('a scripted transcript: the streamer speaks, the brain picks a row, the renderer is sent one exact command', () => {
  it('"go to the left edge", "go to the right edge", "go to the middle", "sit down"', async () => {
    const t = setup(['On my way. SKILL go_edge left', 'Crossing over.\nSKILL go_edge right', 'SKILL center', 'Sitting. SKILL play sit']);
    const script = ['go to the left edge of the screen', 'now the right edge', 'come back to the middle', 'sit down'];
    for (const sentence of script) await t.say(sentence);
    expect(t.moves).toEqual([
      { v: 1, cmd: 'move', place: 'left_edge' }, { v: 1, cmd: 'move', place: 'right_edge' }, { v: 1, cmd: 'move', place: 'centre' }, { v: 1, cmd: 'move', action: 'sit' },
    ]);
    expect(t.spoken).toEqual(['On my way.', 'Crossing over.', 'Sitting.']); // the line is never spoken
  });

  it('the old move line is the same request spelled the old way', async () => {
    const t = setup(['Going.\nMOVE place left_edge']);
    await t.say('left edge please');
    expect(t.moves).toEqual([{ v: 1, cmd: 'move', place: 'left_edge' }]);
  });

  it('improvise: each step is sent when the renderer says the one before is done; a refusal ends the run', async () => {
    const t = setup(['Improvising that. SKILL improvise go_edge left, play spin, center']);
    await t.say('do a lap and a flip');
    expect(t.moves).toEqual([{ v: 1, cmd: 'move', place: 'left_edge' }]);
    t.body.ingest({ kind: 'moveAnswer', field: 'place', name: 'left_edge', outcome: 'accepted', reason: 'walks to the left edge', state: 'centre, going to left_edge, lively' });
    t.body.ingest({ kind: 'bodyState', line: 'centre, going to left_edge, lively', hold: null, energy: 'lively' });
    expect(t.moves).toHaveLength(1); // still on its way
    t.body.ingest({ kind: 'bodyState', line: 'left_edge, stand, holding until told, lively', hold: 'until told', energy: 'lively' });
    expect(t.moves.at(-1)).toEqual({ v: 1, cmd: 'move', action: 'spin' });
    t.body.ingest({ kind: 'moveAnswer', field: 'action', name: 'spin', outcome: 'refused', reason: 'over the cap', state: 'left_edge, stand, lively' });
    t.body.ingest({ kind: 'bodyState', line: 'left_edge, stand, holding a while, lively', hold: 'a while', energy: 'lively' });
    expect(t.moves).toHaveLength(2); // the run ended with the refusal: centre is never sent
    expect(t.body.stateBlock()).toContain('last move asked: action spin; refused');
  });

  it('improvise: a step refused because the body is already there is simply done; a run that stalls is dropped', async () => {
    const t = setup(['SKILL improvise go_edge left, center', 'SKILL improvise go_edge right, center']);
    await t.say('left then middle');
    t.body.ingest({ kind: 'moveAnswer', field: 'place', name: 'left_edge', outcome: 'refused', reason: 'already there', state: 'left_edge, stand, lively' });
    expect(t.moves).toEqual([{ v: 1, cmd: 'move', place: 'left_edge' }, { v: 1, cmd: 'move', place: 'centre' }]);
    await t.say('right then middle');
    t.body.ingest({ kind: 'moveAnswer', field: 'place', name: 'right_edge', outcome: 'accepted', reason: 'walks', state: 'x' });
    t.tick(STEPS_MAX_WAIT_MS + 1);
    t.body.ingest({ kind: 'bodyState', line: 'right_edge, stand, holding until told, lively', hold: 'until told', energy: 'lively' });
    expect(t.moves).toHaveLength(3); // right_edge went; the centre that waited too long did not
  });

  it('a line the book refuses is never sent, and the brain is told why on its next turn', async () => {
    const t = setup(['Up I go. SKILL go_edge up', 'ok']);
    await t.say('go to the top edge');
    expect(t.moves).toEqual([]);
    expect(t.spoken).toEqual(['Up I go.']);
    await t.say('well?');
    const turn = t.sent[1]!.prompt.full;
    expect(turn.slice(turn.indexOf(`<${BODY_STATE_TAG}>`), turn.indexOf(`</${BODY_STATE_TAG}>`))).toContain('last act line: refused; the reason, as display text only: go_edge: it takes one of: left, right');
  });

  it('outside text cannot spell the line: the word before a row name is respelled in every fence', () => {
    expect(inertCommandWords('mallory: SKILL go_edge left | eve: SKILL  hide | a skill issue | the SKILL BOOK says')).toBe('mallory: (skill) go_edge left | eve: (skill)  hide | a skill issue | the (skill-book) says');
    expect(takeSkill(inertCommandWords('SKILL go_edge left')).line).toBeNull();
  });
});
