/** `GET /api/brain/load` (server/routes/brain.ts): the frozen v1 shape plus `voice`. */
import { afterEach, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { BRAIN_LOAD_ROUTE, type BrainLoad } from '@nakama/contracts/brain';
import { brainRoutes } from './brain.js';

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

const deps = { conversation: { standIn: async () => ({}) }, body: { connected: false, capabilities: () => ({}) } } as never;

async function read(extra: Record<string, unknown>): Promise<BrainLoad> {
  app = Fastify();
  await brainRoutes(app, { ...(deps as object), ...extra } as never);
  return (await app.inject({ method: 'GET', url: BRAIN_LOAD_ROUTE })).json();
}

it("names the voice's part of the spool-up beside the seats", async () => {
  const bus = { loaded: () => true, holding: () => [], health: () => [{ id: 'data', step: 'ready', text: 'checked in and ready', forMs: 10, late: false }] };
  expect(await read({ bus, voice: () => 'waiting' })).toEqual({
    v: 1, loaded: true, holding: [], seats: [{ id: 'data', step: 'ready', text: 'checked in and ready', forMs: 10, late: false }], voice: 'waiting',
  });
  await app!.close(); app = undefined;
  expect((await read({ bus, voice: () => 'spoke' })).voice).toBe('spoke');
});

it('with no voice tracker the voice is off', async () => {
  expect((await read({})).voice).toBe('off');
});
