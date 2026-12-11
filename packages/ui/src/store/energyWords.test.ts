/** One read per companion; a switch drops the last companion's words at once, and a late answer for it is ignored. */
import { expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ pending: new Map<string, (w: unknown) => void>(), reads: [] as Array<string | null> }));
vi.mock('../api/energyWords.ts', () => ({
  readCompanionEnergyWords: (rel: string | null) => { h.reads.push(rel); return new Promise((r) => { h.pending.set(String(rel), r); }); },
}));
import { useEnergyWords } from './energyWords.ts';

const FOX = 'companions/ground-quadruped/fox/companion.json';
const DRAGON = 'companions/winged-quadruped/dragon/companion.json';
const words = (w: string) => ({ idle: w, calm: w, lively: w, hyper: w });
const flush = async () => { for (let i = 0; i < 3; i++) await Promise.resolve(); };

it('reads once per companion, drops the old words on a switch, and ignores a late answer for the old one', async () => {
  const s = useEnergyWords.getState();
  s.load(FOX);
  s.load(FOX);
  expect(h.reads).toEqual([FOX]);
  h.pending.get(FOX)!(words('trots'));
  await flush();
  expect(useEnergyWords.getState()).toMatchObject({ rel: FOX, words: words('trots') });
  s.load(DRAGON);
  expect(useEnergyWords.getState()).toMatchObject({ rel: DRAGON, words: null });
  s.load(FOX);
  h.pending.get(DRAGON)!(words('flies'));
  await flush();
  expect(useEnergyWords.getState().rel).toBe(FOX);
  expect(useEnergyWords.getState().words).toBeNull();
});

it('a failed read is not kept: the next load of the same companion reads again and gets the words', async () => {
  const BEAR = 'companions/ground-quadruped/bear/companion.json';
  const s = useEnergyWords.getState();
  const before = h.reads.length;
  s.load(BEAR);
  h.pending.get(BEAR)!(undefined);
  await flush();
  s.load(BEAR);
  expect(h.reads.slice(before)).toEqual([BEAR, BEAR]);
  expect(useEnergyWords.getState().words).toBeNull();
  h.pending.get(BEAR)!(words('ambles'));
  await flush();
  expect(useEnergyWords.getState()).toMatchObject({ rel: BEAR, words: words('ambles') });
  s.load(BEAR);
  expect(h.reads.slice(before)).toEqual([BEAR, BEAR]);
});
