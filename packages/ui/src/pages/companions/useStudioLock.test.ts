/** The studio's lock as hooks (port S8, Part A): the staged load follows the companion in use, and the unlock is
 *  recorded for that load only. The rules are companionSwitch.ts's; this pins the wiring. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ effects: [] as Array<() => unknown>, seed: [] as unknown[], sets: [] as Array<ReturnType<typeof vi.fn>> }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => {
    const set = vi.fn();
    h.sets.push(set);
    return [h.seed.length > 0 ? h.seed.shift() : init, set];
  },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
import { useStagedCompanion, useStudioLock } from './useStudioLock.ts';
import { NOT_STAGED } from './companionSwitch.ts';

const run = (): void => { for (const fn of h.effects) fn(); };
beforeEach(() => { h.effects = []; h.seed = []; h.sets = []; });

it('nothing is staged at the first paint; the first effect stages the load', () => {
  expect(useStagedCompanion(null, false)).toBe(NOT_STAGED);
  run();
  const update = h.sets[0]!.mock.calls[0]![0] as (prev: typeof NOT_STAGED) => unknown;
  expect(update(NOT_STAGED)).toEqual({ companion: null, load: 1, reloads: 0 });
});

it('a switch stages a new load that reloads the preview', () => {
  h.seed = [{ companion: 'd3', load: 2, reloads: 0 }];
  useStagedCompanion('fox', false);
  run();
  const update = h.sets[0]!.mock.calls[0]![0] as (prev: object) => unknown;
  expect(update({ companion: 'd3', load: 2, reloads: 0 })).toEqual({ companion: 'fox', load: 3, reloads: 1 });
});

it('the lock records the unlock for the staged load when its pipeline is done, and not before', () => {
  const load = { companion: 'fox', load: 3, reloads: 1 };
  expect(useStudioLock(false, load, 'fox')).toMatchObject({ unlocked: false, overlayGone: false });
  run();
  expect(h.sets[0]).not.toHaveBeenCalled();
  h.effects = []; h.sets = [];
  useStudioLock(true, load, 'fox');
  run();
  expect(h.sets[0]).toHaveBeenCalledWith(3);
});

it('a done that belongs to the companion before the switch records nothing', () => {
  useStudioLock(true, { companion: 'd3', load: 2, reloads: 0 }, 'fox');
  run();
  expect(h.sets[0]).not.toHaveBeenCalled();
});

it('the fade is recorded for the load it ended on, and the overlay is gone only for that load', () => {
  const load = { companion: 'd3', load: 2, reloads: 0 };
  h.seed = [2, null];
  const lock = useStudioLock(true, load, 'd3');
  expect(lock).toMatchObject({ unlocked: true, overlayGone: false });
  lock.onFaded();
  expect(h.sets[1]).toHaveBeenCalledWith(2);
  h.seed = [2, 2];
  expect(useStudioLock(true, load, 'd3')).toMatchObject({ unlocked: true, overlayGone: true });
  h.seed = [2, 2];
  expect(useStudioLock(false, { companion: 'fox', load: 3, reloads: 1 }, 'fox')).toMatchObject({ unlocked: false, overlayGone: false });
});
