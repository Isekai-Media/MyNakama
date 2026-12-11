/** The overlay and the desktop presenter place the companion in use, read from the daemon. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ species: vi.fn(), fire: vi.fn() }));
vi.mock('../api/species.ts', () => ({ getSpecies: h.species }));
vi.mock('../api/avatar.ts', () => ({
  avatarAssetUrl: (rel: string) => `/asset?rel=${rel}`,
  getAvatarWorlds: async () => ({ worlds: [] }),
  // The library: two plain props, and the old species package's folder (a prop of category companion, until Part B).
  getAvatarProps: async () => ({ props: [
    ...['ball', 'lamp'].map((id) => ({ id, rel: `props/${id}/prop.glb`, anchors: [], meta: {} })),
    { id: 'pkg-old', rel: 'props/pkg-old/prop.glb', category: 'companion', anchors: [], meta: { category: 'companion', creature: { id: 'old', card: 'creature.json' } } },
  ] }),
  placeProps: (props: Array<{ id: string }>, ids: string[]) => ids.filter((id) => props.some((p) => p.id === id)).map((id) => ({ id, pos: [0, 0, 0], facing: 0 })),
}));
import { applyScene } from './overlayScene.ts';

const companion = (id: string) => ({ id, propId: '', name: id, family: null, birth: null, manifest: 2, manifestRel: `companions/ground-quadruped/${id}/companion.json` });
const installed = [companion('alpha'), companion('beta')];
const placed = () => h.fire.mock.calls.map((c) => c[0]).find((c) => c.cmd === 'scene' && c.props)?.props.map((p: { id: string }) => p.id);

beforeEach(() => { h.fire.mockReset().mockResolvedValue(undefined); h.species.mockReset(); });

it('places the companion in use instead of the one saved in the scene', async () => {
  h.species.mockResolvedValue({ species: installed, chosen: 'beta' });
  await applyScene({ world: '', atmosphere: '', props: ['alpha', 'ball'] }, h.fire, true);
  expect(placed()).toEqual(['beta', 'ball']);
});

it('places it instead of the old species package a scene saved, too', async () => {
  h.species.mockResolvedValue({ species: installed, chosen: 'beta' });
  await applyScene({ world: '', atmosphere: '', props: ['pkg-old', 'ball'] }, h.fire, true);
  expect(placed()).toEqual(['beta', 'ball']);
});

it('an unreachable species list leaves the saved scene\'s plain props as they are, and places no old package', async () => {
  h.species.mockRejectedValue(new Error('offline'));
  await applyScene({ world: '', atmosphere: '', props: ['pkg-old', 'ball', 'lamp'] }, h.fire, true);
  expect(placed()).toEqual(['ball', 'lamp']);
});
