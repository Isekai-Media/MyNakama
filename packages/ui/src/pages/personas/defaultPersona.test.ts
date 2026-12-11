/** Overnight G: Make default moves the badge at once, stores it through A2's route, shows what the daemon resolved,
 *  and puts the badge back on a refusal; the API client speaks A2's GET and PUT. */
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://daemon.test${p}` }));
import {
  DEFAULT_PERSONA_FAILED, DEFAULT_PERSONA_GONE, DEFAULT_PERSONA_ROUTE, DefaultPersonaError, getDefaultPersona, setDefaultPersona,
} from '../../api/defaultPersona.ts';
import { makeDefault } from './defaultPersona.ts';

afterEach(() => vi.unstubAllGlobals());

it('Make default shows the new default at once, then the id the daemon resolved after the store', async () => {
  const shown: Array<string | null | undefined> = [];
  let answer!: (id: string) => void;
  const set = vi.fn(() => new Promise<string | null>((resolve) => { answer = resolve; }));
  const run = makeDefault('tovar', 'sable', (id) => shown.push(id), { set }, vi.fn(async () => undefined));
  expect(shown).toEqual(['tovar']); // before the daemon has answered
  expect(set).toHaveBeenCalledWith('tovar');
  answer('tovar');
  expect(await run).toBeNull();
  expect(shown).toEqual(['tovar', 'tovar']);
});

it('a refused store puts the badge back where it was and says why; a gone persona reads the list again', async () => {
  const shown: Array<string | null | undefined> = [];
  const refresh = vi.fn(async () => undefined);
  const gone = await makeDefault('ghost', 'sable', (id) => shown.push(id), { set: async () => { throw new DefaultPersonaError(DEFAULT_PERSONA_GONE, 'unknown_persona'); } }, refresh);
  expect(gone).toBe(DEFAULT_PERSONA_GONE);
  expect(shown).toEqual(['ghost', 'sable']);
  expect(refresh).toHaveBeenCalledOnce();
  const failed = await makeDefault('tovar', 'sable', () => undefined, { set: async () => { throw new DefaultPersonaError(DEFAULT_PERSONA_FAILED, 'failed'); } }, refresh);
  expect(failed).toBe(DEFAULT_PERSONA_FAILED);
  expect(refresh).toHaveBeenCalledOnce();
});

const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

it('the read is A2\'s GET and gives the resolved id (with none stored, the daemon\'s fallback), or null with no persona', async () => {
  const fetchMock = answer(200, { defaultPersona: 'sable' });
  vi.stubGlobal('fetch', fetchMock);
  expect(await getDefaultPersona()).toBe('sable');
  expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(DEFAULT_PERSONA_ROUTE);
  vi.stubGlobal('fetch', answer(200, { defaultPersona: null }));
  expect(await getDefaultPersona()).toBeNull();
  vi.stubGlobal('fetch', answer(500, {}));
  await expect(getDefaultPersona()).rejects.toThrow(DEFAULT_PERSONA_FAILED);
});

it('the store is A2\'s PUT with { defaultPersona }, and its 404 reads as the persona being gone', async () => {
  const fetchMock = answer(200, { defaultPersona: 'tovar' });
  vi.stubGlobal('fetch', fetchMock);
  expect(await setDefaultPersona('tovar')).toBe('tovar');
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(String(url)).toContain(DEFAULT_PERSONA_ROUTE);
  expect(init.method).toBe('PUT');
  expect(JSON.parse(String(init.body))).toEqual({ defaultPersona: 'tovar' });
  vi.stubGlobal('fetch', answer(404, { error: 'unknown_persona' }));
  await expect(setDefaultPersona('ghost')).rejects.toMatchObject({ code: 'unknown_persona', message: DEFAULT_PERSONA_GONE });
});
