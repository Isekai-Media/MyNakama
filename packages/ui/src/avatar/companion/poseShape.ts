/**
 * The posed body's shape over its drawn vertices (skinning applied): its world box, exactly the precise
 * `Box3.setFromObject(object, true)`, and its reach, the farthest vertex from the object's own position on the ground
 * plane (the vertical axis it turns about). The box bounds a way's oriented body; the reach is the circle about the pivot
 * the same poses fit in, so a box's empty corner (a nose ahead and a wing aside at once) is never counted as body
 * (heading-aware bodies, 2026-10-28).
 *
 * Exact, and cheap where the mesh is skinned: its vertices are grouped once into small clusters (by their main bone, then
 * split along their longest side), each bounded in bind space by a sphere. A skinned vertex is a weighted mean of its
 * bones' transforms of it, so it lies within the hull of the spheres those bones carry its cluster to; a cluster whose
 * carried spheres sit inside what is already measured cannot hold an extreme and is not skinned. D3's 715 835 vertices
 * cost 0.25 s a pose read one by one.
 *
 * `sampledPoseShape` is the same measure for the many poses an actor measures at its build (the hundreds of clip frames
 * and leans behind its boxes): it skins only a SAMPLE of each cluster, the vertices extreme along SAMPLE_AXES (both ways) in
 * bind space, chosen once per model and cached with the clusters (deterministic, never a random draw), through its own
 * typed-array skinning (each bone's transform composed once a pose). A sample may fall short of the true extreme, so the
 * result is padded by SAMPLE_TOLERANCE of the posed body's diagonal on every side and on the reach: it contains the
 * precise box (proven on the real D3 for every pose the actor measures, `poseShape.test.ts`).
 */
import * as THREE from 'three';

export interface PoseShape { box: THREE.Box3; reach: number }
/** A sampled shape: padded by `tolerance` (units) past what its sample measured, so it contains the precise shape. */
interface SampledPoseShape extends PoseShape { tolerance: number }

/** Vertices per cluster at most. */
const LEAF = 512;
/** A transform's largest stretch is found by power iteration, from below: this spares the last digits. */
const STRETCH_SPARE = 1.001;
/**
 * The pad a sampled shape carries, as a fraction of the posed body's diagonal, past what its sample measured. On the
 * real D3 the sample falls short of the full-vertex shape by at most 0.032% of the diagonal over all 459 poses the actor
 * measures (2026-11-03; poseShape.test.ts pins it under a fifth of this pad): about 0.003 u on D3, past BOX_PAD's 0.01.
 */
export const SAMPLE_TOLERANCE = 0.002;
/** Vertices per sampled part of a cluster at most: each part keeps its own extremes. */
const SAMPLE_PART = 64;
/**
 * The bind-space axes each part of a cluster keeps its extreme vertices along, both ways: a cube's 3 face, 6 edge and 4
 * corner axes (its 26 directions).
 */
