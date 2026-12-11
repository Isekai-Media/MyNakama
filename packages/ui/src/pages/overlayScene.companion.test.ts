/**
 * Port S8, Part B: with a manifest v2 companion in use, the scene the overlay and the desktop presenter put on stage
 * holds ONE companion item whose `creatureUrl` is its `companion.json` through the library's asset route. That link is
 * what the renderer loads a v2 companion from (`isManifestV2Url`, the engine's own check, imported here so the two
 * cannot drift). Placement is the library's real `placeProps`: only the daemon reads are stood in.
 *
 * Port S10, Part A: the daemon lists only such companions. The old species package's prop folder (`props/d3/`) is
 * still in the library until Part B, and a scene saved before still names it: it is never placed, whatever the
 * daemon says.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  species: null as unknown,
  props: [] as Array<Record<string, unknown>>,
  worlds: [] as Array<Record<string, unknown>>,
  fired: [] as any[],
}));
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p, isTauri: () => false }));
vi.mock('../api/avatar.ts', async (original) => ({
  ...(await original<typeof import('../api/avatar.ts')>()),
  getAvatarWorlds: async () => ({ root: '', worlds: h.worlds }),
  getAvatarProps: async () => ({ root: '', props: h.props }),
}));
vi.mock('../api/species.ts', () => ({ getSpecies: async () => { if (!h.species) throw new Error('no daemon'); return h.species; } }));
import { isManifestV2Url } from '../avatar/companion/v2/load.ts';
import { applyScene } from './overlayScene.ts';

const FOX_REL = 'companions/ground-quadruped/fox/companion.json';
const FOX_URL = `/api/avatar/library/asset?rel=${encodeURIComponent(FOX_REL)}`;
const DRAGON_REL = 'companions/winged-quadruped/dragon/companion.json';
const DRAGON_URL = `/api/avatar/library/asset?rel=${encodeURIComponent(DRAGON_REL)}`;
const dragon = { id: 'dragon', propId: '', name: 'Dragon', family: 'winged-quadruped', birth: null, thumbRel: null, description: null, manifest: 2, manifestRel: DRAGON_REL };
const fox = { id: 'fox', propId: '', name: 'Fox', family: 'ground-quadruped', birth: null, thumbRel: null, description: null, manifest: 2, manifestRel: FOX_REL };
const prop = (id: string, meta: Record<string, unknown> = {}) => ({ id, name: id, rel: `props/${id}/prop.glb`, anchors: [], meta, ...(meta.category ? { category: meta.category } : {}) });

type Item = { id: string; url: string; pos: number[]; facing: number; creatureUrl?: string; defaultClip?: string };
async function placed(scene: { world?: string; props: string[] }, standalone = true): Promise<Item[]> {
  h.fired.length = 0;
  await applyScene({ world: scene.world ?? '', atmosphere: '', props: scene.props }, async (c) => { h.fired.push(c); }, standalone);
  return h.fired.find((c) => c.cmd === 'scene' && Array.isArray(c.props))?.props ?? [];
}

beforeEach(() => {
  h.species = { species: [fox, dragon], chosen: 'fox' };
  // The library as it is until Part B: the old package's folder is still a prop of category companion.
  h.props = [prop('d3', { category: 'companion', defaultClip: 'stand_idle', creature: { id: 'd3', card: 'creature.json' } }), prop('ball')];
  h.worlds = [];
});

describe('a manifest v2 companion in use', () => {
  it('is the ONE companion item on the scene, loaded from its companion.json; the old companion is gone', async () => {
    const items = await placed({ props: ['d3', 'ball'] });
    expect(items.map((i) => i.id)).toEqual(['fox', 'ball']);
    const [companion, ball] = items;
    expect(companion!.creatureUrl).toBe(FOX_URL);
    expect(isManifestV2Url(companion!.creatureUrl!)).toBe(true);
    expect(companion!.pos).toHaveLength(3);
    expect(companion!.facing).toBe(0);
    expect('defaultClip' in companion!).toBe(false);
    expect(ball!.creatureUrl).toBeUndefined();
    expect(items.filter((i) => i.creatureUrl).length).toBe(1);
  });

  it('a standalone scene that saved no companion gets it too; a scene with an avatar and no companion does not', async () => {
    expect((await placed({ props: ['ball'] })).map((i) => i.id)).toEqual(['fox', 'ball']);
    expect((await placed({ props: [] })).map((i) => i.id)).toEqual(['fox']);
    expect((await placed({ props: ['ball'] }, false)).map((i) => i.id)).toEqual(['ball']);
  });

  it('on a stage world it takes the slot a companion takes and faces the camera; another prop keeps its own facing', async () => {
    h.worlds = [{ id: 'stage', name: 'Stage', rel: 'worlds/stage/world.glb', meta: { manifestVersion: 2, propSlots: [{ id: 'floor', pos: [1, 0, 2], facing: 90, accepts: ['companion'] }] } }];
    const items = await placed({ world: 'stage', props: ['d3', 'ball'] });
    const companion = items.find((i) => i.id === 'fox')!;
    expect(companion.pos).toEqual([1, 0, 2]);
    expect(companion.facing).toBe(0);
    expect(items.find((i) => i.id === 'ball')!.facing).toBe(180);
  });

  it('a library prop that has its id is not loaded in its place', async () => {
    h.props = [...h.props, prop('fox', { category: 'companion', creature: { id: 'oldfox', card: 'creature.json' } })];
    const items = await placed({ props: ['fox', 'ball'] });
    expect(items.map((i) => i.id)).toEqual(['fox', 'ball']);
    expect(items[0]!.creatureUrl).toBe(FOX_URL);
  });

  it('with no usable manifest path it is left off the scene, never placed as a broken item', async () => {
    h.species = { species: [dragon, { ...fox, manifestRel: '../settings.json' }], chosen: 'fox' };
    expect((await placed({ props: ['d3', 'ball'] })).map((i) => i.id)).toEqual(['ball']);
  });
});

/** Port S10, Part A: the old species package is in no scene. A scene item's `creatureUrl` is a companion.json or nothing. */
describe('a scene saved while the old species package was the companion', () => {
  const OLD_CARD = /props%2Fd3|creature\.json/;

  it('standalone: the companion in use takes its place; the old package is neither placed nor linked by its card', async () => {
    h.species = { species: [fox, dragon], chosen: 'dragon' };
    const items = await placed({ props: ['d3', 'ball'] });
    expect(items.map((i) => i.id)).toEqual(['dragon', 'ball']);
    expect(items[0]!.creatureUrl).toBe(DRAGON_URL);
    expect(isManifestV2Url(items[0]!.creatureUrl!)).toBe(true);
    expect(JSON.stringify(h.fired)).not.toMatch(OLD_CARD);
  });

  it('a scene with an avatar that had it as its companion gets the one in use', async () => {
    const items = await placed({ props: ['d3', 'ball'] }, false);
    expect(items.map((i) => i.id)).toEqual(['fox', 'ball']);
    expect(items[0]!.creatureUrl).toBe(FOX_URL);
  });

  it('when the daemon cannot say which companion is in use, the old package is still not placed', async () => {
    h.species = null;
    expect((await placed({ props: ['d3', 'ball'] })).map((i) => i.id)).toEqual(['ball']);
    expect((await placed({ props: ['d3', 'ball'] }, false)).map((i) => i.id)).toEqual(['ball']);
    expect(JSON.stringify(h.fired)).not.toMatch(OLD_CARD);
  });

  it('with no companion installed it is not placed either: the scene keeps its other props', async () => {
    h.species = { species: [], chosen: null };
    expect((await placed({ props: ['d3', 'ball'] })).map((i) => i.id)).toEqual(['ball']);
    expect(await placed({ props: ['d3'] })).toEqual([]);
  });

  it('a prop that only names a creature card is a plain prop: it is placed with no creature link', async () => {
    h.props = [...h.props, prop('statue', { creature: { id: 'statue', card: 'creature.json' } })];
    const items = await placed({ props: ['statue', 'ball'] });
    expect(items.map((i) => i.id)).toEqual(['fox', 'statue', 'ball']);
    expect(items.filter((i) => i.creatureUrl).map((i) => i.id)).toEqual(['fox']);
  });
});
