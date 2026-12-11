/**
 * The manifest v2 companions in the library (port S8, Part A): each entry of `companions/index.json` whose folder
 * holds a readable `companion.json` is a companion the picker lists, marked `manifest: 2`. Only the library's checked
 * readers are used, and anything unreadable is left out, never an error.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { SpeciesInfo } from '@nakama/contracts/species';

const logInfo = vi.hoisted(() => vi.fn());
vi.mock('../../core/logger.js', () => ({ logger: { info: logInfo, debug: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import {
  COMPANION_INDEX, COMPANION_LOOK_MAX_CHARS, DEFAULT_CHOICE_IDS, DEFAULT_COMPANION_IDS, MAX_COMPANIONS, MISSING_CHOICE_IDS, SPECIES_KIND_MAX,
  companionDetail, companionLook, kindOf, listCompanions, movementKind, resolveChosen,
} from './companions.js';
import { libraryPackageFiles } from './packageFiles.js';

const FOX_DIR = 'companions/ground-quadruped/fox';
const foxManifest = {
  manifest: 2,
  id: 'fox',
  name: 'Fox',
  kind: 'fox',
  family: 'ground-quadruped',
  model: { file: 'model/darkfox-16k.glb', bytes: 111 },
  scale: { unit: 'metre', height: 0.5, length: 0.539, width: 0.298 },
  base: 'stand',
  clips: [
    { name: 'stand', kind: 'posture', loop: true, file: 'clips/stand.glb' },
    { name: 'walk', kind: 'gait', loop: true, file: 'clips/walk.glb' },
    { name: 'wake', kind: 'transition', loop: false, file: 'clips/wake.glb' },
    { name: 'stand_to_sit', kind: 'transition', loop: false, file: 'clips/stand_to_sit.glb' },
    { name: 'jump', kind: 'move', loop: false, file: 'clips/jump.glb' },
    { name: 'event_follow', kind: 'event', loop: false, file: 'clips/event_follow.glb' },
    { name: '' },
    'not a clip',
  ],
};

/** An in-memory library: JSON files by path and sizes by path; every path asked for is recorded. */
function library(json: Record<string, unknown>, sizes: Record<string, number> = {}) {
  const asked: string[] = [];
  return {
    asked,
    json: async (rel: string) => { asked.push(rel); return rel in json ? json[rel] : null; },
    size: async (rel: string) => { asked.push(rel); return rel in sizes ? sizes[rel]! : null; },
  };
}
const index = (...paths: string[]) => ({ companions: paths.map((path) => ({ name: path, path })) });
const foxLibrary = () => library(
  { [COMPANION_INDEX]: index('ground-quadruped/fox'), [`${FOX_DIR}/companion.json`]: foxManifest },
  { [`${FOX_DIR}/model/darkfox-16k.glb`]: 843_188 },
);

