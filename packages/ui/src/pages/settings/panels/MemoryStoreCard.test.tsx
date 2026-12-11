/** Settings → Notes folder, the memory store's card (memory slice R5): where the one file is, how big, how many
 *  rows; the switch that stops the saving of what is said; and, when its folder is cloud-synced, a yellow warning with
 *  one click to Nakama's private folder, whose path is shown. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
import { MemoryStoreCard } from './KnowledgePanel.tsx';
import { CLOUD_STORE_WARNING, MOVE_TO_PRIVATE, SAVING_LABEL, SAVING_OFF_NOTE, STORE_IN_PRIVATE, STORE_OFF_LINE, privateLine, storeLine } from './knowledgeView.ts';
import type { RecordStatus } from '../../../api/record.ts';
import { displayPath } from '../../../lib/displayPath.ts';

// A home folder built from parts: no real name is written here.
const user = ['o', 'r', 'r', 'i', 'n'].join('');
const home = ['C:', 'Users', user].join('\\');
const bases = { nakamaFolder: `${home}\\Documents\\Nakama`, dataDir: `${home}\\.nakama` };
const show = (p: string) => displayPath(p, bases);

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('');
const all = (tree: ReactElement<any> | null) => elements(tree).map(text).join(' | ');
const find = (tree: ReactElement<any> | null, type: string) => elements(tree).filter((n) => n.type === type);

type On = Extract<RecordStatus, { on: true }>;
const status = (over: Partial<On> = {}): On => ({
  on: true, path: `${home}\\Documents\\Nakama\\nakama-memory.db`, bytes: 48_300, rows: 1234, lastSavedAt: 1, waiting: 0, failed: 0, dropped: 0, state: 'ok',
  saving: true, location: 'folder', cloud: false, privatePath: `${home}\\.nakama\\knowledge\\nakama-memory.db`, ...over,
});
const card = (s: RecordStatus | null, over: Partial<Parameters<typeof MemoryStoreCard>[0]> = {}) =>
  MemoryStoreCard({ status: s, busy: false, error: null, onSaving: () => {}, onMove: () => {}, show, ...over });

it('shows the database file: where it is (from the Nakama folder, never the home folder), its size and its rows', () => {
  const t = all(card(status()));
  expect(storeLine(status())).toBe('47.2 KB · 1234 rows');
  expect(t).toContain('Nakama folder › nakama-memory.db');
  expect(t).not.toContain(user);
  expect(t).toContain('47.2 KB · 1234 rows');
  expect(storeLine(status({ rows: 1 }))).toBe('47.2 KB · 1 row');
});

it('the switch is on by default, turns the saving off, and says plainly that hides are still kept', () => {
  const onSaving = vi.fn();
  const on = card(status(), { onSaving });
  const box = elements(on).find((n) => n.props?.role === 'switch')!;
  expect(box.props['aria-checked']).toBe(true);
  expect(all(on)).toContain(SAVING_LABEL);
  expect(all(on)).not.toContain(SAVING_OFF_NOTE);
  box.props.onClick();
  expect(onSaving).toHaveBeenCalledWith(false);
  const off = card(status({ saving: false }));
  expect(elements(off).find((n) => n.props?.role === 'switch')!.props['aria-checked']).toBe(false);
  expect(all(off)).toContain(SAVING_OFF_NOTE);
  expect(SAVING_OFF_NOTE).toMatch(/hide/i);
});

it('a cloud-synced folder shows an attention warning and one click to the private folder, whose path is shown', () => {
  const onMove = vi.fn();
  const tree = card(status({ cloud: true }), { onMove });
  const warning = elements(tree).find((n) => text(n) === CLOUD_STORE_WARNING)!;
  expect(warning.props.role).toBe('status');
  expect(warning.props.className).toContain('text-attention'); // the kit's role, not a colour
  expect(all(tree)).toContain(privateLine(status(), show));
  expect(privateLine(status(), show)).toContain('Nakama data › knowledge › nakama-memory.db');
  expect(all(tree)).not.toContain(user);
  const moves = find(tree, 'button').filter((b) => text(b) === MOVE_TO_PRIVATE);
  expect(moves).toHaveLength(1);
  moves[0]!.props.onClick();
  expect(onMove).toHaveBeenCalledOnce();
});

it('no warning and no move when the folder is not synced, or once the file is in the private folder', () => {
  for (const s of [status(), status({ location: 'private', cloud: false })]) {
    const t = all(card(s));
    expect(t).not.toContain(CLOUD_STORE_WARNING);
    expect(find(card(s), 'button').filter((b) => text(b) === MOVE_TO_PRIVATE)).toEqual([]);
  }
  expect(all(card(status({ location: 'private' })))).toContain(STORE_IN_PRIVATE);
});

it('a move that was refused says why, and a busy card cannot be clicked twice', () => {
  const tree = card(status({ cloud: true }), { busy: true, error: 'a file is already there; it was not replaced' });
  expect(all(tree)).toContain('a file is already there; it was not replaced');
  expect(find(tree, 'button').every((b) => b.props.disabled)).toBe(true);
  expect(elements(tree).find((n) => n.props?.role === 'switch')!.props.disabled).toBe(true);
});

it('says so when the store is not running, and draws nothing before the first read', () => {
  expect(all(card({ on: false }))).toContain(STORE_OFF_LINE);
  expect(card(null)).toBeNull();
});

it('the yellow is the theme token everywhere in the panel: no colour is written by hand', () => {
  const source = readFileSync(fileURLToPath(new URL('./KnowledgePanel.tsx', import.meta.url)), 'utf8');
  expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|yellow|amber/);
});
