// A GLB reader for the manifest checks: plain Node, no install. Plain glTF 2.0 binaries as our exporter writes them
// (no Draco, no sparse accessors, no normalisation).
//   import { readGlb, accessorValues, meshPositions } from './glb.mjs'

/** Read a GLB's JSON and binary chunks. */
export function readGlb(buf) {
  if (buf.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a GLB');
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binAt = 20 + jsonLen;
  const bin = binAt + 8 <= buf.length ? buf.subarray(binAt + 8, binAt + 8 + buf.readUInt32LE(binAt)) : Buffer.alloc(0);
  return { json, bin };
}

/** An accessor's values as a flat list of plain numbers (float, uint8/16/32 components). */
export function accessorValues(json, bin, index) {
  const a = json.accessors[index];
  const v = json.bufferViews[a.bufferView];
  const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const read = { 5126: ['readFloatLE', 4], 5125: ['readUInt32LE', 4], 5123: ['readUInt16LE', 2], 5121: ['readUInt8', 1] }[a.componentType];
  const stride = v.byteStride ?? width * read[1];
  const out = [];
  for (let i = 0; i < a.count; i++) {
    const at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + i * stride;
    for (let k = 0; k < width; k++) out.push(bin[read[0]](at + k * read[1]));
  }
  return out;
}

/** A node's local matrix (column-major), from `matrix` or translation, rotation (quaternion) and scale. */
function localMatrix(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1], [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}
const multiply = (a, b) => Array.from({ length: 16 }, (_, k) => {
  const col = Math.floor(k / 4), row = k % 4;
  return a[row] * b[col * 4] + a[4 + row] * b[col * 4 + 1] + a[8 + row] * b[col * 4 + 2] + a[12 + row] * b[col * 4 + 3];
});

/** Every mesh node's vertex positions in scene space (metres, +Y up): { [nodeName]: [[x, y, z], ...] }. */
export function meshPositions(buf) {
  const { json, bin } = readGlb(buf);
  const out = {};
  const walk = (index, parent) => {
    const n = json.nodes[index], m = multiply(parent, localMatrix(n));
    if (n.mesh !== undefined) {
      const pts = (out[n.name ?? `node${index}`] ??= []);
      for (const prim of json.meshes[n.mesh].primitives) {
        const p = accessorValues(json, bin, prim.attributes.POSITION);
        for (let i = 0; i < p.length; i += 3) {
          pts.push([0, 1, 2].map((r) => m[r] * p[i] + m[4 + r] * p[i + 1] + m[8 + r] * p[i + 2] + m[12 + r]));
        }
      }
    }
    for (const c of n.children ?? []) walk(c, m);
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const root of json.scenes[json.scene ?? 0].nodes) walk(root, identity);
  return out;
}
