/** The routes call the one-persona-on rule on every path that turns a persona on (Nakama talks D): the start route, and
 *  the update route when it asks for `enabled: true`. Every other update leaves the others alone. */
import { afterEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { personasRoutes } from './personas.js';
import { PersonaNotFoundError } from '../../personas/store.js';

type Row = { id: string; name: string; enabled: boolean };
const CLI = { command: 'claude', cwd: null, args: [], env: {} };

let app: FastifyInstance;
/** What the routes tell the warm-up when a persona goes from Off to On. */
const cameOn = vi.fn();
afterEach(async () => { await app.close(); cameOn.mockReset(); });

async function setup(rows: Array<Pick<Row, 'id' | 'enabled'>>, live: string[], refuse: string[] = [], broken: string[] = []) {
  const store = new Map(rows.map((r) => [r.id, { ...r, name: r.id, cli: CLI, claudeMdPath: null, responseFormat: null }]));
  const states = new Map<string, string>(live.map((id) => [id, 'running']));
  const details = new Map<string, string>();
  const read = async (id: string) => {
    const r = store.get(id);
    if (!r) throw new PersonaNotFoundError(id);
    return { ...r };
  };
  const spawn = async (id: string) => {
    await read(id); // the real manager reads the persona first
    if (refuse.includes(id)) throw Object.assign(new Error(`${id}: no usable companion CLI`), { statusCode: 409, code: 'companion_refused' });
    if (broken.includes(id)) { states.set(id, 'error'); details.set(id, 'spawn failed: spawn gemini ENOENT'); return { id, state: 'error', pid: null }; }
    states.set(id, 'running');
    return { id, state: 'running', pid: 1 };
  };
  const fakeStore = {
    list: async () => [...store.values()].map((r) => ({ ...r })),
    read,
    create: async (payload: { name: string; enabled?: boolean }) => {
      const r = { id: payload.name, name: payload.name, enabled: payload.enabled ?? false, cli: CLI, claudeMdPath: null, responseFormat: null };
      store.set(r.id, r);
      return { ...r };
    },
    update: async (id: string, patch: Record<string, unknown>) => {
      const r = { ...(await read(id)), ...patch };
      store.set(id, r);
      return { ...r };
    },
  };
  const manager = {
    save: async (id: string, patch: Record<string, unknown>) => {
      const updated = await fakeStore.update(id, patch);
      await manager.applyConfigChange(updated);
      return { updated, needsRestart: false, brainRestarted: false };
    },
    get: (id: string) => (states.has(id) ? { id, get state() { return states.get(id); }, detail: details.get(id), pid: 1, stop: () => states.set(id, 'stopped'), stopAndWait: async () => { states.set(id, 'stopped'); } } : null),
    stopAndWait: async (id: string) => { if (states.has(id)) states.set(id, 'stopped'); },
    spawn,
    applyConfigChange: async (p: Row) => {
      if (p.enabled) { if (states.get(p.id) !== 'running' && states.get(p.id) !== 'spawning') await spawn(p.id); }
      else if (states.has(p.id)) states.set(p.id, 'stopped');
    },
  };
  app = Fastify();
  // The daemon's own error handler (server/http.ts), so a thrown error answers as it does live: `bad_request`, no code.
  app.setErrorHandler((err: { statusCode?: number; message: string }, _req, reply) => {
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    void reply.status(status).send({ error: status >= 500 ? 'internal_error' : 'bad_request', message: err.message });
  });
  await personasRoutes(app, { store: fakeStore as never, manager: manager as never, onCameOn: cameOn });
  await app.ready();
  const on = () => [...store.values()].filter((r) => r.enabled || states.get(r.id) === 'running').map((r) => r.id).sort();
  return { on, store, manager };
}

it('a failed manual On clears a stale saved On flag instead of displaying a successful start', async () => {
  const w = await setup([{ id: 'a', enabled: true }, { id: 'b', enabled: true }], ['a'], ['b']);
  const res = await app.inject({ method: 'PUT', url: '/api/personas/b', payload: { enabled: true } });
  expect(res.statusCode).toBe(409); expect(w.on()).toEqual(['a']);
  expect(w.store.get('b')!.enabled).toBe(false);
});
it('the stop route waits for the manager outcome and exposes stop failures', async () => {
  const w = await setup([{ id: 'a', enabled: true }], ['a']);
  let finish!: () => void;
  const original = w.manager.save;
  const save = vi.spyOn(w.manager, 'save').mockImplementationOnce(async (id, patch) => {
    await new Promise<void>(resolve => { finish = resolve; });
    return original(id, patch);
  });
  let complete = false;
  const pending = app.inject({ method: 'POST', url: '/api/personas/a/stop' }).then(r => { complete = true; return r; });
  await vi.waitFor(() => expect(save).toHaveBeenCalledWith('a', { enabled: false }));
  expect(complete).toBe(false); expect(w.on()).toEqual(['a']);
  finish(); expect((await pending).json()).toMatchObject({ state: 'stopped' });
  save.mockRejectedValueOnce(Object.assign(Error('Persona did not stop: role exit timeout'), { statusCode: 409 }));
  const failed = await app.inject({ method: 'POST', url: '/api/personas/a/stop' });
  expect(failed.statusCode).toBe(409); expect(failed.json().message).toContain('role exit timeout');
});

it('the start route turns the others off first', async () => {
  const w = await setup([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a']);
  const res = await app.inject({ method: 'POST', url: '/api/personas/b/start' });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ personaId: 'b', state: 'running' });
  expect(w.on()).toEqual(['b']);
  expect(w.store.get('a')!.enabled).toBe(false);
});

it('the update route asking for enabled: true turns the others off first', async () => {
  const w = await setup([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a']);
  const res = await app.inject({ method: 'PUT', url: '/api/personas/b', payload: { enabled: true } });
  expect(res.statusCode).toBe(200);
  expect(res.json().persona).toMatchObject({ id: 'b', enabled: true });
  expect(w.on()).toEqual(['b']);
});

it('a refused start is reported plainly and puts the others back; the refused one is not left enabled', async () => {
  const w = await setup([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a'], ['b']);
  const res = await app.inject({ method: 'PUT', url: '/api/personas/b', payload: { enabled: true } });
  expect(res.statusCode).toBe(409);
  expect(res.json().message).toBe('b: no usable companion CLI');
  expect(w.on()).toEqual(['a']);
  expect(w.store.get('b')!.enabled).toBe(false);
  const start = await app.inject({ method: 'POST', url: '/api/personas/b/start' });
  expect(start.statusCode).toBe(409);
  expect(w.on()).toEqual(['a']);
});

it('any other update, and turning one off, leaves the others alone', async () => {
  const w = await setup([{ id: 'a', enabled: true }, { id: 'b', enabled: true }], ['a', 'b']);
  await app.inject({ method: 'PUT', url: '/api/personas/b', payload: { name: 'Bee' } });
  expect(w.on()).toEqual(['a', 'b']);
  await app.inject({ method: 'PUT', url: '/api/personas/b', payload: { enabled: false } });
  expect(w.on()).toEqual(['a']);
});

it('an unknown persona is a 404 on both paths, and nothing is touched', async () => {
  const w = await setup([{ id: 'a', enabled: true }], ['a']);
  expect((await app.inject({ method: 'POST', url: '/api/personas/zz/start' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'PUT', url: '/api/personas/zz', payload: { enabled: true } })).statusCode).toBe(404);
  expect(w.on()).toEqual(['a']);
});

it('creating a persona that is on turns the others off first; created off, it leaves them alone', async () => {
  const w = await setup([{ id: 'a', enabled: true }], ['a']);
  expect((await app.inject({ method: 'POST', url: '/api/personas', payload: { name: 'quiet' } })).statusCode).toBe(201);
  expect(w.on()).toEqual(['a']);
  expect((await app.inject({ method: 'POST', url: '/api/personas', payload: { name: 'loud', enabled: true } })).statusCode).toBe(201);
  expect(w.on()).toEqual(['loud']);
});

it('a start that ends in error (a missing command) is a 409 with its plain message, and the others come back, on every path', async () => {
  const w = await setup([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a'], [], ['b']);
  const put = await app.inject({ method: 'PUT', url: '/api/personas/b', payload: { enabled: true } });
  expect(put.statusCode).toBe(409);
  expect(put.json()).toMatchObject({ error: 'persona_start_failed', message: 'b did not start: spawn failed: spawn gemini ENOENT' });
  expect(w.on()).toEqual(['a']);
  expect(w.store.get('b')!.enabled).toBe(false);
  const start = await app.inject({ method: 'POST', url: '/api/personas/b/start' });
  expect(start.statusCode).toBe(409);
  expect(w.on()).toEqual(['a']);
});

it('a persona created on whose start fails is a 409, saved off, and the others come back', async () => {
  const w = await setup([{ id: 'a', enabled: true }], ['a'], [], ['loud']);
  const res = await app.inject({ method: 'POST', url: '/api/personas', payload: { name: 'loud', enabled: true } });
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'persona_start_failed', message: 'loud did not start: spawn failed: spawn gemini ENOENT' });
  expect(w.store.get('loud')!.enabled).toBe(false);
  expect(w.on()).toEqual(['a']);
});

it('a failed start answers with its OWN code on the start and update routes, not bad_request', async () => {
  await setup([{ id: 'a', enabled: true }, { id: 'b', enabled: false }, { id: 'c', enabled: false }], ['a'], ['c'], ['b']);
  const message = 'b did not start: spawn failed: spawn gemini ENOENT';
  const start = await app.inject({ method: 'POST', url: '/api/personas/b/start' });
  expect(start.statusCode).toBe(409);
  expect(start.json()).toEqual({ error: 'persona_start_failed', message });
  const put = await app.inject({ method: 'PUT', url: '/api/personas/b', payload: { enabled: true } });
  expect(put.statusCode).toBe(409);
  expect(put.json()).toEqual({ error: 'persona_start_failed', message });
  // A companion refusal keeps its own code too.
  const refused = await app.inject({ method: 'POST', url: '/api/personas/c/start' });
  expect(refused.statusCode).toBe(409);
  expect(refused.json()).toEqual({ error: 'companion_refused', message: 'c: no usable companion CLI' });
});


it('every route that turns a persona On tells the warm-up once: start, an update asking for On, and a persona created on', async () => {
  await setup([{ id: "a", enabled: false }, { id: "b", enabled: false }], []);
  expect((await app.inject({ method: 'POST', url: '/api/personas/a/start' })).statusCode).toBe(200);
  expect(cameOn.mock.calls).toEqual([['a']]);
  expect((await app.inject({ method: 'PUT', url: '/api/personas/b', payload: { enabled: true } })).statusCode).toBe(200);
  expect(cameOn.mock.calls).toEqual([['a'], ['b']]);
  expect((await app.inject({ method: 'POST', url: '/api/personas', payload: { name: 'c', enabled: true } })).statusCode).toBe(201);
  expect(cameOn.mock.calls).toEqual([['a'], ['b'], ['c']]);
});

it('a save while the persona is already On (the editor’s Save, a brain switch) tells the warm-up nothing', async () => {
  await setup([{ id: 'a', enabled: true }], ['a']);
  expect((await app.inject({ method: 'PUT', url: '/api/personas/a', payload: { enabled: true, name: 'a' } })).statusCode).toBe(200);
  expect((await app.inject({ method: 'PUT', url: '/api/personas/a', payload: { name: 'a' } })).statusCode).toBe(200);
  expect((await app.inject({ method: 'POST', url: '/api/personas/a/start' })).statusCode).toBe(200);
  expect(cameOn).not.toHaveBeenCalled();
});

it('a refused start, and Off, tell the warm-up nothing', async () => {
  await setup([{ id: 'a', enabled: false }, { id: 'b', enabled: true }], ['b'], ['a']);
  expect((await app.inject({ method: 'POST', url: '/api/personas/a/start' })).statusCode).toBe(409);
  expect((await app.inject({ method: 'POST', url: '/api/personas/b/stop' })).statusCode).toBe(200);
  expect(cameOn).not.toHaveBeenCalled();
});
