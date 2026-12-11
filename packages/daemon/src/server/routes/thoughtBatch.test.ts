/** `POST /api/personas/:id/thoughts`: one turn of the persona's existing data seat, only for the persona that is on,
 *  within the seat's budget; the cues come back as a queue and nothing is saved. */
import { afterEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { thoughtBatchRoutes, type ThoughtBatchRouteDeps } from './thoughtBatch.js';
import { PersonaNotFoundError } from '../../personas/store.js';

let app: FastifyInstance;
afterEach(async () => { await app.close(); });

async function setup(over: Partial<ThoughtBatchRouteDeps> = {}) {
  const persona = { id: 'sable', name: 'sable', displayName: 'Sable', avatar: { thoughtSeeds: ['Cozy day.'] } };
  const deps = {
    store: { read: vi.fn(async (id: string) => { if (id !== 'sable') throw new PersonaNotFoundError(id); return persona as never; }) },
    activeId: () => 'sable',
    ask: vi.fn(async () => ({ ok: true, reply: '- One.\n- Two.\n- Three.' })),
    allow: vi.fn(() => true),
    ...over,
  };
  app = Fastify();
  await thoughtBatchRoutes(app, deps);
  return deps;
}

const post = (id = 'sable', payload: unknown = { count: 2 }) => app.inject({ method: 'POST', url: `/api/personas/${id}/thoughts`, payload: payload as object });

it('asks the data seat once, with the persona and its cues, and hands back the queue', async () => {
  const deps = await setup();
  const res = await post();
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ thoughts: ['One.', 'Two.'] });
  expect(deps.ask).toHaveBeenCalledOnce();
  expect(vi.mocked(deps.ask).mock.calls[0]![0]).toContain('Write 2 short idle thoughts Sable');
  expect(vi.mocked(deps.ask).mock.calls[0]![0]).toContain('- Cozy day.');
});

it('a persona that is not the one on is refused, and nothing is asked or spent', async () => {
  const deps = await setup({ activeId: () => 'other' });
  const res = await post();
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toBe('not_on');
  expect(deps.ask).not.toHaveBeenCalled();
  expect(deps.allow).not.toHaveBeenCalled();
});

it('a spent budget is refused before the ask', async () => {
  const deps = await setup({ allow: vi.fn(() => false) });
  expect((await post()).statusCode).toBe(429);
  expect(deps.ask).not.toHaveBeenCalled();
});

it('an empty or failed answer says so; an unknown persona is a 404', async () => {
  await setup({ ask: vi.fn(async () => ({ ok: false, error: 'timeout' })) });
  const res = await post();
  expect(res.statusCode).toBe(502);
  expect(res.json()).toMatchObject({ error: 'no_answer' });
  expect(res.json().message).toContain('timeout');
  expect((await post('nobody')).statusCode).toBe(404);
});