const SAMPLE_AXES: ReadonlyArray<readonly [number, number, number]> = (() => {
  const out: Array<[number, number, number]> = [];
  for (const x of [0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
    if (x === 0 && (y < 0 || (y === 0 && z <= 0))) continue; // one of each opposite pair
    const n = Math.hypot(x, y, z);
    out.push([x / n, y / n, z / n]);
  }
  return out;
})();

/** `s0..s1`: the cluster's sample in its tree's packed sample. */
interface Leaf { idx: Uint32Array; c: THREE.Vector3; rho: number; bones: number[]; s0: number; s1: number }
/** The sample, packed: bind-space positions (3 a point), and each point's four bones and weights. */
interface Sample { u: Float32Array; bone: Uint16Array; weight: Float32Array }
interface Tree { bind: number[]; leaves: Leaf[]; sample: Sample }

const trees = new WeakMap<THREE.BufferGeometry, Tree | null>();
const v = new THREE.Vector3(), pivot = new THREE.Vector3();
const m = new THREE.Matrix4(), m2 = new THREE.Matrix4(), pre = new THREE.Matrix4();

export function poseShape(object: THREE.Object3D): PoseShape {
  return measure(object, false);
}

let audit: ((object: THREE.Object3D, sampled: SampledPoseShape) => void) | null = null;
/** Test-only: each sampled shape is shown to `listener` as it is measured (the pose still applied), or none. */
export function auditSampledShapes(listener: typeof audit): void { audit = listener; }

/** The pose's shape from each cluster's sample, padded to contain the precise shape (see the header). */
export function sampledPoseShape(object: THREE.Object3D): SampledPoseShape {
  const { box, reach } = measure(object, true);
  const tolerance = box.isEmpty() ? 0 : SAMPLE_TOLERANCE * box.min.distanceTo(box.max);
  const out: SampledPoseShape = { box: box.expandByScalar(tolerance), reach: reach + tolerance, tolerance };
  audit?.(object, out);
  return out;
}

/** What a measure has found so far: its box's corners and its reach (all +-Infinity and 0 while empty). */
interface Found { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; reach: number }

function measure(object: THREE.Object3D, sampled: boolean): PoseShape {
  object.updateMatrixWorld(true);
  object.getWorldPosition(pivot);
  const f: Found = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity, reach: 0 };
  const take = (x: THREE.Vector3) => found(f, x.x, x.y, x.z);
  object.traverse((o) => {
    const mesh = o as THREE.Mesh, geometry = mesh.geometry as THREE.BufferGeometry | undefined, pos = geometry?.getAttribute('position');
    if (!geometry || !pos) return;
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
      const inst = mesh as THREE.InstancedMesh;
      inst.computeBoundingBox();
      const b = inst.boundingBox!.clone().applyMatrix4(inst.matrixWorld);
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) take(v.set(x, y, z));
      return;
    }
    const tree = (mesh as THREE.SkinnedMesh).isSkinnedMesh && !mesh.morphTargetInfluences?.some((w) => w !== 0) ? treeFor(mesh as THREE.SkinnedMesh) : null;
    if (!tree) {
      for (let i = 0; i < pos.count; i++) take((mesh.isMesh ? mesh.getVertexPosition(i, v) : v.fromBufferAttribute(pos, i)).applyMatrix4(mesh.matrixWorld));
      return;
    }
    skinnedShape(mesh as THREE.SkinnedMesh, tree, f, take, sampled);
  });
  return { box: new THREE.Box3(new THREE.Vector3(f.x0, f.y0, f.z0), new THREE.Vector3(f.x1, f.y1, f.z1)), reach: f.reach };
}

function found(f: Found, x: number, y: number, z: number): void {
  if (x < f.x0) f.x0 = x; if (x > f.x1) f.x1 = x;
  if (y < f.y0) f.y0 = y; if (y > f.y1) f.y1 = y;
  if (z < f.z0) f.z0 = z; if (z > f.z1) f.z1 = z;
  const dx = x - pivot.x, dz = z - pivot.z, r = Math.sqrt(dx * dx + dz * dz);
  if (r > f.reach) f.reach = r;
}

/** Leaves at most, for the far-first order's packed keys (the index in the low bits). */
const ORDER_BITS = 2 ** 21;

/**
 * A skinned mesh in its current pose, by cluster: each cluster's bound (its sphere carried by each of its bones, at
 * `B[l * 7]`: lo xyz, hi xyz, then its farthest from the pivot on the ground plane), and its sample skinned on demand.
 */
interface PosedClusters { B: Float64Array; farthest: number; sample: (leaf: Leaf, f: Found) => void }

