import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0, effects: [] as Array<() => unknown>, reset: vi.fn(), displays: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = typeof initial === 'function' ? initial() : initial; return [h.state[i], (v: any) => { h.state[i] = typeof v === 'function' ? v(h.state[i]) : v; }]; },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
  useRef: (v: any) => ({ current: v }),
}));
vi.mock('../../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick({ resetCompanion: h.reset }) }));
vi.mock('../../../lib/displays.ts', async (original) => ({ ...(await original<typeof import('../../../lib/displays.ts')>()), listDisplays: h.displays }));
import { ResetRow } from './ResetRow.tsx';
import { QuietHoursRow } from './QuietHoursRow.tsx';
import { MonitorRow } from './MonitorRow.tsx';
import { SleepRow } from './SleepRow.tsx';
import { SizeRow } from './SizeRow.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
const prefs = { size: 1, monitor: null, quietHours: { enabled: true, start: '22:00', end: '08:00' }, sleepWhenFullscreen: true };
const render = (Row: any, save = vi.fn()) => { h.slot = 0; return elements(Row({ prefs, save })); };

beforeEach(() => { h.state = []; h.effects = []; h.reset.mockReset().mockResolvedValue(undefined); h.displays.mockReset().mockResolvedValue([]); });

it('Reset restores the settings, says memories are kept, and wipes nothing', async () => {
  const nodes = render(ResetRow);
  expect(nodes.some((n) => text(n).includes('keeps your memories'))).toBe(true);
  await nodes.find((n) => n.type === 'button')!.props.onClick();
  expect(h.reset).toHaveBeenCalledTimes(1);
  expect(render(ResetRow).some((n) => text(n).includes('memories are kept'))).toBe(true);
});

it('Quiet hours says what quiet silences, summarises the window, and saves a new start', () => {
  const save = vi.fn();
  const nodes = render(QuietHoursRow, save);
  expect(nodes.some((n) => text(n).includes('no idle thoughts'))).toBe(true);
  expect(nodes.some((n) => text(n) === 'Quiet from 22:00 to 08:00, overnight')).toBe(true);
  nodes.find((n) => n.props?.['aria-label'] === 'Quiet hours start')!.props.onChange({ target: { value: '21:30' } });
  expect(save).toHaveBeenCalledWith({ quietHours: { start: '21:30' } });
});

it('Monitor lists the real displays and stores the stable id', async () => {
  h.displays.mockResolvedValue([
    { id: 'D1', name: 'D1', width: 1920, height: 1080, x: 0, y: 0, scale: 1, primary: true },
    { id: 'D2', name: 'D2', width: 1280, height: 1024, x: 1920, y: 0, scale: 1, primary: false },
  ]);
  const save = vi.fn();
  render(MonitorRow, save);
  await h.effects[0]!();
  await vi.waitFor(() => expect(h.state.some((s) => Array.isArray(s) && s.length === 2)).toBe(true));
  const select = render(MonitorRow, save).find((n) => n.type === 'select')!;
  expect(select.props.value).toBe('D1'); // nothing saved yet → the main display
  select.props.onChange({ target: { value: 'D2' } });
  expect(save).toHaveBeenCalledWith({ monitor: 'D2' });
});

it('Monitor outside the desktop app offers the main display only', () => {
  const select = render(MonitorRow).find((n) => n.type === 'select')!;
  expect([select.props.children].flat(2).filter(Boolean)).toHaveLength(1);
});

it('Sleep when fullscreen is one switch', () => {
  const save = vi.fn();
  const sw = render(SleepRow, save).find((n) => n.props?.role === 'switch')!;
  expect(sw.props['aria-checked']).toBe(true);
  sw.props.onClick();
  expect(save).toHaveBeenCalledWith({ sleepWhenFullscreen: false });
});

it('Size saves the slider value', () => {
  const save = vi.fn();
  const slider = render(SizeRow, save).find((n) => n.type === 'input' && n.props.type === 'range')!;
  slider.props.onChange({ target: { value: '1.5' } });
  slider.props.onPointerUp({ currentTarget: { value: '1.5' } });
  expect(save).toHaveBeenCalledWith({ size: 1.5 });
});

const LOCKED = 'Unlocks with desktop mode, which is coming soon.';
const renderLocked = (Row: any, save = vi.fn()) => { h.slot = 0; return elements(Row({ prefs, save, locked: LOCKED })); };

it('a locked Monitor shows its line and its saved value, and cannot be changed', () => {
  const save = vi.fn();
  const nodes = renderLocked(MonitorRow, save);
  expect(nodes.some((n) => text(n) === LOCKED)).toBe(true);
  const select = nodes.find((n) => n.type === 'select')!;
  expect(select.props.disabled).toBe(true);
  select.props.onChange({ target: { value: 'D2' } });
  expect(save).not.toHaveBeenCalled();
});

it('a locked Sleep when fullscreen shows its line and its saved value, and cannot be switched', () => {
  const save = vi.fn();
  const nodes = renderLocked(SleepRow, save);
  expect(nodes.some((n) => text(n) === LOCKED)).toBe(true);
  const sw = nodes.find((n) => n.props?.role === 'switch')!;
  expect(sw.props['aria-checked']).toBe(true); // the saved value is still shown
  expect(sw.props.disabled).toBe(true);
  sw.props.onClick();
  expect(save).not.toHaveBeenCalled();
});

it('a row that is not locked shows no lock line', () => {
  expect(render(SleepRow).some((n) => text(n) === LOCKED)).toBe(false);
  expect(render(SleepRow).find((n) => n.props?.role === 'switch')!.props.disabled).toBe(false);
});
