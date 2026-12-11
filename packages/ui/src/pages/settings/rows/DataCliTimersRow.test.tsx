/**
 * The data CLI's two timers in General → Brain (phase B): one Segmented each, off or
 * a time at or above its floor, the saved value (clamped on read) shown, one plain line under each, and a pick saved as
 * one timer of `dataCli`.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const h = vi.hoisted(() => ({ dataCli: undefined as unknown, save: vi.fn() }));
vi.mock('../../../store/settings.ts', () => ({
  useSettings: (pick: (s: any) => unknown) => pick({ snapshot: { settings: { dataCli: h.dataCli } }, save: h.save }),
}));
import { Segmented } from '@nakama/kit';
import { DATA_CLI_TIMER_LIMITS } from '@nakama/contracts/settings';
import { DATA_CLI_TIMER_WORDS, DataCliTimersRow, timerChoices } from './DataCliTimersRow.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function' && node.type !== Segmented) return elements(node.type(node.props));
  return [node, ...elements(node.props?.children), ...(node.props?.control ? elements(node.props.control) : [])];
}
const pickers = () => elements(DataCliTimersRow()).filter((n) => n.type === Segmented);

beforeEach(() => { h.dataCli = undefined; h.save.mockReset().mockResolvedValue(undefined); });

it('two timers, each offering off and nothing under its floor; absent shows the defaults', () => {
  const [digest, pass] = pickers();
  expect(digest!.props.label).toBe('Session summary');
  expect(pass!.props.label).toBe('Sorting into notes');
  expect(digest!.props.value).toBe(DATA_CLI_TIMER_LIMITS.digestEveryMin.default);
  expect(digest!.props.isDefault).toBe(true);
  for (const p of [digest!, pass!]) {
    expect(p.props.choices[0]).toEqual({ id: 0, label: 'Off' });
    for (const c of p.props.choices) expect(c.id === 0 || c.id >= 10).toBe(true);
  }
  expect(timerChoices('digestEveryMin').map((c) => c.id)).toEqual([0, 10, 15, 20, 30, 60]);
});

it('a stored value is shown clamped, and a pick saves that one timer', () => {
  h.dataCli = { digestEveryMin: 3, passEveryMin: 0 };
  const [digest, pass] = pickers();
  expect(digest!.props.value).toBe(10); // under the floor reads as the floor
  expect(pass!.props.value).toBe(0);
  expect(pass!.props.isDefault).toBe(false);
  digest!.props.onPick(30);
  expect(h.save).toHaveBeenCalledWith({ dataCli: { digestEveryMin: 30 } });
});

it('one plain line under each says what it does and why a shorter time is not offered', () => {
  const html = renderToStaticMarkup(<DataCliTimersRow />);
  for (const words of Object.values(DATA_CLI_TIMER_WORDS)) {
    expect(html).toContain(words);
    expect(words).toContain('shares an hourly budget with your own questions');
  }
});
