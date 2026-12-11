// The sampled pose shape: the actor's many build-time poses are measured from each
// cluster's sample, padded by SAMPLE_TOLERANCE of the body's diagonal, and every one contains the precise shape.
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { auditSampledShapes, poseShape, sampledPoseShape, SAMPLE_TOLERANCE, verticesBelow, type PoseShape } from './poseShape.ts';

afterEach(() => auditSampledShapes(null));

/** How far `inner` reaches past `outer` (units, the worst face, or the reach): 0 when it is contained. */
function overshoot(inner: PoseShape, outer: PoseShape): number {
  const a = inner.box, b = outer.box;
  return Math.max(0, a.max.x - b.max.x, a.max.y - b.max.y, a.max.z - b.max.z, b.min.x - a.min.x, b.min.y - a.min.y, b.min.z - a.min.z, inner.reach - outer.reach);
}

/** A bent arm: a dense cylinder skinned to two bones, the upper half weighted across both. */
function arm(): { object: THREE.Group; elbow: THREE.Bone } {
  const geometry = new THREE.CylinderGeometry(0.1, 0.1, 2, 48, 400);
  geometry.translate(0, 1, 0);
  const pos = geometry.getAttribute('position'), n = pos.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { const t = THREE.MathUtils.clamp(pos.getY(i) - 0.5, 0, 1); si[i * 4] = 0; si[i * 4 + 1] = 1; sw[i * 4] = 1 - t; sw[i * 4 + 1] = t; }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  const root = new THREE.Bone(), elbow = new THREE.Bone();
  elbow.position.y = 1; root.add(elbow);
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  mesh.add(root); mesh.bind(new THREE.Skeleton([root, elbow]));
  const object = new THREE.Group(); object.add(mesh); object.position.set(0.3, 0, -0.2);
  return { object, elbow };
}

/** Every drawn vertex at or below y, one by one (skinning applied): what verticesBelow must equal. */
function bruteBelow(object: THREE.Object3D, y: number): THREE.Vector3[] {
  object.updateMatrixWorld(true);
  const out: THREE.Vector3[] = [], v = new THREE.Vector3();
  object.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh, pos = mesh.isMesh ? mesh.geometry.getAttribute('position') : undefined;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) { (mesh.isSkinnedMesh ? mesh.getVertexPosition(i, v) : v.fromBufferAttribute(pos, i)).applyMatrix4(mesh.matrixWorld); if (v.y <= y) out.push(v.clone()); }
  });
  return out;
}

describe('verticesBelow (pure)', () => {
  it('is exactly the vertices at or below the height, in order, however the arm bends', () => {
    const { object, elbow } = arm();
    for (const deg of [0, 70, 150]) {
      elbow.rotation.set(0, 0, (deg * Math.PI) / 180);
      for (const y of [0.05, 0.8, 1.6]) expect(verticesBelow(object, y), `${deg}° at ${y}`).toEqual(bruteBelow(object, y));
    }
  });
});

describe('sampledPoseShape (pure)', () => {
  it('contains the precise shape in every bend, padded by its stated tolerance, and samples the same vertices each time', () => {
    const { object, elbow } = arm();
    for (const deg of [0, 25, 60, 90, 135, -80]) {
      elbow.rotation.set(0, 0, (deg * Math.PI) / 180); elbow.rotation.x = deg / 200;
      const exact = poseShape(object), s = sampledPoseShape(object);
      expect(overshoot(exact, s), `${deg}°`).toBe(0);
      expect(s.tolerance).toBeCloseTo(SAMPLE_TOLERANCE * s.box.clone().expandByScalar(-s.tolerance).min.distanceTo(s.box.clone().expandByScalar(-s.tolerance).max), 9);
      // No wider than the pad past the precise box (the sample's points are the body's own).
      expect(overshoot(s, exact)).toBeLessThanOrEqual(s.tolerance + 1e-9);
      const again = sampledPoseShape(object);
      expect(again.box.equals(s.box) && again.reach === s.reach).toBe(true);
    }
  });

  it('a shape with nothing to skin is the precise one, unpadded', () => {
    const object = new THREE.Group();
    object.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), new THREE.MeshBasicMaterial()));
    const s = sampledPoseShape(object), exact = poseShape(object);
    expect(overshoot(exact, s)).toBe(0);
    expect(s.box.getSize(new THREE.Vector3()).x).toBeGreaterThanOrEqual(1);
  });
});
