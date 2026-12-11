/**
 * The Second brain tab in the app (the decisions of 2026-11-28):
 * criterion 1 (the name), 2 (the two subtitles as named constants), 3 (the core is read only in the app), 4 (the two
 * About notes, edited and cleared by the user) and 8 (where it lives, with Open folder).
 */
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import type { GeneralView } from '@nakama/contracts/secondBrain';
import type { Spellbook } from '@nakama/contracts/spellbook';
import { clearAbout, editAbout, getGeneral, revealSecondBrain } from '../../api/secondBrain.ts';
import { TABS } from './MemoryPage.tsx';
import { GeneralCard } from './GeneralCard.tsx';
import { aboutViews, byLine, coreChapters, facts } from './generalView.ts';
import { GENERAL_TITLE, NOTEBOOK_LABEL, NOTEBOOK_SUBTITLE, SECOND_BRAIN_LABEL, SECOND_BRAIN_SUBTITLE } from './secondBrainLabels.ts';

const src = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
const general: GeneralView = {
  v: 1,
  core: { protocol: [{ name: 'SKILL <row>', what: 'asks' }], rules: ['Only the streamer\'s own spoken turn can write here.'] },
  about: {
    you: { which: 'you', path: 'general/about-you.md', body: '# About you\n\n- Likes tea.\nStreams chess.\n', updated: '2026-11-28T10:00:00Z', by: 'data-scientist' },
    companion: { which: 'companion', path: 'general/about-companion.md', body: '# About Tovar\n\n## What I have learned about myself\n', updated: null, by: 'app', system: ['I am Tovar, a baby dragon.'] },
  },
  map: ['Mind: What you think about. Threads: chess.'],
  home: { root: 'C:/Users/x/Documents/Nakama', notes: 'C:/Users/x/Documents/Nakama/memories/notes' },
};

afterEach(() => { vi.unstubAllGlobals(); });

it('criterion 1: the Notes tab is named Second brain; the notebook keeps its name', () => {
  expect(SECOND_BRAIN_LABEL).toBe('Second brain');
  expect(TABS.map((t) => t.label)).toEqual(['Sessions', 'Viewers', 'Second brain', 'Notebook']);
  expect(NOTEBOOK_LABEL).toBe('Notebook');
  expect(src('./MemoryPage.tsx')).not.toContain("label: 'Notes'");
});

it('criterion 2: each tab carries its one-line subtitle, from a named constant', () => {
  expect(SECOND_BRAIN_SUBTITLE).toBe('What your companion has learned');
  expect(NOTEBOOK_SUBTITLE).toBe('What you asked it to write down');
  expect(src('./NotesTab.tsx')).toContain('{SECOND_BRAIN_SUBTITLE}');
  expect(src('../notebook/NotebookPanel.tsx')).toContain('{NOTEBOOK_SUBTITLE}');
});

it('criterion 3: General sits beside the pillars, and nothing in the app can write its core', () => {
  expect(src('./NotesTab.tsx')).toContain('<GeneralCard />');
  expect(renderToStaticMarkup(<GeneralCard />)).toContain(GENERAL_TITLE);
  const card = src('./GeneralCard.tsx');
  // The only writes are the About notes; the spellbook is read, never written. The folder opens from the Memories card.
  expect(card.match(/\b(editAbout|clearAbout|revealSecondBrain|readSpellbook|getGeneral)\(/g)?.sort()).toEqual(['clearAbout(', 'editAbout(', 'getGeneral(', 'readSpellbook(']);
  expect(src('./MemoriesCard.tsx').match(/\b(editAbout|clearAbout|revealSecondBrain|readSpellbook|getGeneral)\(/g)).toEqual(['revealSecondBrain(']);
  expect(card).not.toMatch(/method: '(PUT|POST|DELETE)'|fetch\(/);
  const api = src('../../api/secondBrain.ts');
  expect(api).not.toMatch(/second-brain\/(general|core|spellbook|protocol)'[^)]*method/);
});

it('criterion 3: the core shows the spellbook\'s chapters, Movement among them, with their exact lines', () => {
  const book = { v: 1, companion: { id: 'd3', name: 'Tovar' }, title: 'Spellbook', chapters: [
    { id: 'movement', title: 'Movement', overview: 'How it moves.', pages: [{ title: 'Flying', text: ['x'], agent: 'SKILL fly\nSKILL land' }] },
  ] } as unknown as Spellbook;
  expect(coreChapters(book)).toEqual([{ id: 'movement', title: 'Movement', overview: 'How it moves.', pages: [{ title: 'Flying', lines: ['SKILL fly', 'SKILL land'] }] }]);
  expect(coreChapters(null)).toEqual([]);
});

it('criterion 4: About you shows its facts; About companion shows its locked system description apart from what it learned', () => {
  const [you, companion] = aboutViews(general);
  expect(you.facts).toEqual(['Likes tea.', 'Streams chess.']);
  expect(byLine(you)).toBe('Last changed by your companion on 2026-11-28.');
  expect(companion.locked).toEqual(['I am Tovar, a baby dragon.']);
  expect(companion.facts).toEqual([]);
  expect(byLine(companion)).toBeNull();
  expect(facts('## Heading only\n\n')).toEqual([]);
});

it('criteria 4 and 8: the client edits and clears an About note and opens the folder, always from the panel, never sending a path', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(general), { status: 200 }); }));
  await getGeneral();
  await editAbout('you', 'Likes coffee.');
  await clearAbout('companion');
  await revealSecondBrain();
  expect(calls.map((c) => [c.init?.method ?? 'GET', c.url])).toEqual([
    ['GET', '/api/second-brain/general'], ['PUT', '/api/second-brain/about/you'], ['DELETE', '/api/second-brain/about/companion'], ['POST', '/api/second-brain/reveal'],
  ]);
  for (const c of calls.slice(1)) expect((c.init?.headers as Record<string, string>)['x-nakama-ui']).toBe('1');
  expect(calls[3]!.init?.body).toBe('{}');
});