describe('listCompanions', () => {
  it('lists a companion from its manifest, marked as manifest v2, with no prop folder, egg or thumb', async () => {
    const { installed, missing } = await listCompanions(foxLibrary());
    expect(missing).toEqual([]);
    expect(installed.map((c) => c.info)).toEqual([{
      id: 'fox',
      propId: '',
      name: 'Fox',
      family: 'ground-quadruped',
      kind: 'fox',
      birth: null,
      thumbRel: null,
      description: 'Four legs, a tail and ears: it walks, runs, sits and naps.',
      manifest: 2,
      manifestRel: `${FOX_DIR}/companion.json`,
    }]);
  });

  it('says where its manifest is by its FOLDER, whatever family the manifest itself names', async () => {
    const lib = library(
      { [COMPANION_INDEX]: index('ground-quadruped/fox'), [`${FOX_DIR}/companion.json`]: { ...foxManifest, family: 'quadruped' } },
      { [`${FOX_DIR}/model/darkfox-16k.glb`]: 9 },
    );
    const [fox] = (await listCompanions(lib)).installed;
    expect([fox!.info.family, fox!.info.manifestRel]).toEqual(['quadruped', `${FOX_DIR}/companion.json`]);
  });

  it('reads nothing but the index, the manifest and the model size', async () => {
    const lib = foxLibrary();
    await listCompanions(lib);
    expect(lib.asked).toEqual([COMPANION_INDEX, `${FOX_DIR}/companion.json`, `${FOX_DIR}/model/darkfox-16k.glb`]);
  });

  it('no index, or an index that is not a list of companions, is no companion', async () => {
    expect(await listCompanions(library({}))).toEqual({ installed: [], missing: [] });
    expect(await listCompanions(library({ [COMPANION_INDEX]: { companions: 'fox' } }))).toEqual({ installed: [], missing: [] });
    expect(await listCompanions(library({ [COMPANION_INDEX]: [] }))).toEqual({ installed: [], missing: [] });
  });

  it.each([
    ['a path that steps out', '../props/d3'],
    ['a path with three parts', 'ground-quadruped/fox/model'],
    ['a path with one part', 'fox'],
    ['an absolute path', '/ground-quadruped/fox'],
    ['a drive letter', 'c:/darkfox'],
    ['a backslash', 'ground-quadruped\\darkfox'],
  ])('%s is never read', async (_what, path) => {
    const lib = library({ [COMPANION_INDEX]: index(path) });
    expect((await listCompanions(lib)).installed).toEqual([]);
    expect(lib.asked).toEqual([COMPANION_INDEX]);
  });

  it.each([
    ['a v1 card', { ...foxManifest, manifest: 1 }],
    ['no manifest number', { ...foxManifest, manifest: undefined }],
    ['an id that is not its folder', { ...foxManifest, id: 'otherfox' }],
    ['no id', { ...foxManifest, id: 7 }],
    ['no model', { ...foxManifest, model: {} }],
    ['a model outside its folder', { ...foxManifest, model: { file: '../family.json' } }],
    ['a file that is not JSON', null],
  ])('%s is left out', async (_what, manifest) => {
    const lib = library({ [COMPANION_INDEX]: index('ground-quadruped/fox'), [`${FOX_DIR}/companion.json`]: manifest }, { [`${FOX_DIR}/model/darkfox-16k.glb`]: 9 });
    expect(await listCompanions(lib)).toEqual({ installed: [], missing: [] });
  });

  it('a companion whose model file is not there is named as missing, not listed', async () => {
    const lib = library({ [COMPANION_INDEX]: index('ground-quadruped/fox'), [`${FOX_DIR}/companion.json`]: foxManifest });
    expect(await listCompanions(lib)).toEqual({ installed: [], missing: [{ propId: 'ground-quadruped/fox', name: 'Fox' }] });
  });

  it('a name is cut at the importer\'s length, and a manifest without one is named by its id', async () => {
    const long = library({ [COMPANION_INDEX]: index('ground-quadruped/fox'), [`${FOX_DIR}/companion.json`]: { ...foxManifest, name: 'x'.repeat(200) } }, { [`${FOX_DIR}/model/darkfox-16k.glb`]: 9 });
    expect((await listCompanions(long)).installed[0]!.info.name).toHaveLength(80);
    const bare = library({ [COMPANION_INDEX]: index('ground-quadruped/fox'), [`${FOX_DIR}/companion.json`]: { ...foxManifest, name: 7, kind: 7 } }, { [`${FOX_DIR}/model/darkfox-16k.glb`]: 9 });
    const info = (await listCompanions(bare)).installed[0]!.info;
    expect(info.name).toBe('fox');
    expect('kind' in info).toBe(false);
  });

  it('two entries with one id are one companion, and the list is by name', async () => {
    const manifest = (id: string, name: string) => ({ ...foxManifest, id, name });
    const lib = library({
      [COMPANION_INDEX]: index('ground-quadruped/zed', 'ground-quadruped/abe', 'other-family/abe'),
      'companions/ground-quadruped/zed/companion.json': manifest('zed', 'Zed'),
      'companions/ground-quadruped/abe/companion.json': manifest('abe', 'Abe'),
      'companions/other-family/abe/companion.json': manifest('abe', 'Abe again'),
    }, {
      'companions/ground-quadruped/zed/model/darkfox-16k.glb': 1,
      'companions/ground-quadruped/abe/model/darkfox-16k.glb': 2,
      'companions/other-family/abe/model/darkfox-16k.glb': 3,
    });
    expect((await listCompanions(lib)).installed.map((c) => `${c.info.name}:${c.modelBytes}`)).toEqual(['Abe:2', 'Zed:1']);
  });

  it('an index longer than the cap is read only to the cap', async () => {
    const paths = Array.from({ length: MAX_COMPANIONS + 5 }, (_v, i) => `fam/c${i}`);
    const lib = library({ [COMPANION_INDEX]: index(...paths) });
    await listCompanions(lib);
    expect(lib.asked).toHaveLength(1 + MAX_COMPANIONS);
  });
});

