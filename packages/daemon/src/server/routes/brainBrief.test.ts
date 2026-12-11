/** `GET /api/brain/brief` (server/routes/brain.ts): the brief flag as the Brain widget reads it (avatar/briefFlag.ts). */
import { afterEach, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { BRAIN_BRIEF_ROUTE, type BrainBrief } from '@nakama/contracts/brain';
import { brainRoutes } from './brain.js';

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

const deps = { conversation: { standIn: async () => ({}) }, body: { connected: false, capabilities: () => ({}) } } as never;

async function read(extra: Record<string, unknown>): Promise<BrainBrief> {
  app = Fastify();
  await brainRoutes(app, { ...(deps as object), ...extra } as never);
  return (await app.inject({ method: 'GET', url: BRAIN_BRIEF_ROUTE })).json();
}

it('answers the flag as the daemon holds it', async () => {
  const flag: BrainBrief = { v: 1, mode: 'session', current: false, stale: ['companion'], last: { what: ['spellbook'], at: 5 } };
  expect(await read({ brief: () => flag })).toEqual(flag);
});

it('with no flag wired the brief is off', async () => {
  expect(await read({})).toEqual({ v: 1, mode: 'off', current: false, stale: [], last: null });
});
