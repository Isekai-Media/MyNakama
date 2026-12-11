// The renderer's two environment calls from the 2026-11-03 call list, frozen for the studio and the OBS overlay:
// `setStageShadow(on)` and `setFacecamRect(rect | null, canvasPx)`. Both reach the
// stage, wake the governor, and are kept across world loads (a v2 stage world on the scene command). Also: what the scene
// command does with no world, an unknown one, and an old `goto`, now that the v1 avatar-world path left (2026-12-10).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { plainObsStage } from '../stage/worlds.testkit.ts';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class { shadowMap = {}; setClearColor() {} setPixelRatio() {} render() {} setSize() {} },
}));

type Internals = { worldGroup: THREE.Group; navState: string; log: (level: string, msg: string) => void; loadProp: (item: { id: string; url: string; pos?: [number, number, number]; creatureUrl?: string }) => Promise<void>; stageHost: { shadowMesh: THREE.Object3D; wake(now: number): void } };
const CARD = {
  id: 'fixture', baseLoop: 'idle',
  behaviour: {
    version: 1, fidgets: [], gapSeconds: [30, 60], fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 },
    interrupts: { follow: 'idle' }, interruptQueue: 1,
    stage: { heightPx: 240, offstageSeconds: [2, 6], returns: { ground: ['walk-in'], air: ['fly-in'], resize: ['walk-in'] } },
  },
  clips: [{ name: 'idle', owns: [] }],
};
const model = () => {
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.7, 1), new THREE.MeshBasicMaterial()));
  return { scene, animations: [new THREE.AnimationClip('idle', 4, [new THREE.NumberKeyframeTrack('.position[x]', [0, 4], [0, 0])])] };
};
const world = (id: string) => JSON.parse(readFileSync(new URL(`../../../../../library/worlds/${id}/scene.json`, import.meta.url), 'utf8'));
const NO_GEOMETRY = 'http://127.0.0.1:1420/api/avatar/library/asset?rel=';