describe('companionDetail', () => {
  it('gives the model file and its real size, the body length, and the movements from its clips by kind', async () => {
    const [fox] = (await listCompanions(foxLibrary())).installed;
    const detail = companionDetail(fox!);
    expect(detail.manifest).toBe(2);
    expect(detail.id).toBe('fox');
    expect(detail.model).toEqual({ file: 'darkfox-16k.glb', bytes: 843_188, rig: 'ground-quadruped', bodyLengthM: 0.539, heightPx: null });
    expect(detail.defaultClip).toBe('stand');
    expect(detail.movements).toEqual([
      { name: 'stand', kind: 'stay', loop: true },
      { name: 'walk', kind: 'stay', loop: true },
      { name: 'wake', kind: 'change', loop: false },
      { name: 'stand_to_sit', kind: 'change', loop: false },
      { name: 'jump', kind: 'move', loop: false },
      { name: 'event_follow', kind: 'move', loop: false },
    ]);
    expect(detail.voices).toEqual([]);
    expect(detail.effects).toEqual([]);
  });

  it('a manifest with no clips, scale or base still has a page, honestly empty', async () => {
    const lib = library(
      { [COMPANION_INDEX]: index('ground-quadruped/fox'), [`${FOX_DIR}/companion.json`]: { manifest: 2, id: 'fox', model: { file: 'model/darkfox-16k.glb' } } },
      { [`${FOX_DIR}/model/darkfox-16k.glb`]: 5 },
    );
    const detail = companionDetail((await listCompanions(lib)).installed[0]!);
    expect(detail.movements).toEqual([]);
    expect(detail.defaultClip).toBeNull();
    expect(detail.model).toEqual({ file: 'darkfox-16k.glb', bytes: 5, rig: 'ground-quadruped', bodyLengthM: null, heightPx: null });
  });
});

/** Port S8, Part B: the self brief's `look:` line for a manifest v2 companion, worded from its manifest alone. */
describe('companionLook', () => {
  const foxWith = async (manifest: Record<string, unknown>) => {
    const lib = library({ [COMPANION_INDEX]: index('ground-quadruped/fox'), [`${FOX_DIR}/companion.json`]: manifest }, { [`${FOX_DIR}/model/darkfox-16k.glb`]: 9 });
    return (await listCompanions(lib)).installed[0]!;
  };

  it('words the body from its manifest: its name and kind, its size, what it stays in and its moves', async () => {
    const [fox] = (await listCompanions(foxLibrary())).installed;
    expect(companionLook(fox!)).toBe('Body: Fox, a fox. Size: 0.5 m tall, 0.54 m long. Stays in: stand, walk. Moves (2): jump, event_follow.');
  });

  it('a manifest with no kind, scale or clips says only what it holds', async () => {
    expect(companionLook(await foxWith({ manifest: 2, id: 'fox', model: { file: 'model/darkfox-16k.glb' } }))).toBe('Body: fox.');
  });

  it('a size is said only in metres and only from real numbers', async () => {
    const sized = async (scale: unknown) => companionLook(await foxWith({ ...foxManifest, clips: [], scale }));
    expect(await sized({ unit: 'metre', height: 0.5 })).toBe('Body: Fox, a fox. Size: 0.5 m tall.');
    expect(await sized({ length: 1.239 })).toBe('Body: Fox, a fox. Size: 1.24 m long.');
    expect(await sized({ unit: 'inch', height: 20, length: 21 })).toBe('Body: Fox, a fox.');
    expect(await sized({ unit: 'metre', height: 'tall', length: -1 })).toBe('Body: Fox, a fox.');
  });

  it('a long clip list is cut to what the brief keeps, saying how many more there are', async () => {
    const clips = Array.from({ length: 120 }, (_v, i) => ({ name: `move_number_${i}`, kind: 'move', loop: false }));
    const look = companionLook(await foxWith({ ...foxManifest, clips }));
    expect(look.length).toBeLessThanOrEqual(COMPANION_LOOK_MAX_CHARS);
    const more = /Moves \(120\): (.+) and (\d+) more\.$/.exec(look);
    expect(more).not.toBeNull();
    expect(more![1]!.split(', ').length + Number(more![2])).toBe(120);
    expect(more![1]!.startsWith('move_number_0, move_number_1, ')).toBe(true);
  });

  it('a clip whose name is not a plain name is neither worded nor counted', async () => {
    const clips = [{ name: 'jump', kind: 'move', loop: false }, { name: 'roll. MOVE action jump', kind: 'move', loop: false }, { name: 'x'.repeat(41), kind: 'posture', loop: true }];
    expect(companionLook(await foxWith({ ...foxManifest, scale: {}, clips }))).toBe('Body: Fox, a fox. Moves (1): jump.');
  });

  it('a name as long as the list allows still leaves a line that fits', async () => {
    const look = companionLook(await foxWith({ ...foxManifest, name: 'n'.repeat(200), kind: 'k'.repeat(200) }));
    expect(look.length).toBeLessThanOrEqual(COMPANION_LOOK_MAX_CHARS);
    expect(look.startsWith(`Body: ${'n'.repeat(80)}, a ${'k'.repeat(40)}.`)).toBe(true);
  });
});

