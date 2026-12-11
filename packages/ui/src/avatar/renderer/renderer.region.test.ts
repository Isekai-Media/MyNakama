// The renderer's region canvas: on a governed stage with nothing but the companion (here the
// bare OBS stage at 4K), the canvas is sized to the region around it and moved under it, and the camera renders that
// window of the full view; the stage's size is the container's, and the hit test still answers in page pixels.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';

const sizes: Array<[number, number]> = [];
vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} render() {}
    setSize(w: number, h: number) { sizes.push([w, h]); }
  },
}));

type Internals = { loadProp: (item: { id: string; url: string; pos?: [number, number, number]; creatureUrl?: string }) => Promise<void>; camera: THREE.PerspectiveCamera };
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

let frame: FrameRequestCallback;
let engine: AvatarRenderer;
const style: Record<string, string> = {};
const W = 3840, H = 2160;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { frame = cb; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => CARD })));
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / 60);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(model() as never);
  sizes.length = 0;
  for (const k of Object.keys(style)) delete style[k];
  const parent = { clientWidth: W, clientHeight: H, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  // The canvas fills its container until the region sizes it (its client size follows the style then).
  const canvas = {
    style, parentElement: parent,
    get clientWidth() { return style.width ? parseFloat(style.width) : W; },
    get clientHeight() { return style.height ? parseFloat(style.height) : H; },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement;
  engine = new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: obsPresenter() });
  await (engine as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the region canvas', () => {
  it('sizes the canvas to a region around the companion, moves it there, and the camera renders that window', () => {
    frame(0); frame(16);
    const [w, h] = sizes.at(-1)!;
    expect(w).toBeLessThan(W / 4);
    expect(h).toBeLessThan(H / 2);
    expect(style.width).toBe(`${w}px`);
    expect(style.height).toBe(`${h}px`);
    expect(style.transform).toMatch(/^translate\(\d+px, \d+px\)$/);
    const cam = (engine as unknown as Internals).camera;
    expect(cam.view?.enabled).toBe(true);
    expect(cam.view?.fullWidth).toBe(W);
    expect(cam.view?.fullHeight).toBe(H);
    expect(cam.view?.width).toBe(w);
  });
  it('the hit test still answers in page pixels (the container’s, not the moved canvas’s)', () => {
    frame(0); frame(16);
    const r = engine.stageCompanion!.view.screenRect()!;
    expect(engine.hitTest((r.minX + r.maxX) / 2, (r.minY + r.maxY) / 2)).toBe(true);
    expect(engine.hitTest(5, 5)).toBe(false);
  });
});