function posedClusters(mesh: THREE.SkinnedMesh, tree: Tree): PosedClusters {
  const sk = mesh.skeleton, nb = sk.bones.length;
  pre.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
  // Each bone's composed transform (world from bind space) and its largest stretch, made once a pose when first asked;
  // slot `nb` is the mesh's own, for an index with no bone.
  const T = new Float64Array((nb + 1) * 16), S = new Float64Array(nb + 1), made = new Uint8Array(nb + 1);
  const carry = (j: number): number => {
    const slot = j < nb && sk.bones[j] ? j : nb;
    if (!made[slot]) {
      const bone = sk.bones[slot];
      const t = bone ? m.multiplyMatrices(pre, m2.multiplyMatrices(bone.matrixWorld, sk.boneInverses[slot]!)) : m.copy(pre);
      T.set(t.elements, slot * 16);
      S[slot] = stretch(t) * STRETCH_SPARE;
      made[slot] = 1;
    }
    return slot;
  };
  const L = tree.leaves.length, B = new Float64Array(L * 7);
  let farthest = 0;
  for (let l = 0; l < L; l++) {
    const leaf = tree.leaves[l]!, b = l * 7, cx = leaf.c.x, cy = leaf.c.y, cz = leaf.c.z;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, far = 0;
    for (const j of leaf.bones) {
      const slot = carry(j), o = slot * 16, r = leaf.rho * S[slot]!;
      const px = T[o]! * cx + T[o + 4]! * cy + T[o + 8]! * cz + T[o + 12]!;
      const py = T[o + 1]! * cx + T[o + 5]! * cy + T[o + 9]! * cz + T[o + 13]!;
      const pz = T[o + 2]! * cx + T[o + 6]! * cy + T[o + 10]! * cz + T[o + 14]!;
      if (px - r < x0) x0 = px - r; if (py - r < y0) y0 = py - r; if (pz - r < z0) z0 = pz - r;
      if (px + r > x1) x1 = px + r; if (py + r > y1) y1 = py + r; if (pz + r > z1) z1 = pz + r;
      const dx = px - pivot.x, dz = pz - pivot.z, d = Math.sqrt(dx * dx + dz * dz) + r;
      if (d > far) far = d;
    }
    B[b] = x0; B[b + 1] = y0; B[b + 2] = z0; B[b + 3] = x1; B[b + 4] = y1; B[b + 5] = z1; B[b + 6] = far;
    if (far > farthest) farthest = far;
  }
  // The sample's skinning: each point the weighted mean of its bones' composed transforms of it (world space).
  const { u, bone, weight } = tree.sample;
  const sample = (leaf: Leaf, f: Found) => {
    for (let q = leaf.s0; q < leaf.s1; q++) {
      const ux = u[q * 3]!, uy = u[q * 3 + 1]!, uz = u[q * 3 + 2]!;
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 4; k++) {
        const wk = weight[q * 4 + k]!;
        if (wk === 0) continue;
        const o = carry(bone[q * 4 + k]!) * 16;
        x += wk * (T[o]! * ux + T[o + 4]! * uy + T[o + 8]! * uz + T[o + 12]!);
        y += wk * (T[o + 1]! * ux + T[o + 5]! * uy + T[o + 9]! * uz + T[o + 13]!);
        z += wk * (T[o + 2]! * ux + T[o + 6]! * uy + T[o + 10]! * uz + T[o + 14]!);
      }
      found(f, x, y, z);
    }
  };
  return { B, farthest, sample };
}

function skinnedShape(mesh: THREE.SkinnedMesh, tree: Tree, f: Found, take: (x: THREE.Vector3) => void, sampled: boolean): void {
  const { B, farthest, sample } = posedClusters(mesh, tree), L = tree.leaves.length;
  // The clusters most likely to hold an extreme first: a numeric sort of packed keys (farthest first, then the index).
  const keys = new Float64Array(L), packed = L < ORDER_BITS && farthest > 0;
  for (let l = 0; l < L; l++) keys[l] = packed ? Math.floor((1 - B[l * 7 + 6]! / farthest) * 2 ** 31) * ORDER_BITS + l : l;
  keys.sort();
  const w = mesh.matrixWorld;
  for (let k = 0; k < L; k++) {
    const l = packed ? keys[k]! % ORDER_BITS : k, b = l * 7;
    // A cluster whose bound sits inside what is already found cannot hold an extreme.
    if (B[b + 6]! <= f.reach && B[b]! >= f.x0 && B[b + 1]! >= f.y0 && B[b + 2]! >= f.z0 && B[b + 3]! <= f.x1 && B[b + 4]! <= f.y1 && B[b + 5]! <= f.z1) continue;
    const leaf = tree.leaves[l]!;
    if (sampled) { sample(leaf, f); continue; }
    for (const i of leaf.idx) take(mesh.getVertexPosition(i, v).applyMatrix4(w));
  }
}

/**
 * The drawn vertices at or below world height `y` in the current pose (skinning applied), exactly: mesh by mesh in the
 * scene's order, each mesh's in vertex order. A skinned mesh skins only the clusters whose bound reaches that low.
 */
