/** A rename moves the chat mentions seeded from the old name, through the store every save passes, and leaves a
 *  typed list alone, so the companion answers to its new name in chat. */
import { afterEach, expect, it } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonaStore } from './store.js';
import { triggerMatch } from '../stream/chat/filter.js';

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
const storeIn = async () => {
  const root = await mkdtemp(join(tmpdir(), 'nakama-mentions-rename-')); dirs.push(root);
  return { root, store: new PersonaStore({ personasDir: root, defaults: () => ({ cooldowns: { perPersonaSeconds: 30, perChatterSeconds: 0, globalCapPerHour: 20 } }) }) };
};
const chat = (message: string) => ({ message }) as Parameters<typeof triggerMatch>[1];

it('after a rename the new name wakes it, the old seeded name does not, and the id holds', async () => {
  const { root, store } = await storeIn();
  const before = await store.create({ name: 'Wren' });
  expect(triggerMatch(before, chat('hi @wren')).match).toBe(true);
  // The editor sends the whole persona: the old list rides along unchanged beside the new name.
  const renamed = await store.update('wren', { displayName: 'DragyBot', filters: { ...before.filters } });
  expect(renamed.id).toBe('wren');
  expect(await readdir(root)).toEqual(['wren']);
  expect((await store.read('wren')).filters.respondToMentions).toEqual(['@DragyBot', 'DragyBot']);
  expect(triggerMatch(renamed, chat('hey @DragyBot what is up')).match).toBe(true);
  expect(triggerMatch(renamed, chat('hey @wren what is up')).match).toBe(false);
});

it('a mention list the user typed is kept as it is through a rename', async () => {
  const { store } = await storeIn();
  await store.create({ name: 'Wren', filters: { respondToMentions: ['@wren', '@dragon'], respondToKeywords: [], respondToQuestions: false, ignorePrefixes: ['!'], ignoreSenders: [] } });
  const renamed = await store.update('wren', { name: 'DragyBot', displayName: 'DragyBot' });
  expect(renamed.filters.respondToMentions).toEqual(['@wren', '@dragon']);
});

it('a save that renames AND sets the mentions keeps the list the user sent', async () => {
  const { store } = await storeIn();
  const before = await store.create({ name: 'Wren' });
  const renamed = await store.update('wren', { displayName: 'DragyBot', filters: { ...before.filters, respondToMentions: ['@wren'] } });
  expect(renamed.filters.respondToMentions).toEqual(['@wren']);
});
