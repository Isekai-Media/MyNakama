/** The Companion Studio's worlds (2026-12-05: "Only when OBS is connected then the world shows"): the OBS world is
 *  offered only while the app's one OBS state says connected; a saved OBS world is kept and is back once OBS connects. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OBS_ENVIRONMENT_WORLD } from '@nakama/contracts/settings';

const STONE = { id: 'obs_stage_stone', name: 'OBS Stage - Stone' };
const OBS = { id: OBS_ENVIRONMENT_WORLD, name: 'OBS Stage - Face-cam' };
const h = vi.hoisted(() => ({ stages: [] as unknown[], obs: null as null | { state: 'connected' | 'unknown' }, saved: null as string | null, patch: vi.fn(async () => undefined) }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [Array.isArray(init) && h.stages.length && init.length === 0 ? h.stages.shift() : init, () => undefined],
  useEffect: () => undefined,
}));
vi.mock('../../store/obsScene.ts', () => ({ useObsScene: (pick: (s: { snapshot: typeof h.obs }) => unknown) => pick({ snapshot: h.obs }) }));
vi.mock('../../store/streamerSetup.ts', () => ({
  useStreamerSetup: (pick: (s: unknown) => unknown) => pick({ view: { overlayWorld: h.saved, overlaySize: '1920x1080', shadowOff: [], facecamRect: null, sourceMarks: {} }, patch: h.patch }),
}));
vi.mock('../../store/settings.ts', () => ({ useSettings: (pick: (s: unknown) => unknown) => pick({ snapshot: null }) }));
vi.mock('../../store/personas.ts', () => ({ usePersonas: (pick: (s: unknown) => unknown) => pick({ byId: {}, order: [] }) }));
import { useStageLink } from './useStageLink.ts';

/** One render with the installed stages [OBS, Stone] and OBS in the given state. */
function render(obs: typeof h.obs, saved: string | null) {
  h.obs = obs;
  h.saved = saved;
  h.stages = [[OBS, STONE], []];
  return useStageLink();
}

beforeEach(() => { h.patch.mockClear(); });

describe('the Companion Studio`s worlds', () => {
  it('the OBS world is absent while OBS is not connected (unknown, or not answered yet), and the world in force is Stone', () => {
    for (const obs of [{ state: 'unknown' as const }, null]) {
      const s = render(obs, OBS_ENVIRONMENT_WORLD);
      expect(s.stages.map((w) => w.id)).toEqual([STONE.id]);
      expect(s.world).toBe(STONE.id);
    }
  });

  it('the OBS world is there again once OBS connects, and the saved OBS world is in force again (it was never overwritten)', () => {
    render({ state: 'unknown' }, OBS_ENVIRONMENT_WORLD);
    const s = render({ state: 'connected' }, OBS_ENVIRONMENT_WORLD);
    expect(s.stages.map((w) => w.id)).toEqual([OBS_ENVIRONMENT_WORLD, STONE.id]);
    expect(s.world).toBe(OBS_ENVIRONMENT_WORLD);
    expect(h.patch).not.toHaveBeenCalled();
  });

  it('Stone, once picked, stays Stone whether OBS is connected or not', () => {
    expect(render({ state: 'connected' }, STONE.id).world).toBe(STONE.id);
    expect(render({ state: 'unknown' }, STONE.id).world).toBe(STONE.id);
  });
});
