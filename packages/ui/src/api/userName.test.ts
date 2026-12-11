/** The name in General: the field's text becomes the stored name; an empty field clears it. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://daemon${p}` }));
import { saveUserName, userNameFromField } from './userName.ts';

const bodies: unknown[] = [];
beforeEach(() => {
  bodies.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('a typed name is saved trimmed; an empty field clears it to the neutral wording', async () => {
  expect(userNameFromField('  Sam ')).toBe('Sam');
  expect(userNameFromField('   ')).toBeNull();
  expect(userNameFromField('')).toBeNull();
  await saveUserName(userNameFromField(''));
  await saveUserName(userNameFromField('Sam'));
  expect(bodies).toEqual([{ userName: null }, { userName: 'Sam' }]);
});
