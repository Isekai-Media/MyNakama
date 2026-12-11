/** A rename changes only the names the user reads: the id, the folder, its memory and notes, its saved choices and the
 *  Settings default that points at it all stay (the persona card once showed the old id under a renamed persona). */
import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonaStore } from './store.js';
import { readClaudeMd, writeClaudeMd } from './claudeMd.js';
import { defaultPersonaId } from './activePersona.js';

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

it('a renamed persona keeps its id, its folder, its memory and notes, its saved choices and the default that names it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nakama-persona-rename-')); dirs.push(root);
  const store = new PersonaStore({ personasDir: root, defaults: () => ({ cooldowns: { perPersonaSeconds: 30, perChatterSeconds: 0, globalCapPerHour: 20 } }) });
  const before = await store.create({ name: 'Wren' });
  expect(before.id).toBe('wren');
  await writeFile(join(root, 'wren', 'memory.md'), 'Remembers the raid from last night.\n');
  await writeClaudeMd(before, root, 'Talks like a calm dragon.\n');
  await store.update('wren', { color: '#ff0000', cooldowns: { ...before.cooldowns, perPersonaSeconds: 12 } });

  const renamed = await store.update('wren', { name: 'DragyBot', displayName: 'DragyBot' });

  expect(renamed.id).toBe('wren');
  expect(renamed.displayName).toBe('DragyBot');
  expect(await readdir(root)).toEqual(['wren']);
  const read = await store.read('wren');
  expect(read).toMatchObject({ id: 'wren', name: 'DragyBot', displayName: 'DragyBot', color: '#ff0000' });
  expect(read.cooldowns.perPersonaSeconds).toBe(12);
  expect(await readFile(join(root, 'wren', 'memory.md'), 'utf-8')).toBe('Remembers the raid from last night.\n');
  expect((await readClaudeMd(read, root)).content).toBe('Talks like a calm dragon.\n');
  expect(await defaultPersonaId({ stored: 'wren', personas: await store.list(), personasDir: root })).toBe('wren');
});
