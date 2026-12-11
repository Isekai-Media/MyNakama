/** About's logs and bug report: the security question first, the private route on yes, and what the
 *  file holds said before it is shared. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0, save: vi.fn(), reveal: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = initial; return [h.state[i], (v: any) => { h.state[i] = v; }]; },
}));
vi.mock('../../../api/logs.ts', () => ({ saveBugReport: h.save, revealLogs: h.reveal }));
import { Btn } from '@nakama/kit';
import { LogsActions, LOGS_WORDS, reportLines } from './LogsActions.tsx';
import type { BugReportWritten } from '@nakama/contracts/logs';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const render = () => { h.slot = 0; return elements(LogsActions({ show: (path) => path })); };
const buttons = () => render().filter((n) => n.type === Btn).map((n) => n.props.children as string);
const press = (label: string) => render().find((n) => n.type === Btn && n.props.children === label)!.props.onClick();
const text = () => render().flatMap((n) => (typeof n.props?.children === 'string' ? [n.props.children] : Array.isArray(n.props?.children) ? n.props.children.filter((c: unknown) => typeof c === 'string') : [])).join('\n');

const written = (kind: 'public-issue' | 'private-security'): BugReportWritten => ({
  ok: true, path: 'C:/data/bug-reports/nakama-bug-report.txt', folder: 'C:/data/bug-reports', bytes: 2048,
  contents: ['The last log files', 'The load timeline'], mayHoldConversation: true, cut: false,
  share: { kind, text: kind === 'private-security' ? 'Report it privately, as SECURITY.md says.' : 'Attach this file to a new issue.' }, wordingDraft: true,
});

beforeEach(() => { h.state = []; h.save.mockReset(); h.reveal.mockReset().mockResolvedValue(undefined); });

it('About has Open logs folder and Save a bug report', () => {
  expect(buttons()).toEqual([LOGS_WORDS.open, LOGS_WORDS.save]);
  press(LOGS_WORDS.open);
  expect(h.reveal).toHaveBeenCalledWith('logs');
});

it('Save a bug report asks first whether this is a security problem, and writes nothing until answered', () => {
  press(LOGS_WORDS.save);
  expect(text()).toContain(LOGS_WORDS.ask);
  expect(buttons()).toEqual([LOGS_WORDS.yes, LOGS_WORDS.no, LOGS_WORDS.cancel]);
  expect(h.save).not.toHaveBeenCalled();
});

it('on yes it points at the private route, never at public issues, and says what the file holds first', async () => {
  h.save.mockResolvedValue(written('private-security'));
  press(LOGS_WORDS.save);
  press(LOGS_WORDS.yes);
  await vi.waitFor(() => expect(h.save).toHaveBeenCalledWith(true));
  await vi.waitFor(() => expect(text()).toContain('SECURITY.md'));
  const shown = text();
  expect(shown).toContain(LOGS_WORDS.mayHold);
  expect(shown).toContain(LOGS_WORDS.notPublic);
  expect(shown).not.toMatch(/new issue/i);
  expect(shown.indexOf(LOGS_WORDS.mayHold)).toBeLessThan(shown.indexOf('SECURITY.md'));
});

it('on no it saves a normal report, with the same warning and the public route', async () => {
  h.save.mockResolvedValue(written('public-issue'));
  press(LOGS_WORDS.save);
  press(LOGS_WORDS.no);
  await vi.waitFor(() => expect(h.save).toHaveBeenCalledWith(false));
  await vi.waitFor(() => expect(text()).toContain('Attach this file to a new issue.'));
  expect(text()).toContain(LOGS_WORDS.mayHold);
  press(LOGS_WORDS.openReport);
  expect(h.reveal).toHaveBeenCalledWith('bug-reports');
});

it('a report that could not be written is one plain sentence', async () => {
  h.save.mockRejectedValue(new Error('The bug report could not be saved.'));
  press(LOGS_WORDS.save);
  press(LOGS_WORDS.no);
  await vi.waitFor(() => expect(render().some((n) => n.props?.role === 'alert' && n.props.children === 'The bug report could not be saved.')).toBe(true));
});

it('the lines say what the file holds and that the words are drafts', () => {
  const lines = reportLines(written('private-security'));
  expect(lines.holds).toEqual(['The last log files', 'The load timeline']);
  expect(lines.privateRoute).toBe(true);
  expect(lines.draft).toBe(LOGS_WORDS.draft);
});
