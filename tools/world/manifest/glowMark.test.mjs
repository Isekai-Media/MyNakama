// The glow mark's test: world.glb marks its glow faces with the _GLOW vertex attribute (1 lamp, 0.5 night), and
// scene.json's lighting.glow declares how many triangles carry each. Plain Node: node --test "tools/world/manifest/*.test.mjs".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { glowTriangles, validateGlow } from './glowMark.mjs';
import { validateManifest } from './validate.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const WORLDS = join(here, '..', '..', '..', 'library', 'worlds');

/** A minimal GLB: one mesh per entry, each { glow: [per-vertex value] | undefined, tris: [[i, j, k], ...] }. */
function glb(meshes) {
  const chunks = [], json = { asset: { version: '2.0' }, meshes: [], accessors: [], bufferViews: [], buffers: [] };
  let offset = 0;
  const view = (bytes) => {
    const pad = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes, Buffer.alloc(pad));
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
    offset += bytes.length + pad;
    return json.bufferViews.length - 1;
  };
  for (const [n, m] of meshes.entries()) {
    const count = Math.max(...m.tris.flat()) + 1;
    const pos = view(Buffer.from(new Float32Array(count * 3).buffer));
    json.accessors.push({ bufferView: pos, componentType: 5126, count, type: 'VEC3' });
    const attributes = { POSITION: json.accessors.length - 1 };
    if (m.glow) {
      json.accessors.push({ bufferView: view(Buffer.from(new Float32Array(m.glow).buffer)), componentType: 5126, count, type: 'SCALAR' });
      attributes._GLOW = json.accessors.length - 1;
    }
    json.accessors.push({ bufferView: view(Buffer.from(new Uint16Array(m.tris.flat()).buffer)), componentType: 5123, count: m.tris.length * 3, type: 'SCALAR' });
    json.meshes.push({ name: `m${n}`, primitives: [{ attributes, indices: json.accessors.length - 1 }] });
  }
  const bin = Buffer.concat(chunks);
  json.buffers.push({ byteLength: bin.length });
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.write(type, 4); return b; };
  return Buffer.concat([head, ch(js.length, 'JSON'), js, ch(bin.length, 'BIN\0'), bin]);
}

const QUAD = [[0, 1, 2], [0, 2, 3]];
const plain = { tris: QUAD };
const lamp = { glow: [1, 1, 1, 1], tris: QUAD };
const night = { glow: [0.5, 0.5, 0.5, 0.5, 0, 0, 0], tris: [...QUAD, [4, 5, 6]] };
const world = (glow) => ({ lighting: { kind: 'baked-flat', ...(glow ? { glow } : {}) } });
const says = (errors, needle) => assert.ok(errors.some((e) => e.includes(needle)), `no error mentions "${needle}": ${JSON.stringify(errors)}`);

test('triangles are counted by their mark: 1 lamp, 0.5 night, 0 or no attribute none', () => {
  assert.deepEqual(glowTriangles(glb([plain, lamp, night])), { lamp: 2, night: 2, errors: [] });
});

test('a world that declares its glow and marks exactly that is valid; a world with neither is valid', () => {
  assert.deepEqual(validateGlow(world({ lamp: 2, night: 2 }), glb([plain, lamp, night])), []);
  assert.deepEqual(validateGlow(world(), glb([plain, { glow: [0, 0, 0, 0], tris: QUAD }])), []);
});

test('red: marked triangles in a world that declares no glow fail', () => {
  says(validateGlow(world(), glb([plain, night])), 'marks 2 glow triangles but scene.json declares no lighting.glow');
});

test('red: a declared count the glb does not carry fails, both ways', () => {
  says(validateGlow(world({ lamp: 3, night: 2 }), glb([lamp, night])), 'lighting.glow.lamp declares 3, world.glb marks 2');
  says(validateGlow(world({ lamp: 2, night: 0 }), glb([lamp, night])), 'lighting.glow.night declares 0, world.glb marks 2');
});

test('red: a mark that leaks off its face (a triangle mixing values) or an unknown value fails', () => {
  says(glowTriangles(glb([{ glow: [1, 1, 0, 1], tris: QUAD }])).errors, 'mesh "m0" triangle 0 mixes glow marks');
  says(glowTriangles(glb([{ glow: [0.7, 0.7, 0.7, 0.7], tris: QUAD }])).errors, 'mesh "m0" carries an unknown glow mark 0.7');
});

test('the schema takes lighting.glow as two triangle counts and nothing else', () => {
  const m = JSON.parse(readFileSync(join(WORLDS, 'obs_stage_stone', 'scene.json'), 'utf8'));
  m.lighting.glow = { lamp: 0, night: 24 };
  assert.deepEqual(validateManifest(m).errors, []);
  m.lighting.glow = { lamp: 0, night: 24, sky: 4 };
  says(validateManifest(m).errors, 'unknown field "sky"');
  m.lighting.glow = { lamp: -1, night: 24 };
  assert.ok(validateManifest(m).errors.length > 0);
});

test('the shipped worlds: every world.glb matches its declaration, and none of the two kept worlds glows', () => {
  const glowing = [];
  for (const id of readdirSync(WORLDS).sort()) {
    const file = join(WORLDS, id, 'world.glb');
    if (!existsSync(file)) continue;
    const m = JSON.parse(readFileSync(join(WORLDS, id, 'scene.json'), 'utf8'));
    assert.deepEqual(validateGlow(m, readFileSync(file)), [], id);
    if (m.lighting?.glow) glowing.push(id);
  }
  assert.deepEqual(glowing, [], 'the OBS worlds carry no lamp or night glow');
});
