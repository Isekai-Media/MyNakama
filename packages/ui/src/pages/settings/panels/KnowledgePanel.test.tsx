/** Settings → Notes folder (KR2): where the companion's second brain lives, its size, a plain notice when the folder
 *  is flagged or the session fell back; a path change through Move / Copy / Start fresh (none chosen for you, and the old
 *  folder is never deleted); a refusal with its reason and the folder to use instead; Reveal. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p, isTauri: () => false }));
vi.mock('../../../store/settings.ts', () => ({ useSettings: (pick: (s: unknown) => unknown) => pick({ snapshot: null }) }));
import { KnowledgeChangeDialog, KnowledgeStatusCard, NotesLocationRow, runChange } from './KnowledgePanel.tsx';
import { ListRow } from '@nakama/kit';
import { displayPath } from '../../../lib/displayPath.ts';
import { MODE_COPY, OLD_FOLDER_KEPT, formatBytes, knowledgeNotices, pathLine } from './knowledgeView.ts';
import { KnowledgeRefusal, type KnowledgeView } from '../../../api/knowledge.ts';
import { SETTINGS_PANELS } from './registry.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('');
const all = (tree: ReactElement<any>) => elements(tree).map(text).join(' | ');
const buttons = (tree: ReactElement<any>) => elements(tree).filter((n) => n.type === 'button');
const modeRows = (tree: ReactElement<any>) => elements(tree).filter((n) => n.type === ListRow);
/** The panel says the notes folder by its name: no base but the data folder (none here), so the last segment. */
const show = (p: string) => displayPath(p, {});
// A home folder built from parts: no real name is written here.
const user = ['h', 'a', 'z', 'e', 'l'].join('');
const home = ['C:', 'Users', user].join('\\');

const view = (over: Partial<KnowledgeView> = {}): KnowledgeView => ({
  root: `${home}\\Documents\\Nakama`, configured: null, isDefault: true, valid: true, flags: [], fallback: false,
  notes: 12, bytes: 48_300, defaultRoot: `${home}\\Documents\\Nakama`, ...over,
});

it('the Settings row is there, plain and one sentence', () => {
  const row = SETTINGS_PANELS.find((p) => p.id === 'knowledge');
  expect(row?.title).toBe('Notes folder');
});

it('the card shows the folder (Default and the folder by its name), the note count and the size', () => {
  const tree = KnowledgeStatusCard({ view: view(), failed: false, revealing: false, onReveal: () => {}, show });
  const t = all(tree);
  expect(t).toContain(pathLine(view(), show));
  expect(pathLine(view(), show)).toBe('Default · Nakama');
  expect(t).toContain('12 notes');
  expect(t).toContain(formatBytes(48_300));
  expect(formatBytes(48_300)).toBe('47.2 KB');
  expect(pathLine(view({ isDefault: false, configured: 'D:\\Notes', root: 'D:\\Notes' }), show)).toBe('Notes');
  expect(pathLine(view({ isDefault: false, configured: 'D:\\.nakama\\knowledge', root: 'D:\\.nakama\\knowledge' }), (p) => displayPath(p, { dataDir: 'D:\\.nakama' }))).toBe('Nakama data › knowledge');
});

it('a flagged folder or a session fallback is said in plain words', () => {
  expect(knowledgeNotices(view(), show)).toEqual([]);
  expect(knowledgeNotices(view({ flags: ['removable'] }), show)[0]).toMatch(/removable drive/);
  expect(knowledgeNotices(view({ flags: ['cloud'] }), show)[0]).toMatch(/OneDrive/);
  const fb = knowledgeNotices(view({ fallback: true, valid: false, configured: 'E:\\Stick', reason: 'the folder does not exist' }), show);
  expect(fb[0]).toContain('Stick');
  expect(fb[0]).not.toContain('E:');
  expect(fb[0]).toContain('the folder does not exist');
  const tree = KnowledgeStatusCard({ view: view({ flags: ['cloud'] }), failed: false, revealing: false, onReveal: () => {}, show });
  expect(all(tree)).toContain(knowledgeNotices(view({ flags: ['cloud'] }), show)[0]!);
});

it('Reveal is one button that calls the reveal action', () => {
  const onReveal = vi.fn();
  const tree = KnowledgeStatusCard({ view: view(), failed: false, revealing: false, onReveal });
  buttons(tree).find((b) => text(b).startsWith('Show in'))!.props.onClick();
  expect(onReveal).toHaveBeenCalledOnce();
});

