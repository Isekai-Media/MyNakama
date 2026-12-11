/** The idle rate: a renderer page hands its renderer the idle rate beside the frame cap: the link's
 *  `idlefps=`, then the prefs the daemon sent (resolved for the profile), then none. Off reaches the renderer as null. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ effects: [] as Array<{ fn: () => unknown; deps: unknown[] }> }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (fn: () => unknown, deps: unknown[]) => { h.effects.push({ fn, deps }); },
}));
import { useOverlayFrameCap, type FrameCapStage } from './overlayFrameCap.ts';
import { idleRateParam, pickIdleRate } from '../lib/companionPrefs.ts';

beforeEach(() => { h.effects = []; });

function applied(stage: FrameCapStage, search: string): Array<number | null> {
  const set = vi.fn();
  useOverlayFrameCap({ ...stage, setFrameCap: () => undefined, setIdleFps: set }, new URLSearchParams(search));
  h.effects.forEach((e) => e.fn());
  return set.mock.calls.map((c) => c[0] as number | null);
}

it('the link reads idlefps=10, 12, 15, 20, 30 or off; anything else is no choice', () => {
  for (const n of [10, 12, 15, 20, 30]) expect(idleRateParam(new URLSearchParams(`idlefps=${n}`))).toBe(n);
  expect(idleRateParam(new URLSearchParams('idlefps=off'))).toBe(0);
  expect(idleRateParam(new URLSearchParams('idlefps=0'))).toBe(0);
  for (const bad of ['idlefps=7', 'idlefps=fast', 'fps=30', '']) expect(idleRateParam(new URLSearchParams(bad))).toBeNull();
});

it('the link, then the prefs, then none; off is null for the renderer', () => {
  expect(pickIdleRate(20, 15)).toBe(20);
  expect(pickIdleRate(null, 15)).toBe(15);
  expect(pickIdleRate(0, 15)).toBeNull();
  expect(pickIdleRate(null, 0)).toBeNull();
  expect(pickIdleRate(null, undefined)).toBeNull();
  expect(pickIdleRate(null, 17)).toBeNull();
});

it('the page hands the renderer the pick: the desk\'s 15 from the daemon, none on a stream, the link over both', () => {
  expect(applied({ prefsIdleRate: 15 }, 'persona=x')).toEqual([15]);
  expect(applied({ prefsIdleRate: 0 }, 'persona=x')).toEqual([null]);
  expect(applied({}, 'persona=x')).toEqual([null]);
  expect(applied({ prefsIdleRate: 15 }, 'idlefps=off')).toEqual([null]);
  expect(applied({ prefsIdleRate: 0 }, 'idlefps=20')).toEqual([20]);
});

it('a build whose stage has no idle-rate hook does nothing', () => {
  useOverlayFrameCap({ prefsIdleRate: 15 }, new URLSearchParams(''));
  expect(() => h.effects.forEach((e) => e.fn())).not.toThrow();
});
