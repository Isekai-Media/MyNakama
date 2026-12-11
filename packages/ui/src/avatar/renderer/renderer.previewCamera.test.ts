// The studio camera on the renderer (the engine's contract items 5-7): the preview's camera moves
// only the DRAWN view. The companion's stage (its screen box, its bounds, the hit test) stays on the layout camera; a
// reset gives back the layout's own camera exactly; nothing is fired or saved (no onCameraChange, no fetch); each move
// wakes the governor; the region canvas stands down while the view is moved (its window is the layout view's).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { DOLLY_MAX } from '../preview/previewCamera.ts';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class { shadowMap = {}; setClearColor() {} setPixelRatio() {} render() {} setSize() {} },
}));

type Internals = { loadProp: (item: { id: string; url: string; pos?: [number, number, number]; creatureUrl?: string }) => Promise<void>; camera: THREE.PerspectiveCamera; regionOn: boolean; explicitCamera: boolean };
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
let onCameraChange: ReturnType<typeof vi.fn>;
let fetchMock: ReturnType<typeof vi.fn>;
const W = 1920, H = 1080;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { frame = cb; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => CARD }));
  vi.stubGlobal('fetch', fetchMock);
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
  onCameraChange = vi.fn();
  engine = new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: obsPresenter(), callbacks: { onCameraChange } } as never);
  await (engine as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' });
  frame(0); frame(16);
  fetchMock.mockClear();
  onCameraChange.mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const cam = () => (engine as unknown as Internals).camera;
const snap = () => ({ pos: cam().position.clone(), quat: cam().quaternion.clone(), fov: cam().fov });
const stage = () => {
  const v = engine.stageCompanion!.view;
  // The stage's own frame (the layout camera, the bounds), its surfaces and the offstage tracker's state.
  expect(v.frame).not.toBeNull();
  return { rect: v.screenRect(), bounds: JSON.stringify({ frame: v.frame, surfaces: v.surfaces, state: v.state }) };
};

describe('the studio camera moves only the drawn view', () => {
  it('an orbit, a pan and a dolly move the drawn camera; the companion\'s screen box, stage and hit test are unchanged', () => {
    const before = stage(), cam0 = snap();
    const r = before.rect!, cx = (r.minX + r.maxX) / 2, cy = (r.minY + r.maxY) / 2;
    engine.cameraMove({ orbit: [0.8, -0.3] });
    engine.cameraMove({ pan: [120, -40] });
    engine.cameraMove({ dolly: 0.8 });
    frame(32); frame(48);
    expect(cam().position.distanceTo(cam0.pos)).toBeGreaterThan(0.1);
    const after = stage();
    expect(after.rect).toEqual(before.rect);
    expect(after.bounds).toBe(before.bounds);
    expect(engine.hitTest(cx, cy)).toBe(true); // still answered on the layout camera
  });

  it('cameraReset gives back the stage layout\'s own camera exactly', () => {
    const layout = snap();
    engine.cameraMove({ orbit: [1.2, 0.4], pan: [300, 200], dolly: 2 });
    engine.cameraReset();
    const back = snap();
    expect(back.fov).toBe(layout.fov);
    expect(back.pos.distanceTo(layout.pos)).toBeLessThan(1e-9);
    expect(back.quat.angleTo(layout.quat)).toBeLessThan(1e-9);
  });

  it('session only: nothing fired or saved (no onCameraChange, no fetch), never the explicit camera path', () => {
    engine.cameraMove({ orbit: [0.5, 0.2] });
    engine.cameraMove({ dolly: 3 });
    engine.cameraReset();
    expect(onCameraChange).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((engine as unknown as Internals).explicitCamera).toBe(false);
  });

  it('every move wakes the governor so a governed stage draws it at once', () => {
    const host = (engine as unknown as { stageHost: { wake(now: number): void } }).stageHost;
    const wake = vi.spyOn(host, 'wake');
    engine.cameraMove({ orbit: [0.1, 0] });
    engine.cameraReset();
    expect(wake).toHaveBeenCalledTimes(2);
  });

  it('the dolly is clamped relative to the layout distance', () => {
    const layout = snap(), target = (engine as unknown as { camTarget: THREE.Vector3 }).camTarget.clone();
    const d0 = layout.pos.distanceTo(target);
    engine.cameraMove({ dolly: 1000 });
    expect(cam().position.distanceTo(target)).toBeLessThanOrEqual(DOLLY_MAX * d0 + 1e-6);
  });

  it('the region canvas stands down while the view is moved, and comes back after a reset', () => {
    const internals = engine as unknown as Internals;
    expect(internals.regionOn).toBe(true); // the bare OBS stage regions
    engine.cameraMove({ orbit: [0.6, 0] });
    frame(64);
    expect(internals.regionOn).toBe(false);
    expect(cam().view?.enabled ?? false).toBe(false);
    engine.cameraReset();
    frame(80);
    expect(internals.regionOn).toBe(true);
  });
});
