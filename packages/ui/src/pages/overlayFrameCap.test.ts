/** The overlay page hands the renderer its frame cap (C1): the link's `fps=`, then the prefs the daemon sent, then 60.
 *  The Studio preview is this same page in an iframe (previewLink adds no `fps=`), so it follows the prefs live. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ effects: [] as Array<{ fn: () => unknown; deps: unknown[] }> }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (fn: () => unknown, deps: unknown[]) => { h.effects.push({ fn, deps }); },
}));
import { useOverlayFrameCap, type FrameCapStage } from './overlayFrameCap.ts';
import { FRAME_CAP_UNCAPPED } from '../lib/companionPrefs.ts';
import { previewLink } from '../lib/companionStudio.ts';

beforeEach(() => { h.effects = []; });

function applied(stage: FrameCapStage, search: string): number[] {
  const set = vi.fn();
  useOverlayFrameCap({ ...stage, setFrameCap: set }, new URLSearchParams(search));
  h.effects.forEach((e) => e.fn());
  return set.mock.calls.map((c) => c[0] as number);
}

it('the link wins over the prefs', () => {
  expect(applied({ prefsFrameCap: 30 }, 'persona=x&fps=60')).toEqual([60]);
  expect(applied({ prefsFrameCap: 60 }, 'fps=30')).toEqual([30]);
});

it('without a link the prefs the daemon sent decide, and before any (or from an old daemon) it is 60', () => {
  expect(applied({ prefsFrameCap: 30 }, 'persona=x')).toEqual([30]);
  expect(applied({ prefsFrameCap: 120 }, 'persona=x')).toEqual([120]);
  expect(applied({}, 'persona=x')).toEqual([60]);
  expect(applied({}, 'fps=144')).toEqual([60]);
});

it('uncapped (the prefs number or the link word) reaches the renderer as Infinity', () => {
  expect(applied({ prefsFrameCap: FRAME_CAP_UNCAPPED }, 'persona=x')).toEqual([Infinity]);
  expect(applied({ prefsFrameCap: 30 }, 'fps=uncapped')).toEqual([Infinity]);
});

it('the Studio preview (the overlay link marked preview) follows a live prefs change: each new prefs value is a new pick', () => {
  const search = new URL(previewLink('http://127.0.0.1:3737/overlay?persona=x')).search;
  expect(applied({ prefsFrameCap: 60 }, search)).toEqual([60]);
  h.effects = [];
  expect(applied({ prefsFrameCap: 120 }, search)).toEqual([120]);
  h.effects = [];
  expect(applied({ prefsFrameCap: FRAME_CAP_UNCAPPED }, search)).toEqual([Infinity]);
});

it('a prefs change applies again (the effect follows the prefs and the setter)', () => {
  useOverlayFrameCap({ setFrameCap: vi.fn(), prefsFrameCap: 60 }, new URLSearchParams(''));
  expect(h.effects[0]!.deps).toEqual(expect.arrayContaining([60]));
});

it('a stage without the setter yet (the engine half not landed) does nothing and does not throw', () => {
  useOverlayFrameCap({ prefsFrameCap: 60 }, new URLSearchParams('fps=30'));
  expect(() => h.effects.forEach((e) => e.fn())).not.toThrow();
});