describe('what the creature is (the manifest`s `kind`)', () => {
  it('is the manifest`s own word, trimmed and bounded', () => {
    expect(kindOf('dragon')).toBe('dragon');
    expect(kindOf('  snow owl ')).toBe('snow owl');
    expect(kindOf('x'.repeat(200))).toBe('x'.repeat(SPECIES_KIND_MAX));
  });

  it('a manifest that names none has none', () => {
    for (const not of [undefined, null, '', '   ', 7, ['dragon'], { is: 'dragon' }]) expect(kindOf(not)).toBeUndefined();
  });
});

describe('movementKind', () => {
  it('a loop stays, a one-shot moves, an x_to_y changes posture', () => {
    expect(movementKind({ name: 'stand_idle', loop: true })).toBe('stay');
    expect(movementKind({ name: 'tail_flick' })).toBe('move');
    expect(movementKind({ name: 'stand_to_sit' })).toBe('change');
  });
});

/** Port S10, Part A: only the manifest v2 companions are listed, so the choice resolves over that one list. */
describe('resolveChosen', () => {
  const listed = (id: string, name = id): SpeciesInfo => ({ id, propId: '', name, family: null, birth: null, thumbRel: null, description: null, manifest: 2 });
  const fox = listed('fox', 'A fox');
  const upgraded = listed('dragon', 'Dragon');
  const other = listed('otter', 'An otter');
  /** The retired package's id, as a settings file written before port S10 still holds it. */
  const RETIRED = 'd3';

  it('the chosen one while it is installed', () => {
    expect(resolveChosen('fox', [fox, upgraded])?.id).toBe('fox');
    expect(resolveChosen('otter', [other, fox, upgraded])?.id).toBe('otter');
  });

  /** The default: the fox, the one companion a fallback names. */
  it('names one default companion: the fox', () => {
    expect(DEFAULT_COMPANION_IDS).toEqual(['fox']);
  });

  it('nothing chosen: the fox, wherever it is in the list, whatever else is installed', () => {
    expect(resolveChosen(null, [upgraded, fox])?.id).toBe('fox');
    expect(resolveChosen(undefined, [other, upgraded, fox])?.id).toBe('fox');
  });

  it('a saved `d3` (the 240k prop, archived) is no choice: the default, with the dragon installed too, never an error and never none', () => {
    expect(DEFAULT_CHOICE_IDS).toEqual([RETIRED]);
    expect(resolveChosen(RETIRED, [fox, upgraded])?.id).toBe('fox');
    expect(resolveChosen(RETIRED, [fox])?.id).toBe('fox');
    expect(resolveChosen(RETIRED, [other])?.id).toBe('otter');
  });

  /** Swap part 1: the installed dragon is archived. A settings file that chose it reads as the fox while no
   *  companion of that id is installed, and the saved word is kept, so a dragon imported again under the same id
   *  (part 2) is the user's choice again with no second migration. */
  it('a saved `dragon` with the dragon removed migrates on read to the fox; installed again, it is the choice again', () => {
    expect(resolveChosen('dragon', [other, fox])?.id).toBe('fox');
    expect(resolveChosen('dragon', [other, fox, upgraded])?.id).toBe('dragon');
  });

  /** V1: a companion taken out of the library leaves saved personas that chose it. They open on the
   *  dragon, logged once, and the saved word is kept; with the dragon absent, the fox. */
  it('any other id no longer installed falls back to the dragon, then the fox', () => {
    expect(MISSING_CHOICE_IDS).toEqual(['dragon']);
    expect(resolveChosen('gone', [fox, upgraded])?.id).toBe('dragon');
    expect(resolveChosen('gone', [fox])?.id).toBe('fox');
  });

  it('a missing saved companion is logged once with the saved id and the one used, never thrown', () => {
    logInfo.mockClear();
    expect(() => resolveChosen('taken-out-fox', [fox, upgraded])).not.toThrow();
    resolveChosen('taken-out-fox', [fox, upgraded]);
    expect(logInfo).toHaveBeenCalledTimes(1);
    expect(logInfo.mock.calls[0]![0]).toEqual({ saved: 'taken-out-fox', using: 'dragon' });
    resolveChosen('fox', [fox, upgraded]);
    resolveChosen(null, [fox, upgraded]);
    expect(logInfo).toHaveBeenCalledTimes(1);
  });

  it('neither default installed: the first listed; nothing installed: none', () => {
    expect(resolveChosen(null, [other, listed('pup')])?.id).toBe('otter');
    expect(resolveChosen(null, [])).toBeNull();
    expect(resolveChosen(RETIRED, [])).toBeNull();
  });
});

