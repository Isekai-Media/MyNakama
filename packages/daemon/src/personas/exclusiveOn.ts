/**
 * One persona on at a time: turning another persona on turns off any persona already on. A persona is ON when manually enabled this session or running.
 * Before one comes on, every other on persona is
 * stopped and saved off, each awaited until its process has really exited; then the asked one comes on. A failed start
 * (thrown, or a module left in state error, such as a missing command) puts the others back exactly as they were, alive,
 * and the failure goes to the caller, so no persona is silently lost. Calls only: the store and the manager are not
 * changed; the manager's awaited stop includes the main session and its owned role CLIs.
 * The routes call it on every path that turns a persona on (server/routes/personas.ts).
 */
import { logger } from '../core/logger.js';
import type { PersonaManager } from './manager.js';
import type { PersonaStore } from './store.js';

export interface ExclusiveOnDeps {
  store: Pick<PersonaStore, 'list' | 'read' | 'update'>;
  manager: Pick<PersonaManager, 'get' | 'stopAndWait' | 'spawn' | 'applyConfigChange'>;
  /** Told once when a persona really went from Off to On (never for a save while it is already on). Its
   *  failure is logged and never fails the On (the warm-up and greeting start here). */
  onCameOn?: (id: string) => void;
}

interface OnPersona {
  id: string;
  enabled: boolean;
  live: boolean;
}

/** The personas that are on besides `id`: enabled, or live (running or spawning). Pure. */
export function othersOn(personas: ReadonlyArray<{ id: string; enabled: boolean }>, isLive: (id: string) => boolean, id: string): OnPersona[] {
  return personas
    .filter((p) => p.id !== id)
    .map((p) => ({ id: p.id, enabled: p.enabled, live: isLive(p.id) }))
    .filter((p) => p.enabled || p.live);
}

const names = (list: readonly OnPersona[]): string => list.map((p) => p.id).join(', ');

/** What the caller may add to a turn-on: an undo of its own save, run when the start failed, before the others return. */
interface TurnOnOptions {
  onFailed?: () => Promise<void>;
}

/** A start that resolved but left the persona's module in error (a missing command: the spawn error is swallowed). */
function startFailed(id: string, detail: string | undefined): Error {
  return Object.assign(new Error(`${id} did not start: ${detail ?? 'the CLI did not start'}`), { statusCode: 409, code: 'persona_start_failed' });
}
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * The rule, serialized (two asks at once take turns, so they never leave two on): `turnOn(id, comeOn)` turns the others
 * off, then runs `comeOn` (the route's own start or save); if it throws, the others come back and the error is rethrown.
 */
export function createExclusiveOn(deps: ExclusiveOnDeps): <T>(id: string, comeOn: () => Promise<T>, opts?: TurnOnOptions) => Promise<T> {
  const { store, manager, onCameOn } = deps;
  const isLive = (id: string): boolean => {
    const state = manager.get(id)?.state;
    return state === 'running' || state === 'spawning';
  };

  // Off means exited: the module reads running until its process exit lands (~230 ms on Windows), and a restore that
  // came in between would only refresh a dying module's config and leave it dead. So the stop is awaited, then saved.
  const turnOff = async (p: OnPersona): Promise<void> => {
    await manager.stopAndWait(p.id);
    if (p.enabled) await manager.applyConfigChange(await store.update(p.id, { enabled: false }));
  };

  /** As they were: an enabled one saved on again (which starts it), a live-only one started. Each on its own. */
  const restore = async (off: readonly OnPersona[]): Promise<string[]> => {
    const back: string[] = [];
    for (const p of off) {
      try {
        await manager.stopAndWait(p.id);
        if (p.enabled) await manager.applyConfigChange(await store.update(p.id, { enabled: true }));
        else await manager.spawn(p.id);
        if (manager.get(p.id)?.state === 'error') throw startFailed(p.id, manager.get(p.id)?.detail);
        back.push(p.id);
      } catch (err) {
        logger.error({ personaId: p.id, err: message(err) }, 'one persona on: a persona could not be put back on');
      }
    }
    return back;
  };

  const announce = (id: string): void => {
    try { onCameOn?.(id); }
    catch (err) { logger.warn({ personaId: id, err: message(err) }, 'one persona on: the came-on hook failed'); }
  };

  const run = async <T>(id: string, comeOn: () => Promise<T>, opts: TurnOnOptions = {}): Promise<T> => {
    await store.read(id); // an unknown persona changes nothing
    const off = othersOn(await store.list(), isLive, id);
    const touched: OnPersona[] = [];
    const wasLive = isLive(id);
    try {
      for (const p of off) { touched.push(p); await turnOff(p); }
      const result = await comeOn();
      const mod = manager.get(id);
      if (mod?.state === 'error') throw startFailed(id, mod.detail);
      if (off.length > 0) logger.info({ on: id, off: off.map((p) => p.id) }, `one persona on: ${names(off)} off, ${id} on`);
      if (!wasLive && isLive(id)) announce(id);
      return result;
    } catch (err) {
      await opts.onFailed?.().catch((undoErr: unknown) => logger.error({ personaId: id, err: message(undoErr) }, 'one persona on: the failed start could not be undone'));
      if (off.length > 0) {
        const restored = await restore(touched);
        logger.warn({ on: id, restored, err: message(err) }, `one persona on: ${id} did not start; ${restored.join(', ')} back on`);
      }
      throw err;
    }
  };

  let chain: Promise<unknown> = Promise.resolve();
  return <T>(id: string, comeOn: () => Promise<T>, opts?: TurnOnOptions): Promise<T> => {
    const next = chain.then(() => run(id, comeOn, opts));
    chain = next.catch(() => undefined);
    return next;
  };
}
