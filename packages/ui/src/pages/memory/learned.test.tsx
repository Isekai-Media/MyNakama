/**
 * "What I learned" in the app: the button, each pass's summary with the
 * notes it changed, and Forget on a note a pass wrote, never on an About note.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import type { LearnedView } from '@nakama/contracts/secondBrain';
import { forgetLearned, getLearned, startLearning } from '../../api/secondBrain.ts';
import { LearnedList } from './LearnedList.tsx';
import { learningNow, passViews } from './learnedView.ts';
import { LEARNED_SUBTITLE } from './secondBrainLabels.ts';

const src = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
const NOW = new Date(2026, 10, 28, 22, 0).getTime();
const view: LearnedView = {
  v: 1, learnedAt: NOW - 60_000, running: false, waiting: false,
  passes: [
    { at: NOW - 60_000, start: 'wind-down', rows: 40, mic: 12, says: ['You are learning the Caro-Kann.'], refused: 1, more: false, items: [
      { op: 'append', path: 'general/about-you', from: 'mic', forget: false },
      { op: 'write', path: 'soul/people/kappa-fan', from: 'others', forget: true },
    ] },
    { at: new Date(2026, 10, 27, 23, 0).getTime(), start: 'button', rows: 960, mic: 300, says: [], refused: 0, more: true, items: [] },
  ],
};

afterEach(() => { vi.unstubAllGlobals(); });

it('each pass reads as one headline, its lines and the notes it changed; only a written note outside General can be forgotten', () => {
  const [today, yesterday] = passViews(view, NOW);
  expect(today!.today).toBe(true);
  expect(today!.headline).toMatch(/^Today \d\d:\d\d[^:]*: 40 lines read, 12 in your own voice \(started by the companion was turned off\)$/);
  expect(today!.says).toEqual(['You are learning the Caro-Kann.']);
  expect(today!.items.map((i) => [i.words, i.forget])).toEqual([['added to general/about-you, from your voice', false], ['wrote soul/people/kappa-fan', true]]);
  expect(yesterday!.today).toBe(false);
  expect(yesterday!.headline).toContain('2026-11-27');
  expect(yesterday!.headline).toContain('More is left for the next pass.');
  expect(passViews(null)).toEqual([]);
  expect(learningNow({ ...view, waiting: true })).toBe(true);
  expect(learningNow(view)).toBe(false);
});

it('a tidy pass of the Data seat\'s own (no ask) is listed too, with what it moved and added, and nothing to Forget', () => {
  const [tidy] = passViews({ ...view, passes: [{ at: NOW - 30_000, start: 'pass', rows: 12, mic: 3, says: ['Moved the chess note under games.'], refused: 0, more: false, items: [
    { op: 'move', path: 'mind/games/chess', from: 'others', forget: false },
    { op: 'append', path: 'mind/games/elden-ring', from: 'others', forget: false },
  ] }] }, NOW);
  expect(tidy!.headline).toContain('(started by the ten-minute tidy)');
  expect(tidy!.items.map((i) => [i.words, i.forget])).toEqual([['moved mind/games/chess', false], ['added to mind/games/elden-ring', false]]);
});

it('the list is the Memories card\'s first tab, under General, and its only writes are the button and Forget', () => {
  expect(src('./NotesTab.tsx')).toMatch(/<GeneralCard \/>\s*<MemoriesCard/);
  expect(src('./MemoriesCard.tsx')).toContain("tab === 'learned' ? <LearnedList />");
  expect(renderToStaticMarkup(<LearnedList />)).toContain(LEARNED_SUBTITLE);
  const card = src('./LearnedList.tsx');
  expect([...new Set(card.match(/\b(getLearned|startLearning|forgetLearned)\b/g))].sort()).toEqual(['forgetLearned', 'getLearned', 'startLearning']);
  expect(card).not.toMatch(/fetch\(/);
});

it('the client starts a pass, reads what was learned and forgets one note, always from the panel', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ ok: true }), { status: 200 }); }));
  await getLearned();
  await startLearning();
  await forgetLearned('soul/people/kappa-fan');
  expect(calls.map((c) => [c.init?.method ?? 'GET', c.url])).toEqual([
    ['GET', '/api/second-brain/learned'], ['POST', '/api/second-brain/learn'], ['POST', '/api/second-brain/learned/forget'],
  ]);
  for (const c of calls.slice(1)) expect((c.init?.headers as Record<string, string>)['x-nakama-ui']).toBe('1');
  expect(calls[2]!.init?.body).toBe('{"path":"soul/people/kappa-fan"}');
});

it('a tidy pass whose one op was refused says what was not filed, and why (2026-11-29)', () => {
  const [p] = passViews({ ...view, passes: [{ at: NOW - 1000, start: 'pass', rows: 1, mic: 1, says: [], refused: 1, more: false, items: [],
    notFiled: [{ op: 'append', path: 'general/about-you', why: 'About you holds what the streamer said themselves' }] }] }, NOW);
  expect(p!.notFiled).toEqual(['One thing was not filed, and why:', 'added to general/about-you: About you holds what the streamer said themselves']);
  expect(passViews(view, NOW)[0]!.notFiled).toEqual([]);
  expect(src('./LearnedList.tsx')).toContain('p.notFiled.map');
});