export function verticesBelow(object: THREE.Object3D, y: number): THREE.Vector3[] {
  object.updateMatrixWorld(true);
  object.getWorldPosition(pivot);
  const out: THREE.Vector3[] = [];
  object.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh | THREE.Mesh, pos = (mesh as THREE.Mesh).geometry?.getAttribute?.('position');
    if (!(mesh as THREE.Mesh).isMesh || !pos) return;
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh;
    const tree = skinned && !mesh.morphTargetInfluences?.some((w) => w !== 0) ? treeFor(mesh as THREE.SkinnedMesh) : null;
    let idx: Iterable<number>;
    if (tree) {
      const { B } = posedClusters(mesh as THREE.SkinnedMesh, tree), near: number[] = [];
      tree.leaves.forEach((leaf, l) => { if (B[l * 7 + 1]! <= y) for (const i of leaf.idx) near.push(i); });
      idx = near.sort((a, b) => a - b);
    } else idx = { [Symbol.iterator]: function* () { for (let i = 0; i < pos.count; i++) yield i; } };
    for (const i of idx) {
      if (skinned) (mesh as THREE.SkinnedMesh).getVertexPosition(i, v); else v.fromBufferAttribute(pos, i);
      v.applyMatrix4(mesh.matrixWorld);
      if (v.y <= y) out.push(v.clone());
    }
  });
  return out;
}

/** The largest factor the transform's linear part stretches a length by (its top singular value). */
function stretch(t: THREE.Matrix4): number {
  const e = t.elements;
  // AᵀA for the 3×3 part (column-major: column i is e[4i..4i+2]), then power iteration.
  const d = (i: number, j: number) => e[i * 4]! * e[j * 4]! + e[i * 4 + 1]! * e[j * 4 + 1]! + e[i * 4 + 2]! * e[j * 4 + 2]!;
  const m00 = d(0, 0), m01 = d(0, 1), m02 = d(0, 2), m11 = d(1, 1), m12 = d(1, 2), m22 = d(2, 2);
  let x0 = 1, x1 = 0.7, x2 = 0.3, lambda = 0;
  for (let k = 0; k < 32; k++) {
    const y0 = m00 * x0 + m01 * x1 + m02 * x2, y1 = m01 * x0 + m11 * x1 + m12 * x2, y2 = m02 * x0 + m12 * x1 + m22 * x2;
    const n = Math.sqrt(y0 * y0 + y1 * y1 + y2 * y2);
    if (n === 0) return 0;
    lambda = n / Math.sqrt(x0 * x0 + x1 * x1 + x2 * x2);
    x0 = y0 / n; x1 = y1 / n; x2 = y2 / n;
  }
  return Math.sqrt(lambda);
}

function treeFor(mesh: THREE.SkinnedMesh): Tree | null {
  const g = mesh.geometry, bind = mesh.bindMatrix.elements.slice();
  const known = trees.get(g);
  if (known !== undefined && (known === null || known.bind.every((x, i) => x === bind[i]))) return known;
  const tree = buildTree(mesh, bind);
  trees.set(g, tree);
  return tree;
}

