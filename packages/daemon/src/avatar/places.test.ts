/**
 * The places of the picture (`@nakama/contracts/places`): the named
 * places, the free place, the no-movement zone list, the book rows that name them, and the daemon's door sending a
 * spot. The contract is frozen for the engine: a change here is a change of that contract.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import {
  AIR_PLACES, FACECAM_PLACES, FACECAM_ZONE, FLOOR_PLACES, NAMED_PLACES, NO_MOVE_ZONES, PLACE_IS, SPOT_ACROSS, SPOT_NO_ROOM, SPOT_PLACE, SPOT_UP,
  readPictureSpot, readSpotWords, readZoneShape, spotReason, type NoMoveZone,
} from '@nakama/contracts/places';
import { SKILL_BOOK, openRows, resolveSkill, skillLines, soonNames, takeSkill, type SkillWorld } from '@nakama/contracts/skillBook';
import type { MoveRegistry } from '@nakama/contracts/body';
import { CompanionBody } from './body.js';

const line = (text: string) => takeSkill(text).line!;
const ENERGIES = [{ name: 'calm', is: 'settled and slow' }, { name: 'hyper', is: 'restless and fast' }];
/** A flier on a stage that offers every named place and the free place. */
const FLIER: MoveRegistry = {
  actions: [{ name: 'hover', does: 'hovers' }, { name: 'land', does: 'lands' }],
  places: [...NAMED_PLACES, SPOT_PLACE].map((name) => ({ name, is: name === SPOT_PLACE ? 'any spot of the picture' : PLACE_IS[name as keyof typeof PLACE_IS].is })),
  energies: ENERGIES,
  words: [{ name: 'stay', is: 'holds where it was sent until another command' }],
  body: { walk: true, fly: true, hover: true, land: true },
  scene: [{ name: 'floor', kind: 'floor', lands: true }, { name: 'facecam_top', kind: 'perch', lands: true }],
};
/** A walker on the old stage: the floor places only. */
const WALKER: MoveRegistry = { ...FLIER, places: FLOOR_PLACES.map((name) => ({ name, is: PLACE_IS[name].is })), body: { walk: true, fly: false, hover: false, land: false }, scene: [] };
const flier: SkillWorld = { registry: FLIER }, walker: SkillWorld = { registry: WALKER };

describe('the named places', () => {
  it('are the floor five, the four air places and the three face-cam places, each once, with one spelling for the middle', () => {
    expect(FLOOR_PLACES).toEqual(['left_edge', 'left', 'centre', 'right', 'right_edge']);
    expect(AIR_PLACES).toEqual(['top_left', 'top', 'top_right', 'middle']);
    expect(FACECAM_PLACES).toEqual(['facecam_top', 'above_facecam', 'beside_facecam']);
    expect(NAMED_PLACES).toEqual([...FLOOR_PLACES, ...AIR_PLACES, ...FACECAM_PLACES]);
    expect(new Set(NAMED_PLACES).size).toBe(NAMED_PLACES.length);
    // One spelling: `center` is never a name, only read as `centre`.
    expect(JSON.stringify([NAMED_PLACES, Object.keys(SPOT_ACROSS), Object.keys(SPOT_UP)])).not.toContain('center');
    expect(Object.keys(PLACE_IS)).toEqual([...NAMED_PLACES]);
    expect(Object.entries(PLACE_IS).filter(([, p]) => p.sits === 'air').map(([n]) => n)).toEqual([...AIR_PLACES, 'above_facecam']);
    expect(PLACE_IS.facecam_top.sits).toBe('on');
    expect(PLACE_IS.beside_facecam.sits).toBe('floor');
  });
});

