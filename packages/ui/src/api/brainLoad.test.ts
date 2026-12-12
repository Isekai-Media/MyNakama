/** The load-state client (the frozen load-state contract, v1): a read that fails or is not v1 is unknown. */
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://daemon${p}` }));
import { BRAIN_LOAD_ROUTE, BRAIN_LOAD_TIMEOUT_MS, readBrainLoad } from './brainLoad.ts';

const reply = (body: unknown, status = 200) => vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }));
afterEach(() => { vi.unstubAllGlobals(); });

it('reads GET /api/brain/load', async () => {
  const f = reply({ v: 1, loaded: true, holding: [], seats: [] });
  vi.stubGlobal('fetch', f);
  expect(await readBrainLoad()).toEqual({ v: 1, loaded: true, holding: [], seats: [], voice: 'off' });
  expect(BRAIN_LOAD_ROUTE).toBe('/api/brain/load');
  expect(f.mock.calls[0]![0]).toBe('http://daemon/api/brain/load');
});

it('a failed route, a network error, another version or a broken shape read as unknown (null), never as ready', async () => {
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: [], seats: [] }, 500));
  expect(await readBrainLoad()).toBeNull();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  expect(await readBrainLoad()).toBeNull();
  vi.stubGlobal('fetch', reply({ v: 2, loaded: true, holding: [], seats: [] }));
  expect(await readBrainLoad()).toBeNull();
  vi.stubGlobal('fetch', reply({ v: 1, loaded: 'yes', holding: [], seats: [] }));
  expect(await readBrainLoad()).toBeNull();
  vi.stubGlobal('fetch', reply({ v: 1, loaded: false, holding: [], seats: [{ id: 'data', step: 'dancing', text: 'x', forMs: 1, late: false }] }));
  expect(await readBrainLoad()).toBeNull();
});

// Fix round 1 (review findings 1 and 2), then the gave-up seat (2026-12-11): loaded with holding empty and a seat
// still starting or briefed is the seat the daemon stopped waiting for. The cards need that read to finish Ready.
it('a contradictory answer is unknown only while loaded and still holding a seat', async () => {
  const s = (step: string) => ({ id: 'data', step, text: 'x', forMs: 1, late: false });
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: ['data'], seats: [s('starting')] }));
  expect(await readBrainLoad()).toBeNull();
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: ['data'], seats: [] }));
  expect(await readBrainLoad()).toBeNull();
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: [], seats: [s('briefed')], voice: 'spoke' }));
  expect(await readBrainLoad()).toMatchObject({ loaded: true, holding: [], seats: [s('briefed')], voice: 'spoke' });
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: [], seats: [s('starting')], voice: 'spoke' }));
  expect(await readBrainLoad()).toMatchObject({ loaded: true, holding: [], seats: [s('starting')], voice: 'spoke' });
  // silent after loaded is legal
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: [], seats: [s('silent'), s('ready')] }));
  expect(await readBrainLoad()).not.toBeNull();
});

it('a read that never settles times out as unknown (null), at a named 4 s', async () => {
  expect(BRAIN_LOAD_TIMEOUT_MS).toBe(4_000);
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  })));
  expect(await readBrainLoad(undefined, 20)).toBeNull();
  // the caller's own abort still ends it too
  const c = new AbortController();
  const p = readBrainLoad(c.signal, 60_000);
  c.abort();
  expect(await p).toBeNull();
});

// Phase 2, slice A: the voice's part of the spool-up, from the contract.
it("reads the voice's part (off, waiting, spoke); an older daemon with no voice reads as off; another word is unknown", async () => {
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: [], seats: [], voice: 'waiting' }));
  expect((await readBrainLoad())!.voice).toBe('waiting');
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: [], seats: [], voice: 'spoke' }));
  expect((await readBrainLoad())!.voice).toBe('spoke');
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: [], seats: [] }));
  expect((await readBrainLoad())!.voice).toBe('off');
  vi.stubGlobal('fetch', reply({ v: 1, loaded: true, holding: [], seats: [], voice: 'singing' }));
  expect(await readBrainLoad()).toBeNull();
});