describe('the shipped library', () => {
  const files = libraryPackageFiles(() => fileURLToPath(new URL('../../../../../library', import.meta.url)));

  it('lists the fox with its model and its 128 movements (package 1.1.0, swap part 2; `dance` since port S7)', async () => {
    const { installed, missing } = await listCompanions(files);
    expect(missing).toEqual([]);
    const fox = installed.find((c) => c.info.id === 'fox');
    expect(fox?.info).toMatchObject({ name: 'Fox', family: 'ground-quadruped', kind: 'fox', manifest: 2 });
    const detail = companionDetail(fox!);
    expect(detail.model).toMatchObject({ file: 'fox-16k-q-colour.glb', bytes: 843_188 });
    const count = (kind: string) => detail.movements.filter((m) => m.kind === kind).length;
    expect([count('stay'), count('change'), count('move')]).toEqual([13, 6, 109]);
    expect(detail.movements.find((m) => m.name === 'dance')).toEqual({ name: 'dance', kind: 'stay', loop: true });
  });

  it('says where the fox`s manifest is, and words its look inside the brief`s limit', async () => {
    const fox = (await listCompanions(files)).installed.find((c) => c.info.id === 'fox')!;
    expect(fox.info.manifestRel).toBe('companions/ground-quadruped/fox/companion.json');
    const look = companionLook(fox);
    expect(look.startsWith('Body: Fox, a fox. Size: 0.5 m tall, 0.54 m long. Stays in: stand, sit, lie, sleep, walk, run, sprint, dance, trot, prance, stalk, walk_sniff, hunt_sprint. Moves (109): turn_left, turn_right, jump, ')).toBe(true);
    expect(look.length).toBeLessThanOrEqual(COMPANION_LOOK_MAX_CHARS);
  });

  it('holds the two V1 companions, the dragon and the fox (V1, 2026-12-07; the dragon came back in swap part 2)', async () => {
    const { installed, missing } = await listCompanions(files);
    expect(installed.map((c) => c.info.id).sort()).toEqual(['dragon', 'fox']);
    const dragon = installed.find((c) => c.info.id === 'dragon')!;
    expect(dragon.info).toMatchObject({ family: 'winged-quadruped', kind: 'dragon', manifest: 2 });
    expect(companionDetail(dragon).model).toMatchObject({ file: 'dragon-30k.glb', bytes: 2_211_508 });
    expect(missing).toEqual([]);
  });

  it('with nothing chosen or a saved `d3` the shipped companion is the fox; a companion taken out is the dragon', async () => {
    const companions = (await listCompanions(files)).installed.map((c) => c.info);
    expect(resolveChosen(null, companions)?.id).toBe('fox');
    expect(resolveChosen('d3', companions)?.id).toBe('fox');
    expect(resolveChosen('dragon', companions)?.id).toBe('dragon');
    expect(resolveChosen('fox', companions)?.id).toBe('fox');
    expect(resolveChosen('a-companion-taken-out', companions)?.id).toBe('dragon');
  });
});