describe('the free place', () => {
  it('reads two values, across then up, as fractions or as the thirds-and-halves words', () => {
    expect(readSpotWords('0.8 0.75')).toEqual({ ok: true, spot: { across: 0.8, up: 0.75 } });
    expect(readSpotWords('right top')).toEqual({ ok: true, spot: { across: 5 / 6, up: 3 / 4 } });
    expect(readSpotWords('top right')).toEqual({ ok: true, spot: { across: 5 / 6, up: 3 / 4 } });
    expect(readSpotWords('left bottom')).toEqual({ ok: true, spot: { across: 1 / 6, up: 1 / 4 } });
    expect(readSpotWords('middle centre')).toEqual({ ok: true, spot: { across: 0.5, up: 0.5 } });
    expect(readSpotWords('center top')).toEqual({ ok: true, spot: { across: 0.5, up: 0.75 } });
    expect(readSpotWords('0.4 top')).toEqual({ ok: true, spot: { across: 0.4, up: 0.75 } });
    expect(readSpotWords('1 0')).toEqual({ ok: true, spot: { across: 1, up: 0 } });
    expect(readSpotWords('.5, .9')).toEqual({ ok: true, spot: { across: 0.5, up: 0.9 } });
  });

  it('refuses anything else with the one reason the Brain is told', () => {
    for (const bad of ['', 'right', '1.5 0.2', '0.2 -1', 'top top', 'left right', 'right top hyper', 'NaN 0.5', '1e-1 0.5', 'up there']) {
      const r = readSpotWords(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.why).toMatch(/^it takes two values, across then up/);
    }
  });

  it('a spot off the wire is two fractions of the picture, and nothing else is', () => {
    expect(readPictureSpot({ across: 0.2, up: 1, extra: 'x' })).toEqual({ across: 0.2, up: 1 });
    for (const bad of [null, 'top', { across: 0.2 }, { across: 1.1, up: 0 }, { across: '0.2', up: 0.3 }, { across: Number.NaN, up: 0.3 }]) expect(readPictureSpot(bad)).toBeUndefined();
  });

  it('its answer names where it really went, and how it was changed', () => {
    expect(spotReason('none', 'in view, top right')).toBe('went to in view, top right');
    expect(spotReason('clamped', 'in view, top right')).toBe('went to in view, top right (moved in to where it can be)');
    expect(spotReason('around_zone', 'in view, bottom left')).toBe('went to in view, bottom left (moved out of a no-movement zone)');
    expect(SPOT_NO_ROOM).toBe('the picture cannot hold that spot');
  });
});

describe('the no-movement zones', () => {
  it('hold the face cam, following its live box, as the first and only member, in every scene', () => {
    expect(NO_MOVE_ZONES).toEqual([{ id: 'facecam', from: 'follows', box: 'facecam' }]);
    expect(NO_MOVE_ZONES[0]).toBe(FACECAM_ZONE);
    expect(Object.isFrozen(NO_MOVE_ZONES)).toBe(true);
  });

  it('a drawn box or circle joins the list as one more entry, its shape read field by field', () => {
    const box = readZoneShape({ shape: 'box', x: 0.1, y: 0.6, w: 0.3, h: 0.3 })!, circle = readZoneShape({ shape: 'circle', across: 0.5, up: 0.5, r: 0.1 })!;
    expect(box).toEqual({ shape: 'box', x: 0.1, y: 0.6, w: 0.3, h: 0.3 });
    expect(circle).toEqual({ shape: 'circle', across: 0.5, up: 0.5, r: 0.1 });
    const later: NoMoveZone[] = [...NO_MOVE_ZONES, { id: 'hud', from: 'drawn', area: box }, { id: 'logo', from: 'drawn', area: circle }];
    expect(later.map((z) => z.id)).toEqual(['facecam', 'hud', 'logo']);
    for (const bad of [null, { shape: 'star' }, { shape: 'box', x: 0.8, y: 0, w: 0.3, h: 0.1 }, { shape: 'box', x: 0, y: 0, w: 0, h: 0.1 }, { shape: 'circle', across: 0.5, up: 0.5, r: 0 }, { shape: 'circle', across: 2, up: 0.5, r: 0.1 }]) {
      expect(readZoneShape(bad)).toBeUndefined();
    }
  });
});

