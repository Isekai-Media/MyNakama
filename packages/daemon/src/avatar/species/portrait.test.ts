/**
 * The body's portrait (the self brief's `look:` line and what the companion is): worded from the manifest of the
 * companion in use, which is resolved as the species list's route resolves it. Since port S10, Part A, no prop folder
 * is read for it: the old package's `portrait.txt` and `creature.kind` are out of the brief.
 */
import { describe, expect, it, vi } from 'vitest';
import { companionLook, type InstalledCompanion } from './companions.js';
import { BodyPortrait, type BodyPortraitDeps } from './portrait.js';

const fox: InstalledCompanion = {
  info: { id: 'fox', propId: '', name: 'Fox', family: 'ground-quadruped', kind: 'fox', birth: null, thumbRel: null, description: null, manifest: 2, manifestRel: 'companions/ground-quadruped/fox/companion.json' },
  dir: 'companions/ground-quadruped/fox',
  modelRel: 'companions/ground-quadruped/fox/model/fox.glb',
  modelBytes: 9,
  manifest: { manifest: 2, id: 'fox', name: 'Fox', kind: 'fox', scale: { unit: 'metre', height: 0.5, length: 0.54 }, clips: [{ name: 'stand', kind: 'posture', loop: true }, { name: 'jump', kind: 'move', loop: false }] },
};
const upgraded: InstalledCompanion = {
  info: { ...fox.info, id: 'dragon', name: 'Dragon', family: 'winged-quadruped', kind: 'dragon', manifestRel: 'companions/winged-quadruped/dragon/companion.json' },
  dir: 'companions/winged-quadruped/dragon',
  modelRel: 'companions/winged-quadruped/dragon/model/dragon.glb',
  modelBytes: 9,
  manifest: { manifest: 2, id: 'dragon', name: 'Dragon', kind: 'dragon', scale: { unit: 'metre', height: 0.68, length: 1 }, clips: [{ name: 'hover', kind: 'gait', loop: true }] },
};
/** A companion whose manifest names no kind. */
const plain: InstalledCompanion = {
  ...fox,
  info: { id: 'otter', propId: '', name: 'Otter', family: null, birth: null, thumbRel: null, description: null, manifest: 2, manifestRel: 'companions/ground-quadruped/otter/companion.json' },
  manifest: { manifest: 2, id: 'otter', name: 'Otter' },
};
const FOX_LOOK = 'Body: Fox, a fox. Size: 0.5 m tall, 0.54 m long. Stays in: stand. Moves (1): jump.';
const DRAGON_LOOK = 'Body: Dragon, a dragon. Size: 0.68 m tall, 1 m long. Stays in: hover.';

let chosen: string | null = null;
const portrait = (companions: BodyPortraitDeps['companions'] = async () => [fox, upgraded]): BodyPortrait => {
  chosen = null;
  return new BodyPortrait({ chosen: () => chosen, companions });
};
const read = async (p: BodyPortrait, id: string | null): Promise<[string, string]> => {
  chosen = id;
  await p.refresh();
  return [p.kind(), p.get()];
};

describe('the body`s portrait', () => {
  it('is worded from the manifest of the companion in use, and follows a switch', async () => {
    const p = portrait();
    expect([p.kind(), p.get()]).toEqual(['', '']);
    expect(await read(p, 'fox')).toEqual(['fox', FOX_LOOK]);
    expect(p.get()).toBe(companionLook(fox));
    expect(await read(p, 'dragon')).toEqual(['dragon', DRAGON_LOOK]);
  });

  it('nothing chosen is the list`s own default: the fox, a dragon installed or not (swap part 1)', async () => {
    expect(await read(portrait(), null)).toEqual(['fox', FOX_LOOK]);
    expect(await read(portrait(async () => [fox]), null)).toEqual(['fox', FOX_LOOK]);
  });

  it('a saved `d3` (the old package) describes the default, and nothing of the old package is read', async () => {
    // What `index.ts` handed over before port S10: the prop list and the package's files. Neither is asked for now.
    const listProps = vi.fn(async () => [{ id: 'd3', name: 'd3', rel: 'props/d3/prop.glb', anchors: [], meta: { category: 'companion', creature: { id: 'd3', kind: 'wyrm' } } }]);
    const text = vi.fn(async () => 'A dark-purple dragon, from the old portrait.txt.');
    chosen = 'd3';
    const p = new BodyPortrait({ chosen: () => chosen, companions: async () => [fox, upgraded], listProps, files: { text } } as BodyPortraitDeps);
    await p.refresh();
    expect([p.kind(), p.get()]).toEqual(['fox', FOX_LOOK]);
    expect(listProps).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
    expect(await read(portrait(async () => [fox]), 'd3')).toEqual(['fox', FOX_LOOK]);
  });

  it('a companion whose manifest names no kind has none, and the old word does not outlive the switch', async () => {
    const p = portrait(async () => [fox, plain]);
    expect(await read(p, 'fox')).toEqual(['fox', FOX_LOOK]);
    expect(await read(p, 'otter')).toEqual(['', 'Body: Otter.']);
  });

  it('two reads that finish out of order: only the latest call writes', async () => {
    // The first call's read is held open; the second, for the companion chosen after it, finishes first.
    let release!: () => void;
    const held = new Promise<void>((done) => { release = done; });
    let calls = 0;
    const p = portrait(async () => { if (++calls === 1) await held; return [fox, upgraded]; });
    chosen = 'fox';
    const first = p.refresh();
    expect(await read(p, 'dragon')).toEqual(['dragon', DRAGON_LOOK]);
    release();
    await first;
    expect([p.kind(), p.get()]).toEqual(['dragon', DRAGON_LOOK]);
  });

  it('holds nothing when no companion is installed or the companions folder cannot be read, and never throws', async () => {
    expect(await read(portrait(async () => []), null)).toEqual(['', '']);
    expect(await read(portrait(async () => []), 'd3')).toEqual(['', '']);
    const broken = portrait(async () => { throw new Error('no companions folder'); });
    await expect(broken.refresh()).resolves.toBeUndefined();
    expect([broken.kind(), broken.get()]).toEqual(['', '']);
  });

  it('a companion that went away does not leave its description behind', async () => {
    let installed: InstalledCompanion[] = [fox];
    const p = portrait(async () => installed);
    expect(await read(p, 'fox')).toEqual(['fox', FOX_LOOK]);
    installed = [];
    expect(await read(p, 'fox')).toEqual(['', '']);
  });
});