/** The clusters, or null when the skin is not a weighted mean (weights negative or not summing to one). */
function buildTree(mesh: THREE.SkinnedMesh, bind: number[]): Tree | null {
  const g = mesh.geometry, pos = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  if (!pos || !si || !sw) return null;
  const n = pos.count, u = new Float32Array(n * 3), groups = new Map<number, number[]>();
  // Each vertex's four bones and weights, read once (the accessors denormalize).
  const J = new Uint16Array(n * 4), W = new Float32Array(n * 4), be = mesh.bindMatrix.elements;
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i); // the bind matrix is affine: no perspective divide
    u[i * 3] = be[0]! * v.x + be[4]! * v.y + be[8]! * v.z + be[12]!;
    u[i * 3 + 1] = be[1]! * v.x + be[5]! * v.y + be[9]! * v.z + be[13]!;
    u[i * 3 + 2] = be[2]! * v.x + be[6]! * v.y + be[10]! * v.z + be[14]!;
    let sum = 0, best = -1, main = 0;
    for (let k = 0; k < 4; k++) {
      const wk = sw.getComponent(i, k), jk = si.getComponent(i, k);
      if (wk < 0) return null;
      J[i * 4 + k] = jk; W[i * 4 + k] = wk;
      sum += wk;
      if (wk > best) { best = wk; main = jk; }
    }
    if (Math.abs(sum - 1) > 1e-4) return null;
    let list = groups.get(main);
    if (!list) groups.set(main, (list = []));
    list.push(i);
  }
  // Every vertex's index, each main bone's together, then halved in place (no copies): along the longest side of a
  // range's bind-space box, at its middle, until each part holds at most `max` vertices.
  const order = new Uint32Array(n), groupRanges: Array<[number, number]> = [];
  let filled = 0;
  for (const list of groups.values()) { const from = filled; for (const i of list) order[filled++] = i; groupRanges.push([from, filled]); }
  const bb = new Float64Array(6);
  const bound = (a: number, b: number) => {
    bb[0] = bb[1] = bb[2] = Infinity; bb[3] = bb[4] = bb[5] = -Infinity;
    for (let q = a; q < b; q++) for (let k = 0, i = order[q]! * 3; k < 3; k++) { const x = u[i + k]!; if (x < bb[k]!) bb[k] = x; if (x > bb[k + 3]!) bb[k + 3] = x; }
  };
  const parts = (a: number, b: number, max: number, emit: (a: number, b: number) => void): void => {
    bound(a, b);
    const ex = bb[3]! - bb[0]!, ey = bb[4]! - bb[1]!, ez = bb[5]! - bb[2]!;
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
    if (b - a > max && bb[axis + 3]! > bb[axis]!) {
      const mid = (bb[axis]! + bb[axis + 3]!) / 2;
      let i = a, j = b - 1;
      while (i <= j) {
        if (u[order[i]! * 3 + axis]! <= mid) i++;
        else { const t = order[i]!; order[i] = order[j]!; order[j] = t; j--; }
      }
      if (i > a && i < b) { parts(a, i, max, emit); parts(i, b, max, emit); return; }
    }
    emit(a, b);
  };
  const leaves: Leaf[] = [], picked: number[] = [];
  for (const [from, to] of groupRanges) parts(from, to, LEAF, (a, b) => {
    bound(a, b);
    const c = new THREE.Vector3((bb[0]! + bb[3]!) / 2, (bb[1]! + bb[4]!) / 2, (bb[2]! + bb[5]!) / 2);
    let rho = 0;
    const bones = new Set<number>();
    for (let q = a; q < b; q++) {
      const i = order[q]!;
      rho = Math.max(rho, Math.hypot(u[i * 3]! - c.x, u[i * 3 + 1]! - c.y, u[i * 3 + 2]! - c.z));
      for (let k = 0; k < 4; k++) if (W[i * 4 + k] !== 0) bones.add(J[i * 4 + k]!);
    }
    const idx = order.slice(a, b);
    // The sample: in each part of the cluster, the extreme vertex along each axis both ways (the first found on a tie).
    const s0 = picked.length, picks = new Set<number>();
    parts(a, b, SAMPLE_PART, (p, r) => {
      for (const [dx, dy, dz] of SAMPLE_AXES) {
        let top = -Infinity, bottom = Infinity, hiAt = order[p]!, loAt = hiAt;
        for (let q = p; q < r; q++) {
          const i = order[q]!, d = u[i * 3]! * dx + u[i * 3 + 1]! * dy + u[i * 3 + 2]! * dz;
          if (d > top) { top = d; hiAt = i; }
          if (d < bottom) { bottom = d; loAt = i; }
        }
        picks.add(hiAt); picks.add(loAt);
      }
    });
    for (const i of [...picks].sort((x, y) => x - y)) picked.push(i);
    leaves.push({ idx, c, rho, bones: [...bones], s0, s1: picked.length });
  });
  const sample: Sample = { u: new Float32Array(picked.length * 3), bone: new Uint16Array(picked.length * 4), weight: new Float32Array(picked.length * 4) };
  picked.forEach((i, q) => {
    for (let k = 0; k < 3; k++) sample.u[q * 3 + k] = u[i * 3 + k]!;
    for (let k = 0; k < 4; k++) { sample.bone[q * 4 + k] = J[i * 4 + k]!; sample.weight[q * 4 + k] = W[i * 4 + k]!; }
  });
  return { bind, leaves, sample };
}