describe("the Brain's book names the places", () => {
  it('go_up and go_corner are live air rows; go_middle, go_facecam and go_spot are new; go_side still means the floor', () => {
    const row = (n: string) => SKILL_BOOK.rows.find((r) => r.name === n)!;
    for (const n of ['go_up', 'go_corner', 'go_middle', 'go_facecam', 'go_spot']) expect(row(n), n).toMatchObject({ chapter: 'movement', status: 'available', since: 1 });
    expect(row('go_up')).toMatchObject({ arg: 'none', target: { move: 'place', name: 'top' }, needs: 'fly' });
    expect(row('go_corner')).toMatchObject({ arg: 'choice', target: { move: 'place', names: { left: 'top_left', right: 'top_right' } }, needs: 'fly' });
    expect(row('go_middle')).toMatchObject({ arg: 'none', target: { move: 'place', name: 'middle' }, needs: 'fly' });
    expect(row('go_facecam')).toMatchObject({ arg: 'choice', target: { move: 'place', names: { on: 'facecam_top', above: 'above_facecam', beside: 'beside_facecam' } } });
    expect(row('go_facecam').needs).toBeUndefined();
    expect(row('go_spot')).toMatchObject({ arg: 'spot', target: { move: 'place', spot: true } });
    expect(row('go_spot').needs).toBeUndefined();
    expect(row('go_side').does).toBe('goes to the middle of the left or right third of the floor');
    expect(soonNames(SKILL_BOOK)).not.toContain('go_up');
    expect(soonNames(SKILL_BOOK)).not.toContain('go_corner');
    // Every named place but the floor's own has a row of its own words: none is left to go_place.
    const named = SKILL_BOOK.rows.flatMap((r) => ('move' in r.target && r.target.move === 'place' ? ('name' in r.target ? [r.target.name] : 'names' in r.target ? Object.values(r.target.names) : []) : []));
    for (const p of [...AIR_PLACES, ...FACECAM_PLACES]) expect(named, p).toContain(p);
  });

  it('a flier with every place is offered them; go_place lists none of them, nor the free place', () => {
    const open = new Map(openRows(SKILL_BOOK, flier).map((o) => [o.row.name, o]));
    expect(open.get('go_corner')).toMatchObject({ open: true, choices: ['left', 'right'] });
    expect(open.get('go_facecam')).toMatchObject({ open: true, choices: ['on', 'above', 'beside'] });
    for (const n of ['go_up', 'go_middle', 'go_spot']) expect(open.get(n)?.open, n).toBe(true);
    expect(open.get('go_place')).toMatchObject({ open: false, why: 'this body lists none' });
    const table = skillLines(SKILL_BOOK, flier);
    expect(table).toContain('go_corner left|right: flies to a top corner of the picture, high at the left or right wall, and hovers there');
    expect(table).toContain('go_up: flies up high in the picture, in the middle, and hovers there');
    expect(table.find((l) => l.startsWith('go_spot '))).toMatch(/^go_spot ACROSS UP: goes to any spot of the picture no other row names/);
    expect(table.find((l) => l.startsWith('go_facecam '))).toMatch(/^go_facecam on\|above\|beside: /);
  });

  it('resolves each to the place the body is asked for, and the free place to a spot', () => {
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL go_up'))).toEqual({ ok: true, row: 'go_up', act: { kind: 'move', request: { field: 'place', name: 'top' } } });
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL go_corner right'))).toEqual({ ok: true, row: 'go_corner', act: { kind: 'move', request: { field: 'place', name: 'top_right' } } });
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL go_facecam beside'))).toEqual({ ok: true, row: 'go_facecam', act: { kind: 'move', request: { field: 'place', name: 'beside_facecam' } } });
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL go_spot top right'))).toEqual({ ok: true, row: 'go_spot', act: { kind: 'move', request: { field: 'place', name: SPOT_PLACE, at: { across: 5 / 6, up: 3 / 4 } } } });
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL go_spot 0.4 0.9 hyper'))).toEqual({ ok: true, row: 'go_spot', act: { kind: 'steps', steps: [{ field: 'energy', name: 'hyper' }, { field: 'place', name: SPOT_PLACE, at: { across: 0.4, up: 0.9 } }] } });
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL go_spot 0.4 0.9 stay'))).toMatchObject({ ok: true, act: { kind: 'move', request: { name: SPOT_PLACE, at: { across: 0.4, up: 0.9 }, stay: true } } });
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL go_spot right'))).toMatchObject({ ok: false, why: expect.stringMatching(/^it takes two values, across then up/) });
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL improvise take_off, go_corner right'))).toEqual({ ok: true, row: 'improvise', act: { kind: 'steps', steps: [{ field: 'action', name: 'hover' }, { field: 'place', name: 'top_right' }] } });
    expect(resolveSkill(SKILL_BOOK, flier, line('SKILL improvise go_up, go_spot 0.2 0.3'))).toEqual({ ok: true, row: 'improvise', act: { kind: 'steps', steps: [{ field: 'place', name: 'top' }, { field: 'place', name: SPOT_PLACE, at: { across: 0.2, up: 0.3 } }] } });
  });

  it('a walker is offered none of the air rows, and no free place until its stage lists one', () => {
    const open = new Map(openRows(SKILL_BOOK, walker).map((o) => [o.row.name, o]));
    for (const n of ['go_up', 'go_corner', 'go_middle']) expect(open.get(n), n).toMatchObject({ open: false, why: 'this body does not fly' });
    expect(open.get('go_facecam')).toMatchObject({ open: false, why: 'this body cannot do it here' });
    expect(open.get('go_spot')).toMatchObject({ open: false, why: 'this body cannot do it here' });
    expect(resolveSkill(SKILL_BOOK, walker, line('SKILL go_spot 0.5 0.5'))).toMatchObject({ ok: false, why: 'this body cannot do it here' });
  });
});

