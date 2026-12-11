/** The notebook in one turn: a note shows in Memory the moment it is written, with no reload. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NotebookTree } from '../../api/notebook.ts';
import { MEMORY_POLL_MS } from '../memory/poll.ts';
import { entryWhen } from './notebookView.ts';
import { openIsStale, watchNotebook } from './liveNotebook.ts';

const tree = (files: NotebookTree['files']): NotebookTree => ({ files, folders: ['projects'], active: null, askBeforeKeeping: true, reminders: [] });
const doc = () => ({ visibilityState: 'visible', addEventListener: vi.fn(), removeEventListener: vi.fn() });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('a note the voice writes shows on the next read, with no reload; an unchanged tree is not handed on again', async () => {
  const one = tree([{ path: 'projects/cool-games', ext: 'md', bytes: 10, updated: 1 }]);
  const two = tree([...one.files, { path: 'projects/test-note', ext: 'md', bytes: 12, updated: 2 }]);
  const reads = [one, one, two];
  const seen: NotebookTree[] = [];
  const stop = watchNotebook({ doc: doc(), read: async () => reads.shift() ?? two, onTree: (t) => seen.push(t) });
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS * 3 + 50);
  expect(seen.map((t) => t.files.map((f) => f.path))).toEqual([['projects/cool-games'], ['projects/cool-games', 'projects/test-note']]);
  stop();
});

it('a hidden page reads nothing', async () => {
  const read = vi.fn(async () => tree([]));
  const stop = watchNotebook({ doc: { ...doc(), visibilityState: 'hidden' }, read, onTree: () => undefined });
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS * 3);
  expect(read).not.toHaveBeenCalled();
  stop();
});

it('the open file is read again when the voice adds to it', () => {
  const open = { path: 'projects/cool-games', ext: 'md' as const, bytes: 10, updated: 1, text: 'x' };
  expect(openIsStale(open, tree([{ path: 'projects/cool-games', ext: 'md', bytes: 40, updated: 5 }]))).toBe(true);
  expect(openIsStale(open, tree([{ path: 'projects/cool-games', ext: 'md', bytes: 10, updated: 1 }]))).toBe(false);
  expect(openIsStale(null, tree([]))).toBe(false);
});

it('a line the companion\'s words carried is shown as by the companion', () => {
  expect(entryWhen('- 2026-11-20 10:20 (companion): Spellblade, Elementalist')).toEqual({ when: '2026-11-20 10:20', by: 'companion', text: 'Spellblade, Elementalist' });
});
