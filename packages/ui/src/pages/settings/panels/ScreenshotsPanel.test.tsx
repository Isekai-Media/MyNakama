/** Settings → Screenshots: the one folder, its counts, the notice, Open folder and the keep-the-last-N-days switch. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p, isTauri: () => false }));
vi.mock('../../../store/settings.ts', () => ({ useSettings: (pick: (s: unknown) => unknown) => pick({ snapshot: null }) }));
import { Btn, Select, TextField } from '@nakama/kit';
import { SCREENSHOT_NOTICE } from '@nakama/contracts/obs';
import { displayPath } from '../../../lib/displayPath.ts';
import type { ScreenshotsStatus } from '../../../api/screenshots.ts';
import { KEEP_DAYS_WHEN_ON, LOOK_WIDTH_CHOICES, LOOK_WIDTH_LABEL, OPEN_FOLDER, SCREENSHOTS_FAILED, ScreenshotsCard, countLine, parseKeepDays } from './ScreenshotsPanel.tsx';
import { SCREENSHOTS_PANEL_ROUTE, noticeSettled, screenshotIssue } from './screenshotNotice.ts';
import { SETTINGS_PANELS, panelById } from './registry.ts';
import { Switch } from '../rows/Row.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function' && node.type !== Btn && node.type !== TextField && node.type !== Switch && node.type !== Select) return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('');
const all = (tree: ReactElement<any>) => elements(tree).map(text).join(' | ');

const dataDir = ['C:', 'Users', ['q', 'x'].join(''), '.nakama'].join('\\');
const STATUS: ScreenshotsStatus = { path: `${dataDir}\\screenshots\\obs`, count: 3, bytes: 2048, days: 2, keepDays: null, lookWidth: 1280, noticeDue: false };
const card = (over: Partial<Parameters<typeof ScreenshotsCard>[0]> = {}) => ScreenshotsCard({
  status: STATUS, failed: false, busy: false, error: null, onReveal: () => undefined, onKeep: () => undefined,
  show: (p) => displayPath(p, { dataDir }), ...over,
});

it('shows the folder from the data folder (never the home folder), the counts and the one-line notice', () => {
  const words = all(card());
  expect(words).toContain(['Nakama data', 'screenshots', 'obs'].join(' › '));
  expect(words).not.toContain('Users');
  expect(words).toContain('3 screenshots · 2.0 KB · 2 days');
  expect(words).toContain(SCREENSHOT_NOTICE);
  expect(SCREENSHOT_NOTICE).toBe('Every screenshot Nakama takes is saved here. Delete any time.');
});

it('Open folder calls the reveal, and keep-everything is the default with no day field', () => {
  let revealed = 0;
  const tree = card({ onReveal: () => { revealed++; } });
  const open = elements(tree).find((n) => n.type === Btn && text(n) === OPEN_FOLDER)!;
  open.props.onClick();
  expect(revealed).toBe(1);
  expect(elements(tree).find((n) => n.type === Switch)!.props.on).toBe(false);
  expect(elements(tree).some((n) => n.type === TextField)).toBe(false);
});

it('switching delete-old-days on asks for the default days; off asks for null', () => {
  const asked: Array<number | null> = [];
  elements(card({ onKeep: (d) => asked.push(d) })).find((n) => n.type === Switch)!.props.onChange(true);
  elements(card({ status: { ...STATUS, keepDays: 7 }, onKeep: (d) => asked.push(d) })).find((n) => n.type === Switch)!.props.onChange(false);
  expect(asked).toEqual([KEEP_DAYS_WHEN_ON, null]);
});

it('the day field commits a whole number inside the limits, and puts back anything else', () => {
  const asked: number[] = [];
  const field = elements(card({ status: { ...STATUS, keepDays: 7 }, onKeep: (d) => asked.push(d!) })).find((n) => n.type === TextField)!;
  const box = { value: '' };
  field.props.onCommit('14', box);
  for (const bad of ['0', '-2', '1.5', 'abc', '99999']) { box.value = bad; field.props.onCommit(bad, box); expect(box.value).toBe('7'); }
  field.props.onCommit('7', box);
  expect(asked).toEqual([14]);
  expect(parseKeepDays(' 30 ')).toBe(30);
  expect(parseKeepDays('')).toBeNull();
});

it('says when the folder could not be read, and the counts read in the singular', () => {
  expect(all(card({ status: null, failed: true }))).toContain(SCREENSHOTS_FAILED);
  expect(countLine({ count: 1, bytes: 0, days: 1 })).toBe('1 screenshot · 0 B · 1 day');
});

it('is a Settings → More row', () => {
  expect(panelById('screenshots')?.title).toBe('Screenshots');
  expect(SETTINGS_PANELS.filter((p) => p.id === 'screenshots')).toHaveLength(1);
});

it('the first-screenshot notice is one info notice that leads to the panel, only while it is due', () => {
  expect(screenshotIssue(null)).toBeNull();
  expect(screenshotIssue({ noticeDue: false })).toBeNull();
  const issue = screenshotIssue({ noticeDue: true })!;
  expect(issue.severity).toBe('info');
  expect(issue.detail).toContain(SCREENSHOT_NOTICE);
  expect(issue.fix?.to).toBe(SCREENSHOTS_PANEL_ROUTE);
  expect(noticeSettled({ count: 0, noticeDue: false })).toBe(false);
  expect(noticeSettled({ count: 2, noticeDue: true })).toBe(false);
  expect(noticeSettled({ count: 2, noticeDue: false })).toBe(true);
});

it('the Look picture size: a choice of widths, 1280 the HUD-readable default, and a pick asks for that width', () => {
  const asked: number[] = [];
  const tree = card({ onWidth: (w) => asked.push(w) });
  const select = elements(tree).find((n) => n.type === Select)!;
  expect(select.props.label).toBe(LOOK_WIDTH_LABEL);
  expect(select.props.value).toBe('1280');
  expect(LOOK_WIDTH_CHOICES.map((c) => c.id)).toEqual(['768', '1024', '1280', '1600', '1920']);
  select.props.onChange('1600');
  expect(asked).toEqual([1600]);
  expect(elements(card()).some((n) => n.type === Select)).toBe(false);
});
