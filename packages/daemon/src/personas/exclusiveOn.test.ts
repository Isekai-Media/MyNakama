/** One persona on at a time: before one comes on, every other on persona is stopped and saved off; a failed start puts them back. */
import { beforeEach, expect, it, vi } from 'vitest';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { createExclusiveOn, othersOn, type ExclusiveOnDeps } from './exclusiveOn.js';
import { PersonaNotFoundError } from './store.js';

type Row = { id: string; enabled: boolean };
type State = 'running' | 'spawning' | 'stopped' | 'error';

interface WorldOptions {
  /** A stop whose process exit lands this many ms later (Windows: ~230 ms); the module reads running until then. */
  slowStopMs?: number;
  /** Personas whose spawn resolves but leaves the module in error (a missing command: the error is swallowed). */
  broken?: string[];
}

/** An in-memory store and manager with the real APIs' shapes: what the rule may call, and nothing else. The manager's
 *  applyConfigChange behaves like the real one: an enabled persona whose module still reads running only takes the
 *  new config, it does not spawn (`manager.ts:163-171`). */
function world(rows: Row[], live: string[] = [], refuse: string[] = [], opts: WorldOptions = {}) {
  const store = new Map(rows.map((r) => [r.id, { ...r }]));
  const states = new Map<string, State>(live.map((id) => [id, 'running']));
  const details = new Map<string, string>();
  const exits = new Map<string, Promise<void>>();
  const calls: string[] = [];
  const stopModule = (id: string): Promise<void> => {
    calls.push(`stop ${id}`);
    if (states.get(id) !== 'running') { if (states.has(id)) states.set(id, 'stopped'); return Promise.resolve(); }
    if (!opts.slowStopMs) { states.set(id, 'stopped'); return Promise.resolve(); }
    const pending = exits.get(id) ?? new Promise<void>((resolve) => setTimeout(() => { states.set(id, 'stopped'); exits.delete(id); resolve(); }, opts.slowStopMs));
    exits.set(id, pending);
    return pending;
  };
  const live_ = (id: string) => states.get(id) === 'running' || states.get(id) === 'spawning';
  const spawn = async (id: string) => {
    calls.push(`spawn ${id}`);
    if (refuse.includes(id)) throw Object.assign(new Error(`${id}: no usable companion CLI`), { statusCode: 409 });
    if (live_(id)) return { id };
    if (opts.broken?.includes(id)) { states.set(id, 'error'); details.set(id, 'spawn failed: spawn gemini ENOENT'); return { id }; }
    states.set(id, 'running');
    return { id };
  };
  const moduleOf = (id: string) => ({
    get state() { return states.get(id); },
    get detail() { return details.get(id); },
    stop: () => { void stopModule(id); },
    stopAndWait: () => stopModule(id),
  });
  const deps: ExclusiveOnDeps = {
    store: {
      list: async () => [...store.values()].map((r) => ({ ...r })) as never,
      read: async (id: string) => {
        const r = store.get(id);
        if (!r) throw new PersonaNotFoundError(id);
        return { ...r } as never;
      },
      update: async (id: string, patch: { enabled?: boolean }) => {
        calls.push(`save ${id} enabled=${String(patch.enabled)}`);
        const r = { ...store.get(id)!, ...patch };
        store.set(id, r);
        return { ...r } as never;
      },
    },
    manager: {
      get: (id: string) => (states.has(id) ? (moduleOf(id) as never) : null),
      stopAndWait: async (id: string) => { await deps.manager.get(id)?.stopAndWait(); },
      spawn: spawn as never,
      applyConfigChange: (async (p: Row) => {
        if (p.enabled) { if (!live_(p.id)) await spawn(p.id); }
        else if (states.has(p.id)) void stopModule(p.id);
      }) as never,
    },
  };
  const on = () => [...store.values()].filter((r) => r.enabled || live_(r.id)).map((r) => r.id).sort();
  return { deps, store, states, calls, on };
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => { for (const f of Object.values(log)) f.mockReset(); });
it('restores earlier personas when a later stop times out before the target starts', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'b', enabled: true }, { id: 'c', enabled: false }], ['a', 'b']);
  const get = w.deps.manager.get;
  let slow = true;
  w.deps.manager.get = id => id === 'b' && slow ? { ...get(id), stopAndWait: async () => { slow = false; w.states.set(id, 'stopped'); throw Error('slow exit'); } } as never : get(id);
  const comeOn = vi.fn();
  await expect(createExclusiveOn(w.deps)('c', comeOn)).rejects.toThrow('slow exit');
  expect(comeOn).not.toHaveBeenCalled();
  expect(w.states.get('a')).toBe('running'); expect(w.states.get('b')).toBe('running');
});