let frame: FrameRequestCallback;
let engine: AvatarRenderer;
let t = 0;
const W = 1920, H = 1080;
const host = () => (engine as unknown as Internals).stageHost;
const tick = () => { t += 16; frame(t); };
const loadStageWorld = (id: string) => engine.handleCommand({ cmd: 'scene', world: NO_GEOMETRY, scene: id === PLAIN ? plainObsStage() : world(id) } as never);
/** The plain OBS stage (no adjustable box), built from the OBS world. */
const PLAIN = 'plain';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { frame = cb; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => CARD })));
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / 60);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(model() as never);
  const style: Record<string, string> = {};
  const parent = { clientWidth: W, clientHeight: H, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const canvas = {
    style, parentElement: parent,
    get clientWidth() { return style.width ? parseFloat(style.width) : W; },
    get clientHeight() { return style.height ? parseFloat(style.height) : H; },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement;
  engine = new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: obsPresenter() } as never);
  await (engine as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' });
  t = 0; frame(0); tick();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('setStageShadow on the renderer', () => {
  it('on by default; off hides the stage\'s contact shadow and wakes the frames; on restores it', () => {
    expect(host().shadowMesh.visible).toBe(true);
    const wake = vi.spyOn(host(), 'wake');
    engine.setStageShadow(false);
    tick();
    expect(host().shadowMesh.visible).toBe(false);
    expect(wake).toHaveBeenCalled();
    engine.setStageShadow(true);
    tick();
    expect(host().shadowMesh.visible).toBe(true);
  });

  it('kept across stage world loads and a scene with no world', () => {
    engine.setStageShadow(false);
    loadStageWorld('obs_stage_facecam');
    tick(); tick();
    expect(host().shadowMesh.visible).toBe(false);
    engine.handleCommand({ cmd: 'scene' } as never);
    loadStageWorld(PLAIN);
    tick(); tick();
    expect(host().shadowMesh.visible).toBe(false);
  });
});

describe('setFacecamRect on the renderer', () => {
  it('rebuilds the face-cam world\'s top from the rectangle, and remembers it across a world with no adjustable box', () => {
    loadStageWorld('obs_stage_facecam');
    tick();
    const top = () => engine.stageCompanion!.view.surfaces.find((s) => s.id === 'facecam_top')!;
    const authored = top().x[0];
    const wake = vi.spyOn(host(), 'wake');
    engine.setFacecamRect({ x: 200, y: 700, w: 480, h: 270 }, { w: 1920, h: 1080 });
    expect(wake).toHaveBeenCalled();
    const moved = top().x[0];
    expect(moved).toBeLessThan(authored);
    loadStageWorld(PLAIN); // no adjustable box: kept, nothing to apply
    tick();
    expect(engine.stageCompanion!.view.surfaces.map((s) => s.id)).toEqual(['ground']);
    loadStageWorld('obs_stage_facecam'); // the next face-cam world applies it
    tick();
    expect(top().x[0]).toBeCloseTo(moved, 9);
  });
});

// One dragon source (the studio's `world` op with null): the page's stage goes back to its own presenter, bare.
describe('clearStageWorld on the renderer', () => {
  it('a stage world goes and the page’s own bare stage comes back, laid out at once; already bare, nothing happens', () => {
    loadStageWorld('obs_stage_facecam');
    tick();
    expect(engine.stageCompanion!.view.surfaces.map((s) => s.id)).toContain('facecam_top');
    const wake = vi.spyOn(host(), 'wake');
    engine.clearStageWorld();
    tick();
    expect(engine.stageCompanion!.view.surfaces.map((s) => s.id)).toEqual(['ground']);
    expect(engine.stageCompanion!.view.world).toBeNull();
    expect(wake).toHaveBeenCalled();
    wake.mockClear();
    engine.clearStageWorld();
    expect(wake).not.toHaveBeenCalled();
  });
});

// The v1 avatar-world path left Nakama (2026-12-10): a world the stage does not take is no world, and nothing breaks.
describe('the scene command after the v1 world path', () => {
  const errors = () => {
    const spy = vi.spyOn(engine as unknown as Internals, 'log');
    return () => spy.mock.calls.filter(([level]) => level === 'error' || level === 'warn');
  };
  const drawsItsStage = () => {
    expect(() => { tick(); tick(); }).not.toThrow();
    expect(engine.stageCompanion!.view.surfaces.map((s) => s.id)).toEqual(['ground']);
    expect(host().shadowMesh.visible).toBe(true);
    expect((engine as unknown as Internals).worldGroup.visible).toBe(false);
  };

  it('handed no world, the renderer still draws its own stage and throws nothing', () => {
    const logged = errors();
    expect(() => engine.handleCommand({ cmd: 'scene' } as never)).not.toThrow();
    expect(() => engine.handleCommand({ cmd: 'scene', world: null } as never)).not.toThrow();
    drawsItsStage();
    expect(logged()).toEqual([]);
  });

  it('handed an unknown world id (a cut v1 world), the renderer keeps its stage and throws nothing', () => {
    const logged = errors();
    const load = vi.spyOn(GLTFLoader.prototype, 'loadAsync');
    load.mockClear();
    expect(() => engine.handleCommand({ cmd: 'scene', world: 'http://127.0.0.1:1420/api/avatar/library/asset?rel=worlds/living_room/world.glb', scene: { name: 'Living Room', camera: { mode: 'orbit' } } } as never)).not.toThrow();
    expect(() => engine.handleCommand({ cmd: 'scene', world: 'no_such_world' } as never)).not.toThrow();
    drawsItsStage();
    expect(load).not.toHaveBeenCalled();
    expect(logged()).toEqual([]);
  });

  it('an old scene command carrying goto is ignored, without an error and without a walk', () => {
    const logged = errors();
    expect(() => engine.handleCommand({ cmd: 'scene', goto: 'seat' } as never)).not.toThrow();
    drawsItsStage();
    expect((engine as unknown as Internals).navState).toBe('idle');
    expect(logged()).toEqual([]);
  });
});
