/** Lazy setup only. A bone-chain radius bounds the entire skinned clip and every blend, not just sampled poses. */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { poseShape } from '../poseShape.ts';
import { headingOffset } from '../tracks.ts';
import type { WalkSpec } from '../behaviour.ts';
import type { JetMotion } from './jetCarrier.ts';
import type { ManeuverClip } from '@nakama/contracts/avatar';

export interface MeasuredJet {
  motion: JetMotion;
  clip: THREE.AnimationClip;
  rootPosition: THREE.Vector3;
  rootQuaternion: THREE.Quaternion;
  parentQuaternion: THREE.Quaternion;
  pivot: THREE.Vector3;
  setupMs: number;
}
const AXIS_YAW: Record<WalkSpec['forward'], number> = { '+z': 0, '+x': Math.PI / 2, '-z': Math.PI, '-x': -Math.PI / 2 };
const SPARE = 1e-5;

/** Largest stretch of an orthogonal TRS (or a conservative Frobenius bound for shear). */
function stretch(m: THREE.Matrix4): number {
  const e = m.elements, columns = [new THREE.Vector3(e[0], e[1], e[2]), new THREE.Vector3(e[4], e[5], e[6]), new THREE.Vector3(e[8], e[9], e[10])];
  return columns.every((a, i) => columns.every((b, j) => i === j || Math.abs(a.dot(b)) < 1e-10))
    ? Math.max(...columns.map((v) => v.length())) : Math.hypot(...columns.map((v) => v.length()));
}

/** Linear translation/scale interpolation stays inside the key extrema; arbitrary rotations preserve length. */
function boneRadius(object: THREE.Object3D, root: THREE.Object3D, clips: readonly THREE.AnimationClip[], pivot: THREE.Vector3, diagnostic: (reason: string) => void): number | null {
  const limits = new Map<THREE.Object3D, { distance: number; scale: number }>();
  const maxLocal = (bone: THREE.Object3D, channel: 'position' | 'scale'): number => {
    let n = channel === 'position' ? bone.position.length() : Math.max(...bone.scale.toArray().map(Math.abs));
    for (const clip of clips) for (const track of clip.tracks) if (track.name === `${bone.name}.${channel}`) {
      if (track.getInterpolation() !== THREE.InterpolateLinear && track.getInterpolation() !== THREE.InterpolateDiscrete) return Infinity;
      for (let i = 0; i < track.values.length; i += 3) {
        const values = [track.values[i]!, track.values[i + 1]!, track.values[i + 2]!];
        n = Math.max(n, channel === 'position' ? Math.hypot(...values) : Math.max(...values.map(Math.abs)));
      }
    }
    return n;
  };
  const chain = (bone: THREE.Object3D): { distance: number; scale: number } | null => {
    const known = limits.get(bone); if (known) return known;
    const parent = bone === root ? { distance: 0, scale: 1 } : bone.parent ? chain(bone.parent) : null;
    if (!parent) return null;
    const result = { distance: parent.distance + (bone === root ? 0 : parent.scale * maxLocal(bone, 'position')), scale: parent.scale * maxLocal(bone, 'scale') };
    limits.set(bone, result); return result;
  };
  const invObject = object.matrixWorld.clone().invert();
  const rootParent = new THREE.Matrix4().multiplyMatrices(invObject, root.parent!.matrixWorld);
  const parentStretch = stretch(rootParent);
  const rootOrigin = root.getWorldPosition(new THREE.Vector3());
  let radius = 0, supported = true, vertices = 0;
  const v = new THREE.Vector3();
  object.traverse((node) => {
    const mesh = node as THREE.SkinnedMesh, pos = mesh.geometry?.getAttribute('position');
    if (!pos) return;
    if (!mesh.isSkinnedMesh || mesh.geometry.morphAttributes.position?.length) { diagnostic(`unsupported mesh ${mesh.name}`); supported = false; return; }
    const indices = mesh.geometry.getAttribute('skinIndex'), weights = mesh.geometry.getAttribute('skinWeight');
    if (!indices || !weights) { diagnostic(`missing skin weights ${mesh.name}`); supported = false; return; }
    const pre = new THREE.Matrix4().multiplyMatrices(invObject, new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse));
    // The usual glTF skin cancellation is identity. A non-identity mesh/bind frame requires another bound contract.
    if (pre.elements.some((x, i) => Math.abs(x - (i % 5 === 0 ? 1 : 0)) > 1e-5)) { diagnostic(`unsupported bind frame ${mesh.name}: ${pre.elements}`); supported = false; return; }
    const fixed = mesh.skeleton.bones.map((bone) => {
      const ancestors: THREE.Object3D[] = [];
      for (let at: THREE.Object3D | null = bone; at && at !== object; at = at.parent) ancestors.push(at);
      if (ancestors.includes(root)) return false;
      if (clips.some((clip) => clip.tracks.some((track) => ancestors.some((at) => track.name.startsWith(`${at.name}.`))))) { supported = false; diagnostic(`animated bone outside Root ${bone.name}`); }
      return true;
    });
    for (let i = 0; i < pos.count; i++) {
      let sum = 0, reach = 0;
      for (let k = 0; k < 4; k++) {
        const weight = weights.getComponent(i, k); sum += weight;
        if (weight < 0) { supported = false; return; }
        if (!weight) continue;
        const index = indices.getComponent(i, k), inverse = mesh.skeleton.boneInverses[index];
        if (!inverse) { supported = false; return; }
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.bindMatrix).applyMatrix4(inverse);
        if (fixed[index]) reach += weight * v.applyMatrix4(mesh.skeleton.bones[index]!.matrixWorld).sub(rootOrigin).length();
        else {
          const bound = chain(mesh.skeleton.bones[index]!);
          if (!bound) { supported = false; return; }
          reach += weight * parentStretch * (bound.distance + bound.scale * v.length());
        }
      }
      if (Math.abs(sum - 1) > 1e-5) { diagnostic(`nonconvex weights ${mesh.name}: ${sum}`); supported = false; return; }
      radius = Math.max(radius, reach + Math.abs(sum - 1) * rootOrigin.length());
    }
    vertices += pos.count;
  });
  return supported && vertices && Number.isFinite(radius) ? radius + pivot.length() + SPARE : null;
}

