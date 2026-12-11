/**
 * The library's asset path check on a companion folder (port S1). Anything that lands under `companions/` must be
 * `companions/index.json`, `companions/<family>/family.json` or `companions/<family>/<id>/…`, written plainly, and
 * its real path must stay under the library's own `companions` folder: a junction never leads out. Every other
 * library path resolves as it did.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isCompanionRel, listPropPackages, listProps, resolveInLibrary } from './library.js';

let base: string;
let root: string;
let outside: string;
let previous: string | undefined;

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'nakama-library-companions-')));
  root = join(base, 'library');
  outside = join(base, 'outside');
  const fox = join(root, 'companions', 'ground-quadruped', 'fox');
  await mkdir(join(fox, 'clips'), { recursive: true });
  await mkdir(join(root, 'props', 'd3'), { recursive: true });
  await mkdir(join(root, 'clips', 'idle'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(root, 'companions', 'index.json'), '{}');
  await writeFile(join(root, 'companions', 'loose.txt'), 'loose');
  await writeFile(join(root, 'companions', 'ground-quadruped', 'family.json'), '{}');
  await writeFile(join(fox, 'companion.json'), '{}');
  await writeFile(join(fox, 'clips', 'stand.glb'), 'glTF');
  await writeFile(join(root, 'props', 'd3', 'prop.glb'), 'glTF');
  await writeFile(join(root, 'clips', 'idle', 'idle.glb'), 'glTF');
  await writeFile(join(outside, 'companion.json'), '{"k":"outside"}');
  await symlink(outside, join(root, 'companions', 'ground-quadruped', 'linked'), 'junction');
  await symlink(outside, join(root, 'companions', 'linked-family'), 'junction');
  // A junction elsewhere in the library that leads INTO the companions folder: the plain-name rule still holds.
  await symlink(join(root, 'companions'), join(root, 'props', 'alias'), 'junction');
  previous = process.env.NAKAMA_LIBRARY;
  process.env.NAKAMA_LIBRARY = root;
});
afterAll(async () => {
  if (previous === undefined) delete process.env.NAKAMA_LIBRARY; else process.env.NAKAMA_LIBRARY = previous;
  await rm(base, { recursive: true, force: true });
});

describe('a companion path is admitted', () => {
  it.each([
    ['companions/index.json', ['companions', 'index.json']],
    ['companions/ground-quadruped/family.json', ['companions', 'ground-quadruped', 'family.json']],
    ['companions/ground-quadruped/fox/companion.json', ['companions', 'ground-quadruped', 'fox', 'companion.json']],
    ['companions/ground-quadruped/fox/clips/stand.glb', ['companions', 'ground-quadruped', 'fox', 'clips', 'stand.glb']],
  ])('%s', (rel, parts) => {
    expect(resolveInLibrary(rel)).toBe(join(root, ...parts));
  });

  it('a companion file that is not there resolves, so the route answers not found', () => {
    expect(resolveInLibrary('companions/ground-quadruped/fox/clips/none.glb'))
      .toBe(join(root, 'companions', 'ground-quadruped', 'fox', 'clips', 'none.glb'));
  });
});

describe('a companion path is refused', () => {
  it.each([
    ['a loose file under companions', 'companions/loose.txt'],
    ['the companions folder itself', 'companions'],
    ['a family folder', 'companions/ground-quadruped'],
    ['a parent folder above the library', 'companions/ground-quadruped/fox/../../../../outside/companion.json'],
    ['a climb that comes back into a companion', 'companions/ground-quadruped/fox/../darkfox/companion.json'],
    ['a prop path that climbs into companions', 'props/../companions/ground-quadruped/fox/companion.json'],
    ['a leading dot folder', './companions/ground-quadruped/fox/companion.json'],
    ['a backslash path', 'companions\\ground-quadruped\\darkfox\\companion.json'],
    ['a drive letter', 'C:\\Windows\\win.ini'],
    ['an absolute path', '/etc/passwd'],
    ['a file stream', 'companions/ground-quadruped/fox/companion.json:stream'],
    ['a companion folder that is a junction out of the library', 'companions/ground-quadruped/linked/companion.json'],
    ['a family folder that is a junction out of the library', 'companions/linked-family/family.json'],
    ['a file that is not there, under a family junction out of the library', 'companions/linked-family/none.glb/x'],
    ['a file that is not there, under a companion junction out of the library', 'companions/ground-quadruped/linked/clips/none.glb'],
    ['a junction elsewhere that leads into companions', 'props/alias/ground-quadruped/fox/companion.json'],
  ])('%s', (_what, rel) => {
    expect(resolveInLibrary(rel)).toBeNull();
  });

  it('an absolute path into the library\'s own companion folder is refused', () => {
    expect(resolveInLibrary(join(root, 'companions', 'ground-quadruped', 'fox', 'companion.json'))).toBeNull();
  });
});

describe('every other library path resolves as before', () => {
  it.each([
    ['props/d3/prop.glb', ['props', 'd3', 'prop.glb']],
    ['clips/idle/idle.glb', ['clips', 'idle', 'idle.glb']],
    ['worlds/none/world.glb', ['worlds', 'none', 'world.glb']],
  ])('%s', (rel, parts) => {
    expect(resolveInLibrary(rel)).toBe(join(root, ...parts));
  });

  it.each(['../x.glb', '..\\x.glb', 'a/../../x.glb'])('%s is still refused', (rel) => {
    expect(resolveInLibrary(rel)).toBeNull();
  });
});

describe('the companion path grammar', () => {
  it.each([
    'companions/index.json', 'companions/ground-quadruped/family.json', 'companions/winged-quadruped/dragon/model/d3.glb',
    'companions/humanoid/anime/assets/hair.glb',
  ])('%s is a companion path', (rel) => { expect(isCompanionRel(rel)).toBe(true); });

  it.each([
    'companions', 'companions/', 'companions/other.json', 'companions/ground-quadruped', 'companions/ground-quadruped/',
    'companions/ground-quadruped/fox', 'companions/ground-quadruped/fox/', 'companions/ground-quadruped/fox/../x',
    'companions/ground-quadruped/fox//x', 'companions/ground-quadruped/fox/./x', 'companions/-family/darkfox/x',
    'companions/ground-quadruped/dark.fox/x', 'props/d3/prop.glb', 'companions/ground-quadruped/fox/a\\b',
    'companions/ground-quadruped/fox/a:b', 'companions/ground-quadruped/fox/a\nb',
  ])('%j is not', (rel) => { expect(isCompanionRel(rel)).toBe(false); });
});

describe('a library with no props/ folder (the props left Nakama, 2026-12-09)', () => {
  it('listProps and listPropPackages return [] and do not throw', async () => {
    const bare = join(base, 'bare-library');
    await mkdir(join(bare, 'worlds'), { recursive: true });
    const held = process.env.NAKAMA_LIBRARY;
    process.env.NAKAMA_LIBRARY = bare;
    try {
      await expect(listProps()).resolves.toEqual([]);
      await expect(listPropPackages()).resolves.toEqual([]);
    } finally {
      process.env.NAKAMA_LIBRARY = held;
    }
  });
});
