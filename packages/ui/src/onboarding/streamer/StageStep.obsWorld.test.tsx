/** Onboarding's stage step (2026-12-05: "Only when OBS is connected then the world shows"): the OBS world is
 *  offered only while OBS is connected, the same rule as the Companion Studio; a saved OBS world is kept. The setup
 *  fills the window in place of the shell, so the step holds its own OBS watch. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { OBS_ENVIRONMENT_WORLD } from '@nakama/contracts/settings';

const STONE = { id: 'obs_stage_stone', name: 'OBS Stage - Stone', thumbRel: null };
const OBS = { id: OBS_ENVIRONMENT_WORLD, name: 'OBS Stage - Face-cam', thumbRel: null };
const h = vi.hoisted(() => ({
  stages: [] as unknown[], obs: null as null | { state: string }, saved: null as string | null,
  patch: vi.fn(async () => undefined), set: vi.fn(), stop: vi.fn(), watch: vi.fn(), effects: [] as (() => unknown)[],
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [Array.isArray(init) ? h.stages : init, () => undefined],
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../../api/avatar.ts', () => ({ avatarAssetUrl: (p: string) => p, getAvatarWorlds: vi.fn(async () => ({ worlds: [] })) }));
vi.mock('../../api/obsScenes.ts', () => ({ watchObsScenes: h.watch }));
vi.mock('../../store/obsScene.ts', () => {
  const useObsScene = (pick: (s: { snapshot: typeof h.obs }) => unknown) => pick({ snapshot: h.obs });
  useObsScene.getState = () => ({ snapshot: h.obs, set: h.set });
  return { useObsScene };
});
vi.mock('../../store/streamerSetup.ts', () => ({ useStreamerSetup: (pick: (s: unknown) => unknown) => pick({ view: { overlayWorld: h.saved }, patch: h.patch }) }));
vi.mock('./useOverlayLink.ts', () => ({ useOverlayLink: () => null }));
import { StageStep } from './StageStep.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

/** One render with the installed stages [OBS, Stone]: the radios' ids and the checked one. */
function render(obs: typeof h.obs, saved: string | null) {
  h.obs = obs;
  h.saved = saved;
  h.stages = [OBS, STONE];
  const radios = elements(StageStep({ onNext: () => undefined, last: false })).filter((n) => n.props?.role === 'radio');
  return { ids: radios.map((n) => String(n.key)), checked: radios.filter((n) => n.props['aria-checked']).map((n) => String(n.key)) };
}

beforeEach(() => { h.patch.mockClear(); h.watch.mockReset().mockReturnValue(h.stop); h.effects = []; });

describe('onboarding`s stage step', () => {
  it('with OBS off (unknown, or not answered yet) the OBS world is not listed', () => {
    for (const obs of [{ state: 'unknown' }, null]) expect(render(obs, STONE.id).ids).toEqual([STONE.id]);
  });

  it('with OBS connected it is listed, and a saved OBS world is the one checked', () => {
    const s = render({ state: 'connected' }, OBS_ENVIRONMENT_WORLD);
    expect(s.ids).toEqual([OBS.id, STONE.id]);
    expect(s.checked).toEqual([OBS.id]);
  });

  it('a saved OBS world while OBS is off: Stone is in force, as in the Studio, never an empty pick, and the saved world is not overwritten', () => {
    const s = render({ state: 'unknown' }, OBS_ENVIRONMENT_WORLD);
    expect(s.checked).toEqual([STONE.id]);
    expect(h.patch).not.toHaveBeenCalled();
  });

  it('the step feeds the app`s OBS state itself (the shell is not mounted while the setup fills the window), and stops on leave', () => {
    render(null, null);
    const stops = h.effects.map((fn) => fn());
    expect(h.watch).toHaveBeenCalledTimes(1);
    expect(h.watch).toHaveBeenCalledWith(h.set);
    for (const stop of stops) if (typeof stop === 'function') stop();
    expect(h.stop).toHaveBeenCalledTimes(1);
  });
});
