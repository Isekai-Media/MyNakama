/**
 * Test-only (swap part 1, Addendum 2): one small animated GLB written by hand, so a 30 fps bake and a 60 fps bake of
 * the SAME motion can go through the importer and the player. A two-joint skeleton (Root → Tail1); Tail1 sways about
 * its z axis, `swayAngle(t)` radians, keyed every 1/fps s with LINEAR samplers, as the authoring pipeline's bakes are.
 */

/** The motion: one full sway in SWAY_SECONDS, SWAY_AMPLITUDE radians each way. */
export const SWAY_SECONDS = 2;
export const SWAY_AMPLITUDE = 0.8;
export const swayAngle = (t: number): number => SWAY_AMPLITUDE * Math.sin((2 * Math.PI * t) / SWAY_SECONDS);
export const SWAY_JOINT = 'Tail1';

const pad4 = (n: number): number => (4 - (n % 4)) % 4;

/** A GLB holding the skeleton and one clip, `name`, baked at `fps` (frames + 1 keys, the last on SWAY_SECONDS). */
export function swayGlb(name: string, fps: number): Uint8Array {
  const n = Math.round(SWAY_SECONDS * fps) + 1;
  const times = new Float32Array(n), quats = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = i / fps, a = swayAngle(t);
    times[i] = t;
    quats.set([0, 0, Math.sin(a / 2), Math.cos(a / 2)], i * 4);
  }
  const bin = new Uint8Array(times.byteLength + quats.byteLength);
  bin.set(new Uint8Array(times.buffer), 0);
  bin.set(new Uint8Array(quats.buffer), times.byteLength);
  const json = {
    asset: { version: '2.0', generator: 'nakama mixedFps.testkit' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Root', children: [1] }, { name: SWAY_JOINT, translation: [0, 0, -0.1] }],
    animations: [{ name, samplers: [{ input: 0, output: 1, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }] }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: times.byteLength }, { buffer: 0, byteOffset: times.byteLength, byteLength: quats.byteLength }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: n, type: 'SCALAR', min: [0], max: [times[n - 1]] },
      { bufferView: 1, componentType: 5126, count: n, type: 'VEC4' },
    ],
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = text.byteLength + pad4(text.byteLength), binLen = bin.byteLength + pad4(bin.byteLength);
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(total), view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true); // JSON
  out.set(text, 20);
  out.fill(0x20, 20 + text.byteLength, 20 + jsonLen);
  view.setUint32(20 + jsonLen, binLen, true);
  view.setUint32(24 + jsonLen, 0x004e4942, true); // BIN
  out.set(bin, 28 + jsonLen);
  return out;
}
