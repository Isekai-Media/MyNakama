import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';

vi.mock('three', async original => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() {}
  },
}));

// Real scene, mixer and camera; only the GPU and animation scheduler are replaced.
type Internals = {
  loadProp: (item: { id: string; url: string; pos?: [number, number, number]; defaultClip?: string }) => Promise<void>;
  camera: THREE.PerspectiveCamera;
};
let frame: FrameRequestCallback;
let engine: AvatarRenderer;
let internal: Internals;
const model = () => {
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1), new THREE.MeshBasicMaterial()));
  return { scene, animations: [
    new THREE.AnimationClip('idle', 1, [new THREE.NumberKeyframeTrack('.rotation[y]', [0, 1], [0, 1])]),
    new THREE.AnimationClip('hover', 1, [new THREE.NumberKeyframeTrack('.position[y]', [0, 1], [0, 1])]),
  ] };
};

beforeEach(() => {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn(cb => { frame = cb; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(0.25);
  engine = renderers.keep(new AvatarRenderer({ clientWidth: 1920, clientHeight: 1080 } as HTMLCanvasElement, { framing: 'full', ambient: false }));
  internal = engine as unknown as Internals;
});
const renderers = haltedRenderers();
afterEach(() => { renderers.haltAll(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('standalone animated props', () => {
  it('advances a real prop mixer with no humanoid model', async () => {
    const gltf = model();
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(gltf as never);
    await internal.loadProp({ id: 'pet', url: '/pet.glb' });
    frame(0);
    expect(gltf.scene.rotation.y).toBeCloseTo(0.25);
  });
  it.each([['hover', 0.25, 0], ['missing', 0, 0.25], [undefined, 0, 0.25]])(
    'prefers declared clip %s and retains the fallback', async (defaultClip, y, rotation) => {
      const gltf = model();
      vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(gltf as never);
      await internal.loadProp({ id: 'pet', url: '/pet.glb', defaultClip });
      frame(0);
      expect(gltf.scene.position.y).toBeCloseTo(y);
      expect(gltf.scene.rotation.y).toBeCloseTo(rotation);
    },
  );
  it.each([16 / 9, 9 / 16])('fits every prop corner with a margin at aspect %s', async aspect => {
    internal.camera.aspect = aspect;
    internal.camera.updateProjectionMatrix();
    const gltf = model();
    gltf.animations = [];
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(gltf as never);
    await internal.loadProp({ id: 'pet', url: '/pet.glb', pos: [-1.1, 0, 0.2] });
    internal.camera.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const ndc = new THREE.Vector3(x, y, z).project(internal.camera);
      expect(Math.abs(ndc.x)).toBeLessThan(0.95);
      expect(Math.abs(ndc.y)).toBeLessThan(0.95);
      expect(Math.abs(ndc.z)).toBeLessThan(1);
    }
  });
  it('preserves an explicit camera while an asynchronous prop loads', async () => {
    const gltf = model();
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(gltf as never);
    const pending = internal.loadProp({ id: 'pet', url: '/pet.glb' });
    engine.setCameraState({ targetX: 4, targetY: 3, radius: 8 });
    const saved = engine.getCameraState();
    await pending;
    expect(engine.getCameraState()).toEqual(saved);
  });
});