export function measureJet(source: THREE.Object3D, clips: ReadonlyMap<string, THREE.AnimationClip>, name: ManeuverClip, cruiseName: string, rootName: string, forward: WalkSpec['forward'], hoverName: string, diagnostic: (reason: string) => void = () => undefined): MeasuredJet | null {
  const begin = performance.now(), clip = clips.get(name), cruise = clips.get(cruiseName);
  const rotation = clip?.tracks.find((t) => t.name === `${rootName}.quaternion`);
  if (!clip || !cruise || !rotation || rotation.getInterpolation() !== THREE.InterpolateLinear) return null;
  const object = cloneSkinned(source); object.position.set(0, 0, 0); object.quaternion.identity(); object.scale.set(1, 1, 1);
  const root = object.getObjectByName(rootName); if (!root?.parent) return null;
  const hover = clips.get(hoverName);
  if (!hover) return null;
  for (let ancestor: THREE.Object3D | null = root.parent; ancestor && ancestor !== object; ancestor = ancestor.parent) {
    if (Math.abs(ancestor.scale.x - ancestor.scale.y) > 1e-6 || Math.abs(ancestor.scale.x - ancestor.scale.z) > 1e-6
      || [clip, cruise, hover].some((c) => c.tracks.some((t) => t.name.startsWith(`${ancestor!.name}.`)))) return null;
  }
  const mixer = new THREE.AnimationMixer(object), action = mixer.clipAction(cruise).play(); mixer.setTime(0); object.updateMatrixWorld(true);
  const rootPosition = root.position.clone(), rootQuaternion = root.quaternion.clone();
  const parentQuaternion = root.parent.getWorldQuaternion(new THREE.Quaternion());
  const rootOrigin = root.getWorldPosition(new THREE.Vector3()), center = poseShape(object).box.getCenter(new THREE.Vector3());
  const pivot = center.clone().sub(rootOrigin);
  const radius = boneRadius(object, root, [clip, cruise, hover], pivot, diagnostic);
  if (radius === null) { action.stop(); return null; }
  const basis = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), AXIS_YAW[forward]);
  const keys = Array.from(rotation.times, (time, i) => {
    const q = new THREE.Quaternion().fromArray(rotation.values, i * 4);
    q.multiply(rootQuaternion.clone().invert()).premultiply(parentQuaternion).multiply(parentQuaternion.clone().invert());
    q.premultiply(basis.clone().invert()).multiply(basis).normalize();
    return { time, rotation: q.toArray() };
  });
  const headingCenter = headingOffset(center, -AXIS_YAW[forward]);
  let rootBob = 0;
  for (const c of [cruise, hover]) for (const track of c.tracks) if (track.name === `${rootName}.position`) {
    if (track.getInterpolation() !== THREE.InterpolateLinear && track.getInterpolation() !== THREE.InterpolateDiscrete) return null;
    for (let i = 0; i < track.values.length; i += 3) rootBob = Math.max(rootBob, rootPosition.distanceTo(new THREE.Vector3().fromArray(track.values, i)));
  }
  rootBob *= stretch(root.parent.matrixWorld);
  const stripped = clip.clone(); stripped.tracks = stripped.tracks.filter((t) => t.name !== `${rootName}.position`);
  action.stop(); mixer.uncacheRoot(object);
  return {
    motion: { clip: name, duration: clip.duration, keys, body: { center: { x: headingCenter.x, y: center.y, z: headingCenter.z }, radius: radius + rootBob } },
    clip: stripped, rootPosition, rootQuaternion, parentQuaternion, pivot, setupMs: performance.now() - begin,
  };
}