describe("the daemon's brief", () => {
  it('tells a flier which rows take it high in the picture, and a walker nothing of it', () => {
    const page = (reg: MoveRegistry) => { const b = new CompanionBody({ send: () => undefined }); b.ingest({ kind: 'moveRegistry', registry: { v: 1, ...reg } }); return b.page(); };
    expect(page(FLIER)).toContain('go_up, go_corner, go_middle, go_spot take you to a place in the picture, high up included: they fly there and hover.');
    expect(page(WALKER)).not.toContain('high up included');
  });
});

describe("the daemon's door sends a spot", () => {
  let moves: unknown[];
  let body: CompanionBody;
  beforeEach(() => {
    moves = [];
    body = new CompanionBody({ send: (cmd) => moves.push(cmd) });
    body.ingest({ kind: 'moveRegistry', registry: { v: 1, ...FLIER } });
  });

  it('sends the free place with its spot, and tells the Brain the spot it asked for', () => {
    expect(body.move({ field: 'place', name: SPOT_PLACE, at: { across: 0.25, up: 0.8 } }, 'brain')).toBe('sent');
    expect(moves).toEqual([{ v: 1, cmd: 'move', place: SPOT_PLACE, at: { across: 0.25, up: 0.8 } }]);
    body.ingest({ kind: 'moveAnswer', field: 'place', name: SPOT_PLACE, outcome: 'accepted', reason: spotReason('clamped', 'in view, top left') });
    expect(body.stateBlock()).toContain('last move asked: place spot at 0.25 0.8; accepted; the reason, as display text only: went to in view, top left (moved in to where it can be)');
  });

  it('drops a free place with no spot or a spot out of the picture, and never sends a spot with a named place', () => {
    expect(body.move({ field: 'place', name: SPOT_PLACE }, 'brain')).toBe('not a name');
    expect(body.move({ field: 'place', name: SPOT_PLACE, at: { across: 2, up: 0 } }, 'brain')).toBe('not a name');
    expect(body.move({ field: 'place', name: 'top', at: { across: 0.1, up: 0.1 } }, 'brain')).toBe('sent');
    expect(moves).toEqual([{ v: 1, cmd: 'move', place: 'top' }]);
  });
});
