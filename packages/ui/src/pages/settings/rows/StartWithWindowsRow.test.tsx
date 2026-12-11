/** The Start with Windows row: one visible switch with one plain line, off until the
 *  user turns it on, never written by just showing the page, and a locked row says why. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Toggle } from '@nakama/kit';

const mocks = vi.hoisted(() => ({ read: vi.fn(), set: vi.fn() }));
vi.mock('../../../lib/startWithWindows.ts', async (original) => ({
  ...(await original<typeof import('../../../lib/startWithWindows.ts')>()),
  readStartWithWindows: mocks.read,
  setStartWithWindows: mocks.set,
}));
import { START_WITH_WINDOWS_DEFAULT } from '../../../lib/startWithWindows.ts';
import { START_WITH_WINDOWS_LINE, StartWithWindowsRow, StartWithWindowsView } from './StartWithWindowsRow.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  const rendered = typeof node.type === 'function' && node.type !== Toggle ? node.type(node.props) : null;
  return [node, ...elements(rendered ?? node.props?.children), ...elements(node.props?.control), ...elements(node.props?.note)];
}
const toggleOf = (node: ReactElement) => elements(node).find((n) => n.type === Toggle)!;

beforeEach(() => vi.clearAllMocks());

it('one visible switch, titled plainly, with one line saying what it does', () => {
  const html = renderToStaticMarkup(<StartWithWindowsView state={{ on: false, allowed: true, reason: null }} onChange={() => undefined} />);
  expect(html).toContain('Start with Windows');
  expect(html).toContain(START_WITH_WINDOWS_LINE);
  expect(START_WITH_WINDOWS_LINE.split('. ').length).toBe(1);
  expect(html.match(/role="switch"/g)).toHaveLength(1);
});

it('showing the row never writes anything: before the shell answers it reads the default, off', () => {
  const html = renderToStaticMarkup(<StartWithWindowsRow />);
  expect(START_WITH_WINDOWS_DEFAULT).toBe(false);
  expect(html).toContain('Start with Windows');
  expect(mocks.set).not.toHaveBeenCalled();
});

it('the switch hands the user\'s choice on, on and off', () => {
  const onChange = vi.fn();
  toggleOf(StartWithWindowsView({ state: { on: false, allowed: true, reason: null }, onChange }) as ReactElement).props.onChange(true);
  toggleOf(StartWithWindowsView({ state: { on: true, allowed: true, reason: null }, onChange }) as ReactElement).props.onChange(false);
  expect(onChange.mock.calls).toEqual([[true], [false]]);
});

it('a build that may not register (a developer build, or a browser) shows the switch locked and says why', () => {
  const onChange = vi.fn();
  const reason = 'A developer build never adds itself to Windows start. The installed app can.';
  const view = StartWithWindowsView({ state: { on: false, allowed: false, reason }, onChange }) as ReactElement;
  const toggle = toggleOf(view);
  expect(toggle.props.disabled).toBe(true);
  expect(toggle.props.onChange).toBeUndefined();
  expect(renderToStaticMarkup(view)).toContain(reason);
});

it('a failure to change it is said on the row, never hidden', () => {
  const html = renderToStaticMarkup(<StartWithWindowsView state={{ on: false, allowed: true, reason: null }} error="Windows would not add Nakama to start (error 5)." onChange={() => undefined} />);
  expect(html).toContain('Windows would not add Nakama to start (error 5).');
});
