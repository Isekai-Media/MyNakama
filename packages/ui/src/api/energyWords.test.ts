/** The chosen companion's energy words, read from its own companion.json (a frozen contract). */
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://daemon${p}` }));
import { readCompanionEnergyWords } from './energyWords.ts';
import { ABILITY_WORDS_IN_TEXT } from '../avatar/companion/package/energyWords.ts';

const FOX_REL = 'companions/ground-quadruped/fox/companion.json';
const fox = JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../library/${FOX_REL}`, import.meta.url)), 'utf8')) as Record<string, unknown>;
const reply = (body: unknown, status = 200) => vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }));
const FLY = ABILITY_WORDS_IN_TEXT.find((w) => w.needs === 'fly')!.words;
afterEach(() => { vi.unstubAllGlobals(); });

it('reads the fox\'s own words from its companion.json, through the library asset route; none names flight', async () => {
  const f = reply(fox);
  vi.stubGlobal('fetch', f);
  const words = await readCompanionEnergyWords(FOX_REL);
  expect(f.mock.calls[0]![0]).toBe(`http://daemon/api/avatar/library/asset?rel=${encodeURIComponent(FOX_REL)}`);
  expect(words).not.toBeNull();
  expect(Object.keys(words!)).toEqual(['idle', 'calm', 'lively', 'hyper']);
  for (const line of Object.values(words!)) expect(line).not.toMatch(FLY);
});

it('no words: a manifest with no energy block, a malformed block or no companion is null, never a default; a malformed block says why', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', reply({ ...fox, energy: undefined }));
  expect(await readCompanionEnergyWords(FOX_REL)).toBeNull();
  expect(warn).not.toHaveBeenCalled();
  vi.stubGlobal('fetch', reply({ ...fox, energy: { idle: 'x', calm: 'y', lively: 'z' } }));
  expect(await readCompanionEnergyWords(FOX_REL)).toBeNull();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(String(warn.mock.calls[0]!.join(' '))).toContain(FOX_REL);
  warn.mockRestore();
  const f = reply(fox);
  vi.stubGlobal('fetch', f);
  expect(await readCompanionEnergyWords(null)).toBeNull();
  expect(f).not.toHaveBeenCalled();
});

it('a failed read is undefined, not "no words": a non-ok status or a thrown fetch, so the store reads again', async () => {
  vi.stubGlobal('fetch', reply(fox, 404));
  expect(await readCompanionEnergyWords(FOX_REL)).toBeUndefined();
  vi.stubGlobal('fetch', reply(fox, 503));
  expect(await readCompanionEnergyWords(FOX_REL)).toBeUndefined();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  expect(await readCompanionEnergyWords(FOX_REL)).toBeUndefined();
});
