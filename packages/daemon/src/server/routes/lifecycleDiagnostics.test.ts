import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { lifecycleRoutes, type LifecycleRouteDeps } from './lifecycle.js';
import { PersonaNotFoundError } from '../../personas/store.js';

async function request(read: () => Promise<unknown>, mod?: unknown, sessionTranscript?: LifecycleRouteDeps['sessionTranscript']) {
  const app = Fastify();
  await lifecycleRoutes(app, { manager: { get: () => mod }, store: { read }, sessionTranscript } as unknown as LifecycleRouteDeps);
  try { return await app.inject('/api/personas/fixture/lifecycle?limit=4'); }
  finally { await app.close(); }
}

it('returns an empty stopped lifecycle for an existing unstarted persona', async () => {
  const res = await request(async () => ({ id: 'fixture' }));
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ personaId: 'fixture', state: 'stopped', transcriptPath: null, sessionTranscriptPath: null, bytesReceived: 0, entries: [] });
});
it('keeps an unknown persona at 404', async () => {
  expect((await request(async () => { throw new PersonaNotFoundError('fixture'); })).statusCode).toBe(404);
});
it('does not disguise store errors as an unknown persona', async () => {
  expect((await request(async () => { throw new Error('read failed'); })).statusCode).toBe(500);
});
it('preserves loaded module details and limit without reading the store', async () => {
  const read = vi.fn();
  const recentLifecycle = vi.fn(() => [{ kind: 'exited' }]);
  const res = await request(read, { state: 'stopped', detail: 'exited', pid: undefined, transcriptPath: 'fixture.log', bytesSeen: 10, recentLifecycle });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ state: 'stopped', detail: 'exited', bytesReceived: 10, entries: [{ kind: 'exited' }] });
  expect(recentLifecycle).toHaveBeenCalledWith(4);
  expect(read).not.toHaveBeenCalled();
});
it("names the session's whole transcript beside the persona's own CLI file, whether or not that CLI is loaded", async () => {
  const sessionTranscript = { pathFor: (id: string) => (id === 'fixture' ? 'fixture-session-15-00-00.txt' : null) };
  const loaded = await request(vi.fn(), { state: 'running', transcriptPath: 'fixture.log', bytesSeen: 0, recentLifecycle: () => [] }, sessionTranscript);
  expect(loaded.json()).toMatchObject({ transcriptPath: 'fixture.log', sessionTranscriptPath: 'fixture-session-15-00-00.txt' });
  const unloaded = await request(async () => ({ id: 'fixture' }), undefined, sessionTranscript);
  expect(unloaded.json()).toMatchObject({ transcriptPath: null, sessionTranscriptPath: 'fixture-session-15-00-00.txt' });
});
