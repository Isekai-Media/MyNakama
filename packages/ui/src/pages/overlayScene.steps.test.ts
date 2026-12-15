/** A step of the scene that fails does not keep the companion off the stage. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ apply: vi.fn(), worlds: vi.fn() }));
vi.mock('../api/species.ts', () => ({ getSpecies: async () => { throw new Error('offline'); } }));
vi.mock('../api/avatar.ts', () => ({
  avatarAssetUrl: (rel: string) => `/asset?rel=${rel}`,
  getAvatarWorlds: h.worlds,
  getAvatarProps: async () => ({ props: [{ id: 'ball', rel: 'props/ball/prop.glb', anchors: [], meta: {} }] }),
  placeProps: (props: Array<{ id: string }>, ids: string[]) => ids.filter((id) => props.some((p) => p.id === id)).map((id) => ({ id, pos: [0, 0, 0], facing: 0 })),
}));
import { applyScene } from './overlayScene.ts';

const placed = () => h.apply.mock.calls.map((c) => c[0]).find((c) => c.cmd === 'scene' && c.props)?.props.map((p: { id: string }) => p.id);

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  h.apply.mockReset().mockResolvedValue(undefined);
  h.worlds.mockReset().mockResolvedValue({ worlds: [] });
});
afterEach(() => { warn.mockRestore(); });

it('an unreadable world list still places the props, and nothing is on stage', async () => {
  h.worlds.mockRejectedValue(new Error('avatar worlds 500'));
  expect(await applyScene({ world: 'obs_stage_stone', atmosphere: '', props: ['ball'] }, h.apply, true)).toBeNull();
  expect(placed()).toEqual(['ball']);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('world step failed'), expect.any(Error));
});

it('an old saved atmosphere naming a library id the V1 cut removed is ignored: no atmosphere, no warning, the props still placed', async () => {
  for (const cut of ['soft_day', 'golden_sunset', 'toString']) {
    h.apply.mockClear();
    await applyScene({ world: '', atmosphere: cut, props: ['ball'] }, h.apply, true);
    expect(h.apply.mock.calls.some((c) => c[0].cmd === 'atmosphere'), cut).toBe(false);
    expect(placed()).toEqual(['ball']);
  }
  expect(warn).not.toHaveBeenCalled();
});

it('a built-in atmosphere preset is still applied, with no HDRI', async () => {
  await applyScene({ world: '', atmosphere: 'night', props: [] }, h.apply, true);
  expect(h.apply).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'atmosphere', hdriUrl: '' }));
});

it('a step its stage refuses does not stop the next', async () => {
  h.apply.mockImplementation(async (c: { cmd: string }) => { if (c.cmd === 'atmosphere') throw new Error('refused'); });
  await applyScene({ world: '', atmosphere: 'night', props: ['ball'], shadows: true }, h.apply, true);
  expect(placed()).toEqual(['ball']);
  expect(h.apply).toHaveBeenCalledWith({ cmd: 'fx', shadows: true, groundGlow: false });
  expect(warn).toHaveBeenCalledTimes(1);
});
