/** The editor's active tab, remembered per persona (a per-viewer convenience): it renders without the store, and a
 *  stored value that is not a tab reads as General. */
import { expect, it } from 'vitest';
import { PERSONA_TAB_KEY_PREFIX, loadPersonaTab, savePersonaTab } from './personaTabMemory.ts';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
};

it('each persona keeps its own tab', () => {
  const s = memory();
  savePersonaTab('tovar', 'stream', s);
  savePersonaTab('sable', 'voice', s);
  expect(loadPersonaTab('tovar', s)).toBe('stream');
  expect(loadPersonaTab('sable', s)).toBe('voice');
  expect(loadPersonaTab('other', s)).toBe('general');
  expect(s.m.get(`${PERSONA_TAB_KEY_PREFIX}tovar`)).toBe('stream');
});

it('no store, a refusing store, or a stale value: General, and nothing throws', () => {
  expect(loadPersonaTab('tovar', null)).toBe('general');
  const refusing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  expect(loadPersonaTab('tovar', refusing)).toBe('general');
  expect(() => savePersonaTab('tovar', 'voice', refusing)).not.toThrow();
  const s = memory();
  s.setItem(`${PERSONA_TAB_KEY_PREFIX}tovar`, 'removed-tab');
  expect(loadPersonaTab('tovar', s)).toBe('general');
});
