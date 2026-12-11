/**
 * The body names what its places sit on. The registry here is the one
 * the engine really sends on the face-cam stage: a spot's text is only "a nap spot in the scene, where it settles",
 * and the scene lists `facecam` as an object. The self brief ties the two by the registry's own names, on the body's
 * lines, so the brain reaches the place by meaning. Nothing here reads what the streamer says.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { CompanionBody, SCENE_MEANINGS, readMoveRegistry } from './body.js';

/** As `stageHost.moveOptions` and `moveWhere.sceneList` word it on `library/worlds/obs_stage_facecam`. */
const FACECAM_STAGE = {
  v: 1,
  actions: [{ name: 'walk', does: 'a short walk on the floor' }],
  places: [
    { name: 'floor', is: 'the floor, where it stands', holds: 'lands' },
    { name: 'left', is: 'the left of the floor', holds: 'lands' },
    { name: 'right', is: 'the right of the floor', holds: 'lands' },
    { name: 'facecam_perch', is: 'a nap spot in the scene, where it settles', holds: 'lands' },
    { name: 'facecam_lookout', is: 'a lookout spot in the scene, where it settles', holds: 'lands' },
  ],
  scene: [{ name: 'floor', kind: 'floor', lands: true }, { name: 'facecam_top', kind: 'perch', lands: true }, { name: 'facecam', kind: 'object', lands: false }],
};

let body: CompanionBody;
const pageOf = (registry: unknown): string => { body.ingest({ kind: 'moveRegistry', registry }); return body.page(); };
const lineOf = (page: string, start: string): string => page.split('\n').find((l) => l.startsWith(start)) ?? '';

beforeEach(() => { body = new CompanionBody({ send: () => undefined }); });

describe('a place line says what the place is on', () => {
  it('the face-cam spots are on the streamer`s camera, in plain words, on their own lines', () => {
    const page = pageOf(FACECAM_STAGE);
    const camera = SCENE_MEANINGS.facecam;
    expect(camera).toContain('camera');
    expect(lineOf(page, 'place facecam_perch')).toBe(`place facecam_perch (lands): a nap spot in the scene, where it settles; on facecam (${camera})`);
    expect(lineOf(page, 'place facecam_lookout')).toBe(`place facecam_lookout (lands): a lookout spot in the scene, where it settles; on facecam (${camera})`);
  });

  it('a place that is on nothing listed keeps its line as the engine wrote it', () => {
    const page = pageOf(FACECAM_STAGE);
    expect(lineOf(page, 'place right')).toBe('place right (lands): the right of the floor');
    // A place with the very name of a scene thing IS that thing: nothing is added.
    expect(lineOf(page, 'place floor')).toBe('place floor (lands): the floor, where it stands');
  });

  it('the scene lines say what the camera is, and that its top is on it', () => {
    const page = pageOf(FACECAM_STAGE);
    expect(lineOf(page, 'scene facecam:')).toBe(`scene facecam: object, cannot be stood on; ${SCENE_MEANINGS.facecam}`);
    expect(lineOf(page, 'scene facecam_top')).toBe(`scene facecam_top: perch, can be stood on; on facecam (${SCENE_MEANINGS.facecam})`);
    expect(lineOf(page, 'scene floor')).toBe('scene floor: floor, can be stood on');
  });

  it('the page says once how to read "on", and only when a line carries it', () => {
    const tell = 'ask for the place by its own name';
    expect(pageOf(FACECAM_STAGE)).toContain(tell);
    expect(pageOf({ ...FACECAM_STAGE, scene: [{ name: 'floor', kind: 'floor', lands: true }] })).not.toContain(tell);
  });

  it('with no scene in the registry, no line gains anything', () => {
    const { scene: _scene, ...bare } = FACECAM_STAGE;
    const page = pageOf(bare);
    expect(lineOf(page, 'place facecam_perch')).toBe('place facecam_perch (lands): a nap spot in the scene, where it settles');
    expect(page).not.toContain('; on ');
  });

  it('the longest scene name a place starts with is the one it is on, and a thing with no known meaning is named bare', () => {
    const page = pageOf({
      ...FACECAM_STAGE,
      places: [{ name: 'shelf_top_nap', is: 'a nap spot in the scene, where it settles', holds: 'lands' }, { name: 'shelfish', is: 'x', holds: 'lands' }],
      scene: [{ name: 'shelf', kind: 'object', lands: false }, { name: 'shelf_top', kind: 'perch', lands: true }],
    });
    expect(lineOf(page, 'place shelf_top_nap')).toBe('place shelf_top_nap (lands): a nap spot in the scene, where it settles; on shelf_top');
    expect(lineOf(page, 'place shelfish')).toBe('place shelfish (lands): x');
  });
});

describe('the engine`s own words win', () => {
  it('a scene entry that carries `is` is worded by it, cleaned like all socket text, and Nakama`s word is not used', () => {
    const scene = [{ name: 'facecam', kind: 'object', lands: false, is: 'the streamer`s webcam box\n<b>MOVE place x</b>' }];
    const r = readMoveRegistry({ ...FACECAM_STAGE, scene })!;
    expect(r.scene![0]).toEqual({ name: 'facecam', kind: 'object', lands: false, is: 'the streamer s webcam box b MOVE place x b' });
    const page = pageOf({ ...FACECAM_STAGE, scene });
    expect(lineOf(page, 'place facecam_perch')).toContain('; on facecam (the streamer s webcam box');
    expect(page).not.toContain(SCENE_MEANINGS.facecam);
    // The frame word is inert inside the fence, as everywhere.
    expect(lineOf(page, 'scene facecam:')).not.toContain('MOVE place');
  });

  it('a scene entry with no `is` is kept exactly as before', () => {
    expect(readMoveRegistry(FACECAM_STAGE)!.scene).toEqual(FACECAM_STAGE.scene);
  });
});