it('the others that are on: enabled or live, never the one coming on', () => {
  const rows = [{ id: 'a', enabled: true }, { id: 'b', enabled: false }, { id: 'c', enabled: false }, { id: 'd', enabled: true }];
  const live = (id: string) => id === 'b';
  expect(othersOn(rows, live, 'd').map((p) => p.id)).toEqual(['a', 'b']);
  expect(othersOn(rows, live, 'a').map((p) => p.id)).toEqual(['b', 'd']);
  expect(othersOn([{ id: 'a', enabled: true }], () => false, 'a')).toEqual([]);
});

it('two on becomes one: both others are stopped and saved off FIRST, then the asked one comes on; one log line', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'b', enabled: true }, { id: 'c', enabled: false }], ['a', 'b']);
  const turnOn = createExclusiveOn(w.deps);
  await turnOn('c', () => w.deps.manager.spawn('c'));
  expect(w.on()).toEqual(['c']);
  expect(w.calls.indexOf('spawn c')).toBeGreaterThan(Math.max(w.calls.indexOf('stop a'), w.calls.indexOf('stop b')));
  expect(w.store.get('a')!.enabled).toBe(false);
  expect(w.store.get('b')!.enabled).toBe(false);
  expect(log.info).toHaveBeenCalledTimes(1);
  expect(log.info).toHaveBeenCalledWith({ on: 'c', off: ['a', 'b'] }, 'one persona on: a, b off, c on');
});

it('a persona started without being enabled (the CLI page Start) counts as on: it is stopped, nothing saved for it', async () => {
  const w = world([{ id: 'a', enabled: false }, { id: 'b', enabled: false }], ['a']);
  await createExclusiveOn(w.deps)('b', () => w.deps.manager.spawn('b'));
  expect(w.on()).toEqual(['b']);
  expect(w.calls).not.toContain('save a enabled=false');
});

it('turning on the persona that is already the one on is a no-op: nobody touched, no swap logged', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a']);
  const comeOn = vi.fn(async () => 'started');
  expect(await createExclusiveOn(w.deps)('a', comeOn)).toBe('started');
  expect(comeOn).toHaveBeenCalledTimes(1);
  expect(w.calls).toEqual([]);
  expect(log.info).not.toHaveBeenCalled();
  expect(w.on()).toEqual(['a']);
});

it('a failed start puts the others back as they were and reports the failure (no persona silently lost)', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'b', enabled: false }, { id: 'c', enabled: false }], ['a', 'b'], ['c']);
  const turnOn = createExclusiveOn(w.deps);
  await expect(turnOn('c', () => w.deps.manager.spawn('c'))).rejects.toThrow('c: no usable companion CLI');
  expect(w.on()).toEqual(['a', 'b']);
  expect(w.store.get('a')!.enabled).toBe(true);
  expect(w.store.get('b')!.enabled).toBe(false);
  expect(w.states.get('b')).toBe('running');
  expect(log.warn).toHaveBeenCalledWith(
    expect.objectContaining({ on: 'c', restored: ['a', 'b'], err: 'c: no usable companion CLI' }),
    'one persona on: c did not start; a, b back on',
  );
});

it('an unknown persona changes nothing (404 at the route)', async () => {
  const w = world([{ id: 'a', enabled: true }], ['a']);
  await expect(createExclusiveOn(w.deps)('zz', async () => undefined)).rejects.toBeInstanceOf(PersonaNotFoundError);
  expect(w.calls).toEqual([]);
  expect(w.on()).toEqual(['a']);
});

it('two asks at once never leave two on: they take turns', async () => {
  const w = world([{ id: 'a', enabled: false }, { id: 'b', enabled: false }, { id: 'c', enabled: true }], ['c']);
  const turnOn = createExclusiveOn(w.deps);
  const enable = (id: string) => turnOn(id, async () => { const p = await w.deps.store.update(id, { enabled: true }); await w.deps.manager.applyConfigChange(p); });
  await Promise.all([enable('a'), enable('b')]);
  expect(w.on()).toEqual(['b']);
});

