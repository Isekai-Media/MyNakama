/**
 * The library's package files reach a companion folder (port S1): `companions/index.json`,
 * `companions/<family>/family.json` and `companions/<family>/<id>/…`. Since port S10, Part A, that is all they
 * reach: a prop folder (the old species package, `props/<slug>/…`) is refused. Nothing else under `companions/` is read, and no path leaves the library: not by `..`, not by an absolute path
 * or a drive letter, not through a junction.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { libraryPackageFiles } from './packageFiles.js';

let base: string;
let root: string;
let outside: string;
const files = () => libraryPackageFiles(() => root);

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'nakama-package-files-'));
  root = join(base, 'library');
  outside = join(base, 'outside');
  const fox = join(root, 'companions', 'ground-quadruped', 'fox');
  await mkdir(join(fox, 'clips'), { recursive: true });
  await mkdir(join(root, 'props', 'd3'), { recursive: true });
  await mkdir(join(outside, 'clips'), { recursive: true });
  await writeFile(join(root, 'companions', 'index.json'), '{"companions":[]}');
  await writeFile(join(root, 'companions', 'ground-quadruped', 'family.json'), '{"family":"ground-quadruped"}');
  await writeFile(join(root, 'companions', 'ground-quadruped', 'notes.json'), '{"k":"family-notes"}');
  await writeFile(join(root, 'companions', 'loose.json'), '{"k":"loose"}');
  await writeFile(join(fox, 'companion.json'), '{"id":"fox"}');
  await writeFile(join(fox, 'clips', 'stand.glb'), 'glTF-stand');
  await writeFile(join(root, 'props', 'd3', 'creature.json'), '{"rig":"v3"}');
  await writeFile(join(root, 'props', 'd3', 'portrait.txt'), 'A dark-purple dragon.');
  await writeFile(join(root, 'secret.json'), '{"k":"library-root"}');
  await writeFile(join(base, 'secret.json'), '{"k":"above"}');
  await writeFile(join(outside, 'companion.json'), '{"k":"outside"}');
  await writeFile(join(outside, 'family.json'), '{"k":"outside"}');
  await writeFile(join(outside, 'clips', 'stand.glb'), 'outside');
  // Junctions: a companion, a family and a clips folder that each lead out of the library.
  await symlink(outside, join(root, 'companions', 'ground-quadruped', 'linked'), 'junction');
  await symlink(outside, join(root, 'companions', 'linked-family'), 'junction');
  await symlink(join(outside, 'clips'), join(fox, 'linked-clips'), 'junction');
});
afterAll(async () => { await rm(base, { recursive: true, force: true }); });

describe('a companion folder is read', () => {
  it('the index, a family file, a manifest and a clip', async () => {
    expect(await files().json('companions/index.json')).toEqual({ companions: [] });
    expect(await files().json('companions/ground-quadruped/family.json')).toEqual({ family: 'ground-quadruped' });
    expect(await files().json('companions/ground-quadruped/fox/companion.json')).toEqual({ id: 'fox' });
    expect(await files().size('companions/ground-quadruped/fox/clips/stand.glb')).toBe(10);
  });

});

describe('nothing else is read', () => {
  it.each([
    ['a loose file under companions', 'companions/loose.json'],
    ['a family file that is not family.json', 'companions/ground-quadruped/notes.json'],
    ['the library root', 'secret.json'],
    ['the old package`s creature card', 'props/d3/creature.json'],
    ['the old package`s portrait', 'props/d3/portrait.txt'],
    ['a parent folder from the companion', 'companions/ground-quadruped/fox/../../../secret.json'],
    ['a parent folder from the family', 'companions/ground-quadruped/../../secret.json'],
    ['a parent folder from companions', 'companions/../secret.json'],
    ['a parent folder above the library', 'companions/ground-quadruped/fox/../../../../secret.json'],
    ['a dot folder', 'companions/ground-quadruped/./darkfox/companion.json'],
    ['an empty folder name', 'companions//darkfox/companion.json'],
    ['a family that is not a plain name', 'companions/../companions/darkfox/companion.json'],
    ['a companion that is not a plain name', 'companions/ground-quadruped/dark fox/companion.json'],
    ['a joined companion name', 'companions/ground-quadruped/fox+anime/companion.json'],
    ['a backslash path', 'companions\\ground-quadruped\\darkfox\\companion.json'],
    ['a backslash inside the companion', 'companions/ground-quadruped/fox/..\\..\\..\\secret.json'],
    ['a drive letter', 'C:/Windows/win.ini'],
    ['a drive letter inside the companion', 'companions/ground-quadruped/fox/C:secret.json'],
    ['a file stream', 'companions/ground-quadruped/fox/companion.json:stream'],
    ['an absolute path', '/companions/ground-quadruped/fox/companion.json'],
    ['a leading dot folder', './companions/ground-quadruped/fox/companion.json'],
    ['a control character', 'companions/ground-quadruped/fox/companion.json\u0000.png'],
    ['a prop path that climbs into companions', 'props/../companions/ground-quadruped/fox/companion.json'],
  ])('%s is refused', async (_what, rel) => {
    expect(await files().json(rel)).toBeNull();
    expect(await files().size(rel)).toBeNull();
  });

  it('an absolute path into the library itself is refused', async () => {
    const abs = join(root, 'companions', 'ground-quadruped', 'fox', 'companion.json');
    expect(await files().json(abs)).toBeNull();
    expect(await files().json(abs.replace(/\\/g, '/'))).toBeNull();
  });

  it.each([
    ['a companion folder that is a junction out of the library', 'companions/ground-quadruped/linked/companion.json'],
    ['a family folder that is a junction out of the library', 'companions/linked-family/family.json'],
    ['a folder inside a companion that is a junction out of the library', 'companions/ground-quadruped/fox/linked-clips/stand.glb'],
  ])('%s is refused', async (_what, rel) => {
    expect(await files().json(rel)).toBeNull();
    expect(await files().size(rel)).toBeNull();
  });
});
