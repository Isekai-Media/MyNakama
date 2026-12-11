/** General: the name at the top (Stream mode moved to the Streamer tab), then the main topics that open in
 *  place, no "more" link and no separate list page; the cost line and the danger zone stay last. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ snapshot: null as any, save: vi.fn(), reset: vi.fn(), query: '', open: null as null | readonly string[], setOpen: vi.fn() }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (v: any) => [h.open ?? (typeof v === 'function' ? v() : v), h.setOpen],
  useEffect: () => undefined,
}));
vi.mock('react-router-dom', () => ({ useSearchParams: () => [new URLSearchParams(h.query)] }));
vi.mock('../../store/settings.ts', () => ({
  useSettings: (pick: (s: any) => unknown) => pick({ snapshot: h.snapshot, save: h.save, resetCompanion: h.reset, error: null }),
}));
vi.mock('../../shell/AppLink.tsx', () => ({ AppLink: function AppLink() { return null; } }));
vi.mock('../overview/StreamModeSwitch.tsx', () => ({ StreamModeSwitch: function StreamModeSwitch() { return null; } }));
vi.mock('./rows/NameRow.tsx', () => ({ NameRow: function NameRow() { return null; } }));
vi.mock('./CostLine.tsx', () => ({ CostLine: function CostLine() { return null; } }));
import { FirstScreen } from './FirstScreen.tsx';
import { TopicList } from './TopicList.tsx';
import { GENERAL_TOPICS } from './topics.ts';
import { MonitorRow } from './rows/MonitorRow.tsx';
import { SleepRow } from './rows/SleepRow.tsx';
import { SizeRow } from './rows/SizeRow.tsx';
import { QuietHoursRow } from './rows/QuietHoursRow.tsx';
import { ResetRow } from './rows/ResetRow.tsx';
import { CostLine } from './CostLine.tsx';
import { AppLink } from '../../shell/AppLink.tsx';
import { StreamModeSwitch } from '../overview/StreamModeSwitch.tsx';
import { NameRow } from './rows/NameRow.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
const prefs = { size: 1, monitor: null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, sleepWhenFullscreen: true };

beforeEach(() => {
  h.snapshot = { settings: { companion: prefs } };
  h.save.mockReset();
  h.setOpen.mockReset();
  h.query = '';
  h.open = null;
});

it('General holds no Stream mode switch: it moved to the Streamer tab, and the name is the first thing', () => {
  const page = FirstScreen() as ReactElement<any>;
  const nodes = elements(page.props.children);
  expect(nodes.some((n) => n.type === StreamModeSwitch)).toBe(false);
  expect(nodes[0]!.props.title).toBe('You');
});

it('the name follows, in its own group "You", above the topics', async () => {
  const { RowGroup } = await import('@nakama/kit');
  const nodes = elements(FirstScreen());
  const you = nodes.find((n) => n.type === RowGroup && n.props.title === 'You')!;
  expect(elements(you.props.children).some((n) => n.type === NameRow)).toBe(true);
  expect(nodes.indexOf(you)).toBeLessThan(nodes.findIndex((n) => n.type === TopicList));
});

it('shows the main topics, all closed on a plain visit', () => {
  const list = elements(FirstScreen()).find((n) => n.type === TopicList)!;
  expect(list.props.topics).toBe(GENERAL_TOPICS);
  expect(list.props.open).toEqual([]);
});

it('there is no "more" link and no list page', () => {
  const nodes = elements(FirstScreen());
  expect(nodes.filter((n) => n.type === AppLink)).toHaveLength(0);
  expect(nodes.some((n) => /\bmore\b/i.test(text(n)))).toBe(false);
});

it('an address naming a topic opens it in place (the old /settings/more/<x> addresses land here)', () => {
  h.query = 'topic=voice';
  expect(elements(FirstScreen()).find((n) => n.type === TopicList)!.props.open).toEqual(['voice']);
  h.query = 'topic=nope';
  expect(elements(FirstScreen()).find((n) => n.type === TopicList)!.props.open).toEqual([]);
});

it('opening and closing a topic keeps the others as they are', () => {
  h.open = ['brain'];
  const list = elements(FirstScreen()).find((n) => n.type === TopicList)!;
  list.props.onToggle('voice', true);
  expect(h.setOpen.mock.calls[0]![0](['brain'])).toEqual(['brain', 'voice']);
  list.props.onToggle('brain', false);
  expect(h.setOpen.mock.calls[1]![0](['brain', 'voice'])).toEqual(['voice']);
});

it('Size and Quiet hours are no longer loose on General: they sit in the Companion topic', () => {
  const types = elements(FirstScreen()).map((n) => n.type);
  expect(types).not.toContain(SizeRow);
  expect(types).not.toContain(QuietHoursRow);
});

it('the cost line and Reset, alone in the danger zone, stay last', async () => {
  const { DangerZone } = await import('@nakama/kit');
  const nodes = elements(FirstScreen());
  expect(nodes.some((n) => n.type === CostLine)).toBe(true);
  const zone = nodes.find((n) => n.type === DangerZone)!;
  expect(elements(zone.props.children).map((n) => n.type)).toEqual([ResetRow]);
});

it('Reset saves its change as a companion patch', () => {
  const reset = elements(FirstScreen()).find((n) => n.type === ResetRow)!;
  expect(reset.props.prefs).toEqual(prefs);
  reset.props.save({ size: 1.5 });
  expect(h.save).toHaveBeenCalledWith({ companion: { size: 1.5 } });
});

it('the desktop-only settings (Monitor, Sleep when fullscreen) are not on General', () => {
  const types = elements(FirstScreen()).map((n) => n.type);
  expect(types).not.toContain(MonitorRow);
  expect(types).not.toContain(SleepRow);
});

it('waits for the settings before showing the topics', () => {
  h.snapshot = null;
  expect(elements(FirstScreen()).some((n) => n.type === TopicList)).toBe(false);
});