it('a refused start brings the others back ALIVE even when their process exits late (the stop is awaited first)', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a'], ['b'], { slowStopMs: 30 });
  await expect(createExclusiveOn(w.deps)('b', () => w.deps.manager.spawn('b'))).rejects.toThrow('b: no usable companion CLI');
  await settle(60); // past any late exit
  expect(w.store.get('a')!.enabled).toBe(true);
  expect(w.states.get('a')).toBe('running');
  expect(w.calls.indexOf('spawn b')).toBeGreaterThan(w.calls.indexOf('stop a'));
});

it('the asked one comes on only after the others have really exited', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a'], [], { slowStopMs: 30 });
  let aAtStart: string | undefined;
  await createExclusiveOn(w.deps)('b', async () => { aAtStart = w.states.get('a'); return w.deps.manager.spawn('b'); });
  expect(aAtStart).toBe('stopped');
  expect(w.on()).toEqual(['b']);
});

it('a start that ends in error (a missing command) is a failure: the others come back and the error is plain', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a'], [], { broken: ['b'] });
  const failed = vi.fn(async () => undefined);
  const err = <Error & { statusCode?: number; code?: string }>await createExclusiveOn(w.deps)('b', () => w.deps.manager.spawn('b'), { onFailed: failed }).catch((e: unknown) => e as Error & { statusCode?: number; code?: string });
  expect(err).toBeInstanceOf(Error);
  expect(err.message).toBe('b did not start: spawn failed: spawn gemini ENOENT');
  expect(err.statusCode).toBe(409);
  expect(err.code).toBe('persona_start_failed');
  expect(failed).toHaveBeenCalledTimes(1);
  expect(w.states.get('a')).toBe('running');
  expect(w.store.get('a')!.enabled).toBe(true);
  expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ on: 'b', restored: ['a'] }), 'one persona on: b did not start; a back on');
});

it('a thrown start also runs the caller\u2019s undo before the others come back', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'b', enabled: false }], ['a'], ['b']);
  const order: string[] = [];
  const failed = vi.fn(async () => { order.push('undo'); });
  await expect(createExclusiveOn(w.deps)('b', async () => { order.push('start'); return w.deps.manager.spawn('b'); }, { onFailed: failed })).rejects.toThrow();
  expect(order).toEqual(['start', 'undo']);
  expect(w.on()).toEqual(['a']);
});


/** The one place that knows a persona went from Off to On tells the warm-up, once. */
it('a persona that comes on from Off is announced once, after it is really on', async () => {
  const w = world([{ id: 'a', enabled: true }, { id: 'c', enabled: false }], ['a']);
  const onCameOn = vi.fn(() => { expect(w.states.get('c')).toBe('running'); });
  await createExclusiveOn({ ...w.deps, onCameOn })('c', () => w.deps.manager.spawn('c'));
  expect(onCameOn).toHaveBeenCalledTimes(1);
  expect(onCameOn).toHaveBeenCalledWith('c');
});

it('a save that asks for On while the persona is already on announces nothing (an editor Save, a brain switch)', async () => {
  const w = world([{ id: 'c', enabled: true }], ['c']);
  const onCameOn = vi.fn();
  await createExclusiveOn({ ...w.deps, onCameOn })('c', () => w.deps.manager.spawn('c'));
  expect(onCameOn).not.toHaveBeenCalled();
});

it('a start that is refused, or ends in error, announces nothing', async () => {
  const refused = world([{ id: 'c', enabled: false }], [], ['c']);
  const onCameOn = vi.fn();
  await expect(createExclusiveOn({ ...refused.deps, onCameOn })('c', () => refused.deps.manager.spawn('c'))).rejects.toThrow();
  const broken = world([{ id: 'c', enabled: false }], [], [], { broken: ['c'] });
  await expect(createExclusiveOn({ ...broken.deps, onCameOn })('c', () => broken.deps.manager.spawn('c'))).rejects.toThrow();
  expect(onCameOn).not.toHaveBeenCalled();
});

it('an announcement that throws never fails the On', async () => {
  const w = world([{ id: 'c', enabled: false }]);
  const onCameOn = vi.fn(() => { throw new Error('warm-up wiring broke'); });
  await expect(createExclusiveOn({ ...w.deps, onCameOn })('c', () => w.deps.manager.spawn('c'))).resolves.toBeDefined();
  expect(w.on()).toEqual(['c']);
});