it('the dialog offers Move, Copy and Start fresh, none chosen for you, and says the old folder is kept', () => {
  const onChoose = vi.fn();
  const tree = KnowledgeChangeDialog({ path: 'D:\\Notes', busy: false, refusal: null, onChoose, onCancel: () => {}, onUseSuggestion: () => {} });
  expect(all(tree)).toContain(OLD_FOLDER_KEPT);
  const modes = modeRows(tree);
  expect(modes.map((r) => r.props.title)).toEqual(['Move', 'Copy', 'Start fresh']);
  expect(modes.every((r) => r.props.state === undefined)).toBe(true); // no mode looks pre-selected: the same row, no mark
  for (const r of modes) r.props.onOpen();
  expect(onChoose.mock.calls.map((c) => c[0])).toEqual(['move', 'copy', 'fresh']);
  for (const m of ['move', 'copy', 'fresh'] as const) expect(all(tree)).toContain(MODE_COPY[m].sentence);
});

it.each(['move', 'copy', 'fresh'] as const)('choosing %s posts that mode for the typed path', async (mode) => {
  const change = vi.fn(async () => ({ ok: true as const, mode, root: 'D:\\Notes', copied: 1, flags: [] }));
  expect(await runChange('  D:\\Notes  ', mode, { change })).toMatchObject({ ok: true });
  expect(change).toHaveBeenCalledWith('D:\\Notes', mode);
});

it('an empty path means the default folder', async () => {
  const change = vi.fn(async () => ({ ok: true as const, mode: 'copy' as const, root: 'x', copied: 0, flags: [] }));
  await runChange('   ', 'copy', { change });
  expect(change).toHaveBeenCalledWith(null, 'copy');
});

it('a refusal shows the daemon\u2019s reason, and offers its suggested folder in one click', async () => {
  const change = vi.fn(async () => { throw new KnowledgeRefusal('the folder already holds other files', 'not_empty', 'D:\\Notes\\Nakama'); });
  const result = await runChange('D:\\Notes', 'copy', { change });
  expect(result).toEqual({ ok: false, message: 'the folder already holds other files', suggest: 'D:\\Notes\\Nakama' });
  const onUseSuggestion = vi.fn();
  const tree = KnowledgeChangeDialog({ path: 'D:\\Notes', busy: false, refusal: result.ok ? null : result, onChoose: () => {}, onCancel: () => {}, onUseSuggestion });
  expect(all(tree)).toContain('the folder already holds other files');
  buttons(tree).find((b) => text(b) === 'Use Nakama instead')!.props.onClick();
  expect(onUseSuggestion).toHaveBeenCalledWith('D:\\Notes\\Nakama');
});

it('a busy dialog takes no second choice', () => {
  const tree = KnowledgeChangeDialog({ path: 'D:\\Notes', busy: true, refusal: null, onChoose: () => {}, onCancel: () => {}, onUseSuggestion: () => {} });
  expect(modeRows(tree).every((r) => r.props.onOpen === undefined)).toBe(true);
});

it('the notes location row: a typed folder in the kit field, a picked one by its name with a way back to typing', () => {
  const onType = vi.fn();
  const typed = NotesLocationRow({ draft: '', picked: null, busy: false, onType, onPick: () => {}, onClearPick: () => {}, onChange: () => {}, show });
  const field = elements(typed).find((n) => n.props?.['data-kit'] === 'text-field')!;
  field.props.onChange({ target: { value: 'D:\\Notes' } });
  expect(onType).toHaveBeenCalledWith('D:\\Notes');
  const onClearPick = vi.fn();
  const chosen = NotesLocationRow({ draft: '', picked: `${home}\\Stream notes`, busy: false, onType, onPick: () => {}, onClearPick, onChange: () => {}, show });
  expect(all(chosen)).toContain('Stream notes');
  buttons(chosen).find((b) => text(b) === 'Type a folder instead')!.props.onClick();
  expect(onClearPick).toHaveBeenCalledOnce();
});

it('no rendered part of the notes panel holds the home folder: the folder, a notice, the dialog, a suggestion, a pick', () => {
  const trees = [
    KnowledgeStatusCard({ view: view({ fallback: true, configured: `${home}\\Gone`, flags: ['cloud', 'removable'] }), failed: false, revealing: false, onReveal: () => {}, show }),
    KnowledgeChangeDialog({ path: `${home}\\New notes`, busy: false, refusal: { message: 'not empty', suggest: `${home}\\New notes\\Nakama` }, onChoose: () => {}, onCancel: () => {}, onUseSuggestion: () => {}, show }),
    NotesLocationRow({ draft: '', picked: `${home}\\Picked`, busy: false, onType: () => {}, onPick: () => {}, onClearPick: () => {}, onChange: () => {}, show }),
  ];
  for (const tree of trees) {
    const words = all(tree);
    expect(words).not.toContain(home);
    expect(words).not.toContain(user);
  }
});
