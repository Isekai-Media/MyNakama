/**
 * Facing on a stage, beside the facing pin (overlayScene.facing.test.ts): on an OBS stage world (a v2
 * manifest, where the viewer is the camera) the standalone companion faces the camera, and only the
 * companion; other props keep the scene's own facing. A v1 avatar world is unchanged.
 */
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ fired: [] as any[], species: null as any, manifestVersion: 2 }));
vi.mock('../api/avatar.ts', async (original) => {
  const real = await original<typeof import('../api/avatar.ts')>();
  return {
    ...real,
    avatarAssetUrl: (rel: string) => '/asset/' + rel,
    creatureCardUrl: () => undefined,
    getAvatarWorlds: async () => ({ root: '', worlds: [{ id: 'stage', name: 'Stage', rel: 'worlds/stage/world.glb', meta: { manifestVersion: h.manifestVersion } }] }),
    getAvatarProps: async () => ({ root: '', props: ['pkg-a', 'ball'].map((id) => ({ id, name: id, rel: `props/${id}/prop.glb`, meta: {}, anchors: [] })) }),
    // The scene's own facing for each placed prop (what placeProps decides from the world's slots).
    placeProps: (_props: unknown, ids: string[]) => ids.map((id) => ({ id, pos: [0, 0, 0], facing: Math.PI })),
  };
});
vi.mock('../api/species.ts', () => ({ getSpecies: async () => { if (!h.species) throw new Error('no daemon'); return h.species; } }));
import { applyScene } from './overlayScene.ts';

async function placed(props: string[], standalone = true) {
  h.fired.length = 0;
  await applyScene({ world: 'stage', atmosphere: '', props }, async (c) => { h.fired.push(c); }, standalone);
  return Object.fromEntries(h.fired.find((c) => c.cmd === 'scene' && Array.isArray(c.props)).props.map((p: { id: string; facing: number }) => [p.id, p.facing]));
}

describe('on a stage world', () => {
  it('the chosen companion faces the camera; another prop keeps the scene\'s facing', async () => {
    h.species = { species: [{ id: 'alpha', propId: '', name: 'Alpha', family: null, birth: null, manifest: 2, manifestRel: 'companions/ground-quadruped/alpha/companion.json' }], chosen: 'alpha' };
    expect(await placed(['alpha', 'ball'])).toEqual({ alpha: 0, ball: Math.PI });
    // A scene that saved no companion gets the one in use, facing the camera, and its other prop is not turned.
    expect(await placed(['ball'])).toEqual({ alpha: 0, ball: Math.PI });
  });

  it('when the daemon cannot say which species is chosen, the companion slot (the first prop) faces the camera', async () => {
    h.species = null;
    expect(await placed(['pkg-a', 'ball'])).toEqual({ 'pkg-a': 0, ball: Math.PI });
  });

  it('a v1 avatar world keeps the scene\'s facing, as before', async () => {
    h.manifestVersion = 1;
    h.species = null;
    try {
      expect(await placed(['pkg-a', 'ball'])).toEqual({ 'pkg-a': Math.PI, ball: Math.PI });
    } finally {
      h.manifestVersion = 2;
    }
  });

  it('with an avatar (not standalone), nothing changes', async () => {
    h.species = null;
    expect(await placed(['pkg-a', 'ball'], false)).toEqual({ 'pkg-a': Math.PI, ball: Math.PI });
  });
});
