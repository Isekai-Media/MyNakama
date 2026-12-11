/** The wake words box in a persona's Voice tab: the persona's name first and
 *  fixed, more names one per line, saved into the ONE store `conversation.wake.heardAs[personaId]` (the rest of the
 *  wake object kept), the open mic refreshed after a save, a refused save shown in the daemon's words, and no restart
 *  control (measured: every reader picks a save up live). A name added here opens a turn through the
 *  wake matcher. Driven as plain functions with a small hook harness: no browser. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({
  slots: [] as unknown[], i: 0, effects: [] as (() => unknown)[],
  settings: {} as Record<string, any>, refresh: vi.fn(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => {
    const i = h.i++;
    if (!(i in h.slots)) h.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [h.slots[i], (v: unknown) => { h.slots[i] = typeof v === 'function' ? (v as (s: unknown) => unknown)(h.slots[i]) : v; }];
  },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../../voice/talkState.ts', () => ({ refreshTalkWake: h.refresh }));
vi.mock('../../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});

import { Btn, TextField } from '@nakama/kit';
import { WAKE_LIMITS } from '@nakama/contracts/settings';
import { loadWakeConfig, toGateConfig } from '../../voice/wakeConfig.ts';
import { WakeGate } from '../../voice/wakeGate.ts';
import { WAKE_WORDS_LABEL, WAKE_WORDS_SAVE, WakeWordsBox, wakeWordsPatch } from './WakeWordsBox.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function' && ![TextField, Btn].includes(node.type)) return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: any): string => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '');
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const render = () => { h.i = 0; h.effects = []; return WakeWordsBox({ personaId: 'tovar', name: 'Tovar' }); };
const field = (tree: any) => elements(tree).find((n) => n.type === TextField && n.props.label === WAKE_WORDS_LABEL)!;
const saveBtn = (tree: any) => elements(tree).find((n) => n.type === Btn && text(n) === WAKE_WORDS_SAVE)!;

beforeEach(() => {
  h.slots = []; h.refresh.mockReset();
  h.settings = {
    snapshot: { settings: { profile: 'desktop', conversation: { wake: { on: true, heardAs: { other: ['x'] } } } } }, error: null, load: vi.fn(),
    save: vi.fn(async (patch: any) => {
      const s = h.settings.snapshot.settings;
      h.settings.snapshot = { settings: { ...s, conversation: { ...s.conversation, ...patch.conversation } } };
      h.settings.error = null;
    }),
  };
});

it('a name added in the box opens a turn through the wake matcher (criterion 2)', async () => {
  // Before: "Ruby" is not a name of Tovar, so the matcher stays asleep on it.
  const before = await loadWakeConfig('tovar', { settings: async () => h.settings.snapshot, persona: async () => ({ id: 'tovar', displayName: 'Tovar' }) });
  expect(new WakeGate(toGateConfig(before!)).update({ id: 1, text: 'Ruby what time is it', at: 0, final: true }).kind).toBe('none');

  field(render()).props.onChange('Ruby');
  saveBtn(render()).props.onClick();
  await flush();

  const after = await loadWakeConfig('tovar', { settings: async () => h.settings.snapshot, persona: async () => ({ id: 'tovar', displayName: 'Tovar' }) });
  expect(after).toEqual({ names: ['Tovar', 'Ruby'] });
  expect(new WakeGate(toGateConfig(after!)).update({ id: 1, text: 'Ruby what time is it', at: 0, final: true }).kind).not.toBe('none');
  expect(h.refresh).toHaveBeenCalledTimes(1); // the open mic re-reads its names at once
});

it('starts with the persona name, shown first and not editable; the extra names are the stored ones', () => {
  h.settings.snapshot.settings.conversation.wake.heardAs.tovar = ['Toddy', 'Toddi'];
  const tree = render();
  const name = elements(tree).find((n) => n.props?.['data-wake-name'] !== undefined)!;
  expect(text(name)).toBe('Tovar');
  expect(field(tree).props.value).toBe('Toddy\nToddi');
  expect(field(tree).props.multiline).toBe(true);
});

it('saves only this persona into the one wake object, the rest kept; an emptied box leaves heardAs', () => {
  const wake = { on: true, words: ['hey'], heardAs: { other: ['x'], tovar: ['old'] } };
  expect(wakeWordsPatch(wake, 'tovar', ' Ruby \n\nToddy ')).toEqual({ conversation: { wake: { on: true, words: ['hey'], heardAs: { other: ['x'], tovar: ['Ruby', 'Toddy'] } } } });
  expect(wakeWordsPatch(wake, 'tovar', '  ')).toEqual({ conversation: { wake: { on: true, words: ['hey'], heardAs: { other: ['x'] } } } });
  expect(wakeWordsPatch(undefined, 'tovar', 'Ruby')).toEqual({ conversation: { wake: { heardAs: { tovar: ['Ruby'] } } } });
});

it('the name itself typed in the box is not saved twice', () => {
  expect(wakeWordsPatch({}, 'tovar', 'tovar\nRuby', 'Tovar')).toEqual({ conversation: { wake: { heardAs: { tovar: ['Ruby'] } } } });
});

it('past the limit the box says so and does not save', async () => {
  const tree = render();
  field(tree).props.onChange(Array.from({ length: WAKE_LIMITS.heardAsPerPersona + 1 }, (_, i) => `n${i}`).join('\n'));
  const next = render();
  expect(field(next).props.error).toMatch(String(WAKE_LIMITS.heardAsPerPersona));
  expect(saveBtn(next).props.disabled).toBe(true);
});

it('a refused save shows the daemon’s words, keeps the typed text and does not refresh the mic', async () => {
  h.settings.save = vi.fn(async () => { h.settings.error = 'heard-as spelling is too long'; });
  field(render()).props.onChange('this is four words');
  saveBtn(render()).props.onClick();
  await flush();
  const tree = render();
  expect(elements(tree).some((n) => n.props?.role === 'alert' && text(n) === 'heard-as spelling is too long')).toBe(true);
  expect(field(tree).props.value).toBe('this is four words');
  expect(h.refresh).not.toHaveBeenCalled();
});

it('shows no restart control: the measured restart is none (criterion 4)', () => {
  const words = elements(render()).map(text).join(' | ').toLowerCase();
  expect(words).not.toMatch(/restart/);
});
