import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';

/**
 * RED today (2026-10-01): a standalone prop is framed on its REST pose, not on the pose its
 * clip actually plays, so an animated prop flies out of frame.
 *
 * Live: the D3 overlay (no humanoid, 1920×1080) cuts the dragon off at the TOP in 7/7 frames over 3 s, with
 * the lower ~54% of the frame empty. D3's `hover` lifts its Root bone from 0.270 m (rest) to 0.79–0.85 m
 * (and pitches it ~111°), while the rest-pose mesh is only 0.68 m tall. `frameStandaloneProps()` runs
 * right after `play()`, before the mixer has applied any frame, and its non-precise Box3 of a skinned
 * mesh never sees bone motion. In-page proof: fitting the union of PRECISE boxes sampled across the clip
 * frames D3 with 0 edge pixels in 7/7 frames.
 *
 * Fixture: a skinned box rig shaped like D3 (the mesh moves only through its Root bone), not D3 itself.
 */
vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() {}
  },
}));

type Internals = {
  loadProp: (item: { id: string; url: string; pos?: [number, number, number]; facing?: number; defaultClip?: string }) => Promise<void>;
  camera: THREE.PerspectiveCamera;
};
let frame: FrameRequestCallback;
let internal: Internals;

/** A 2×1×1 box skinned to one Root bone; `hover` holds Root at `lift` m above its rest height. */
function skinnedRig(lift: number) {
  const geometry = new THREE.BoxGeometry(2, 1, 1).translate(0, 0.5, 0);
  const n = geometry.attributes.position!.count;
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0), 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  const root = new THREE.Bone();
  root.name = 'Root';
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  mesh.add(root);
  mesh.bind(new THREE.Skeleton([root]));
  const scene = new THREE.Group();
  scene.add(mesh);
  const hover = new THREE.AnimationClip('hover', 1, [
    new THREE.VectorKeyframeTrack('Root.position', [0, 0.5, 1], [0, lift, 0, 0, lift + 0.1, 0, 0, lift, 0]),
  ]);
  return { scene, animations: [hover] };
}

/** Every corner of the prop's PRECISE (skinned) box, at the pose currently applied, lies inside the view. */
function cornersInView(scene: THREE.Object3D, camera: THREE.PerspectiveCamera): number {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene, true);
  let worst = 0;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const ndc = new THREE.Vector3(x, y, z).project(camera);
    worst = Math.max(worst, Math.abs(ndc.x), Math.abs(ndc.y));
  }
  return worst;
}

beforeEach(() => {
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb) => { frame = cb; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(0.25);
  const engine = renderers.keep(new AvatarRenderer({ clientWidth: 1920, clientHeight: 1080 } as HTMLCanvasElement, { framing: 'full', ambient: false }));
  internal = engine as unknown as Internals;
});
const renderers = haltedRenderers();
afterEach(() => { renderers.haltAll(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a standalone animated prop stays in frame through its whole clip (live D3, 2026-10-01)', () => {
  it('RED today: a hover that lifts the rig above its rest pose stays inside the view at every sampled time', async () => {
    const gltf = skinnedRig(1.5);
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(gltf as never);
    await internal.loadProp({ id: 'd3', url: '/d3.glb', pos: [-1.1, 0, 0.2], facing: 180, defaultClip: 'hover' });
    const worst: number[] = [];
    for (let i = 0; i < 5; i++) { frame(0); worst.push(cornersInView(gltf.scene, internal.camera)); } // 0.25 s steps over the 1 s clip
    expect(Math.max(...worst)).toBeLessThan(0.95);
  });

  it('green control: the same skinned rig with a hover that does not lift it is framed (the harness measures skinned poses)', async () => {
    const gltf = skinnedRig(0);
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(gltf as never);
    await internal.loadProp({ id: 'd3', url: '/d3.glb', pos: [-1.1, 0, 0.2], facing: 180, defaultClip: 'hover' });
    const worst: number[] = [];
    for (let i = 0; i < 5; i++) { frame(0); worst.push(cornersInView(gltf.scene, internal.camera)); }
    expect(Math.max(...worst)).toBeLessThan(0.95);
  });
});
