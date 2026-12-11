/** The Read events out loud card after the chat road became one (2026-12-07): the "Brain chat turns" switch is gone
 *  with the road it opened; the card keeps the wake switch and the mentions switch, whose hint names no other switch. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any>, personas: { byId: {}, order: [], refresh: () => undefined } as Record<string, any> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useEffect: () => undefined, useState: (v: unknown) => [v, () => undefined] }));
vi.mock('../../../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
vi.mock('../../../store/personas.ts', () => {
  const usePersonas = (pick: (s: any) => unknown) => pick(h.personas);
  usePersonas.getState = () => h.personas;
  return { usePersonas };
});
import * as panel from './ReadAloudPanel.tsx';
import { MENTIONS_HINT, ReadAloudPanel, WakeRow } from './ReadAloudPanel.tsx';
import { WAKE_HINT, WakeSwitch } from '../../chatWindow/TalkControl.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function' && node.type !== WakeSwitch && node.type.name !== 'Toggle') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');

beforeEach(() => {
  h.settings = { snapshot: { settings: { conversation: { silenceMs: 3000 } } }, save: vi.fn(), load: vi.fn(), error: null };
  h.personas = { byId: {}, order: [], refresh: () => undefined };
});

it('the card has no Brain chat turns switch, with a persona and without one', () => {
  expect(Object.keys(panel).filter((k) => /brain_?chat/i.test(k))).toEqual([]);
  const words = (node: unknown) => elements(node).map(text).join(' ');
  expect(words(ReadAloudPanel())).not.toMatch(/Brain chat/i);
  const persona = { id: 'sable', name: 'Sable', displayName: 'Sable', avatar: { tts: { enabled: true } } };
  h.personas = { byId: { sable: persona }, order: ['sable'], refresh: () => undefined };
  const shown = elements(ReadAloudPanel());
  expect(shown.map(text).join(' ')).not.toMatch(/Brain chat/i);
  expect(shown.filter((n) => (n.type as { name?: string }).name === 'Toggle').map((n) => n.props.label)).not.toContain('Brain chat turns');
  expect(shown.map(text).join(' ')).toContain(MENTIONS_HINT);
});

it('the card also holds the wake switch (the chat window\'s own, one setting), with a persona and without one', () => {
  h.personas = { byId: {}, order: [], refresh: () => undefined };
  expect(elements(ReadAloudPanel()).some((n) => n.type === WakeSwitch)).toBe(true);
  const persona = { id: 'sable', name: 'Sable', displayName: 'Sable', avatar: { tts: { enabled: false } } };
  h.personas = { byId: { sable: persona }, order: ['sable'], refresh: () => undefined };
  const shown = elements(ReadAloudPanel());
  expect(shown.some((n) => n.type === WakeSwitch)).toBe(true);
  expect(elements(WakeRow()).map(text).join(' ')).toContain(WAKE_HINT);
});
