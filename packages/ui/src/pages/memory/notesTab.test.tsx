/** Memory → Notes, round 2 (2026-11-25: "the notes section should show the pillars"). */
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import type { IndexedNote } from '@nakama/contracts/secondBrain';
import { countLine, dayNotes, dayOf, pillarViews } from './notesView.ts';

const note = (path: string, over: Partial<IndexedNote> = {}): IndexedNote => {
  const parts = path.split('/');
  return { root: 'notes', path, title: parts.at(-1)!.replace('.md', ''), kind: null, pillar: parts[0]!, thread: parts.length > 2 ? parts.slice(1, -1).join('/') : null,
    pillars: { [parts[0]!]: 1 }, tags: [], created: null, updated: '2026-11-25T10:00:00Z', protected: false, ...over };
};
const tree = {
  pillars: [
    { id: 'mind', title: 'Mind', isDefault: true, notes: 3, threads: [{ slug: 'games', title: 'Games', notes: 1 }] },
    { id: 'body', title: 'Body', isDefault: true, notes: 0, threads: [] },
    { id: 'soul', title: 'Soul', isDefault: true, notes: 3, threads: [{ slug: 'days', title: 'Days', notes: 2 }, { slug: 'people', title: 'People', notes: 1 }] },
    { id: 'craft', title: 'Craft', isDefault: false, notes: 0, threads: [] },
  ],
};
const notesOf = {
  mind: [note('mind/mind.md', { kind: 'pillar' }), note('mind/games/elden-ring.md'), note('mind/stoicism.md')],
  body: [note('mind/games/beat-saber.md', { pillars: { mind: 0.3, body: 0.7 } })],
  soul: [note('soul/soul.md', { kind: 'pillar' }), note('soul/days/2026-11-24.md', { kind: 'day' }), note('soul/days/2026-11-25.md', { kind: 'day' }), note('soul/people/sam.md')],
  craft: [],
};

it('criterion 1: the top level is the pillars, the user\'s own included; the old flat categories are gone', () => {
  const views = pillarViews(tree, notesOf);
  expect(views.map((p) => p.title)).toEqual(['Mind', 'Body', 'Soul', 'Craft']);
  const tab = readFileSync(fileURLToPath(new URL('./NotesTab.tsx', import.meta.url)), 'utf8');
  for (const old of ['People', 'Games', 'Topics', 'Health', "'log'", 'CATEGORY_LABELS', 'MEMORY_CATEGORIES']) expect(tab).not.toContain(old);
  expect(readFileSync(fileURLToPath(new URL('./MemoryPage.tsx', import.meta.url)), 'utf8')).toContain("{tab === 'notes' && <NotesTab />}");
});

it('decision h: a pillar\'s own page sits under its pillar, never a guessed category; threads and loose notes in place', () => {
  const [mind, body, soul] = pillarViews(tree, notesOf);
  expect(mind!.page?.path).toBe('mind/mind.md');
  expect(mind!.threads).toMatchObject([{ slug: 'games', notes: [{ path: 'mind/games/elden-ring.md' }] }]);
  expect(mind!.loose.map((n) => n.path)).toEqual(['mind/stoicism.md']);
  expect(mind!.count).toBe(2);
  expect(body!.alsoFeeds.map((n) => n.path)).toEqual(['mind/games/beat-saber.md']); // weighted to body, filed in mind
  expect(soul!.threads.map((t) => t.slug)).toEqual(['people']); // days are their own list
});

it('criterion 3: the day view keeps one row per day, newest first, out of the pillar lists', () => {
  const days = dayNotes(notesOf);
  expect(days.map(dayOf)).toEqual(['2026-11-25', '2026-11-24']);
  expect(pillarViews(tree, notesOf)[2]!.loose.some((n) => n.kind === 'day')).toBe(false);
  expect(countLine(1)).toBe('1 note');
});

it('the on-screen yes, the Memory tab (ruling, 2026-12-07: "some users won\'t use the voice stack"): each line that says how to reach the companion names typing in the talk box, never only out loud', async () => {
  const { NOTES_TAB_WRITES } = await import('./NotesTab.tsx');
  const { LEARNED_EMPTY, LEARNED_CORRECT } = await import('./secondBrainLabels.ts');
  const panel = readFileSync(fileURLToPath(new URL('../notebook/NotebookPanel.tsx', import.meta.url)), 'utf8');
  const ASK_HINT = /const ASK_HINT =\s*'((?:[^'\\]|\\.)*)';/.exec(panel)?.[1] ?? '';
  for (const [name, line] of Object.entries({ NOTES_TAB_WRITES, LEARNED_EMPTY, LEARNED_CORRECT, ASK_HINT })) {
    expect(line, name).toMatch(/\btyped?\b/i);
    expect(line, name).not.toMatch(/companion out loud|by voice/i);
  }
  for (const line of [NOTES_TAB_WRITES, LEARNED_EMPTY, LEARNED_CORRECT]) expect(line).toMatch(/talk box/);
  expect(ASK_HINT).toMatch(/in your own words/);
  expect(NOTES_TAB_WRITES).toMatch(/its Data Scientist is the only hand on the notes/);
});
