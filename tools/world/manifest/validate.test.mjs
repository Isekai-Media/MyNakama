// The scene manifest's validator test. Plain Node, no install: `node --test "tools/world/manifest/*.test.mjs"`.
// Pins three things together: the schema (scene.schema.json), the shipped worlds (library/worlds/*/scene.json) and the
// doc's examples (docs/world/SCENE_MANIFEST.md). Red cases first: each law has a manifest that breaks it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest, libraryProps } from './validate.mjs';
import { compileSchema } from './jsonSchemaLite.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const libraryRoot = join(here, '..', '..', '..', 'library');
const clone = (o) => structuredClone(o);

/** A minimal valid OBS stage (the stage that carries perches, props and air objects) every red case breaks in exactly one place. */
const BASE = Object.freeze({
  manifestVersion: 2,
  name: 'Fixture Meadow',
  stage: 'obs',
  extent: { x: [-2, 2], yMax: 2.2 },
  ground: { style: 'grass', screenFraction: 0.1 },
  depthBand: { near: 0.4, far: -0.6, lanes: { front: 0.25, back: -0.4 } },
  spawn: { pos: [0, 0, 0], facing: 0 },
  perches: [
    { id: 'rock', kind: 'perch', y: 0.3, x: [1.1, 1.45], z: [-0.2, 0.1],
      edges: { xMin: 'drop', xMax: 'drop', zNear: 'drop', zFar: 'drop' }, allows: ['stand', 'sit', 'perch', 'edge-sit', 'takeoff', 'land'] },
  ],
  props: [
    { id: 'ball', ref: 'ball', pos: [0.6, 0.12, 0.1], facing: 0,
      affordances: [{ kind: 'carry', contact: [0, 0, 0] }, { kind: 'push', contact: [0, 0, 0.12] }],
      physics: { massKg: 0.1, radiusM: 0.12, bounce: 0.6, friction: 0.4 } },
  ],
  airObjects: [{ id: 'cloud', center: [-0.8, 1.7, -0.4], radiusM: 0.25 }],
  camera: { fovDeg: 28, pitchDeg: 0, parallax: { maxOffsetM: 0.05, follows: 'mouse' } },
  lighting: { kind: 'baked-flat', tintKeys: [{ hour: 6, color: '#ffd9b0' }, { hour: 12, color: '#ffffff' }, { hour: 20, color: '#9fb0ff' }] },
  contactShadow: { opacity: 0.35, softness: 0.5 },
  sky: 'transparent',
});

/** Assert the manifest fails and one error mentions `needle`. */
function rejects(doc, needle, options) {
  const r = validateManifest(doc, options);
  assert.equal(r.ok, false, `expected a rejection mentioning "${needle}", got ok`);
  assert.ok(r.errors.some((e) => e.includes(needle)), `no error mentions "${needle}": ${JSON.stringify(r.errors)}`);
}
const accepts = (doc, options) => assert.deepEqual(validateManifest(doc, options).errors, []);

test('the base fixture is valid (so every red case below fails for its own reason)', () => {
  accepts(clone(BASE), { knownProps: new Set(['ball']) });
  assert.equal(validateManifest(clone(BASE)).version, 2);
});

// --- the three red cases ---
test('red: a manifest missing its ground line fails', () => {
  const d = clone(BASE); delete d.ground; rejects(d, '$: missing required "ground"');
  const e = clone(BASE); delete e.ground.screenFraction; rejects(e, '$.ground: missing required "screenFraction"');
});

test('red: a prop with an unknown affordance fails', () => {
  const d = clone(BASE); d.props[0].affordances[0].kind = 'juggle';
  rejects(d, '$.props[0].affordances[0].kind');
});

test('red: a perch outside the stage fails', () => {
  const d = clone(BASE); d.perches[0].x = [2.5, 2.8]; rejects(d, 'perch "rock" (x [2.5, 2.8], y 0.3, z [-0.2, 0.1]) is outside the authored frame');
  const e = clone(BASE); e.perches[0].y = 3; rejects(e, 'perch "rock"');
  const f = clone(BASE); f.perches[0].z = [0.2, 0.6]; rejects(f, 'perch "rock"');
});

// --- perches are SURFACE.md surfaces ---
test('red: a perch sits above the ground line and never takes the ground\'s exit edge', () => {
  const d = clone(BASE); d.perches[0].y = 0; rejects(d, '$.perches[0].y');
  const e = clone(BASE); e.perches[0].edges.xMin = 'exit'; rejects(e, '$.perches[0].edges.xMin');
  const f = clone(BASE); f.perches[0].kind = 'ground'; rejects(f, '$.perches[0].kind');
});

test('red: a perch is never walked, and edge-sit needs a drop edge', () => {
  const d = clone(BASE); d.perches[0].allows.push('walk'); rejects(d, 'a perch is never walked');
  const ok = clone(BASE); ok.perches[0].kind = 'ledge'; ok.perches[0].allows.push('walk'); accepts(ok);
  const e = clone(BASE); e.perches[0].edges = { xMin: 'wall', xMax: 'wall', zNear: 'wall', zFar: 'wall' };
  rejects(e, 'edge-sit needs at least one drop edge');
  const f = clone(BASE); f.perches[0].allows = ['fly']; rejects(f, '$.perches[0].allows[0]');
});

// --- the rest of the laws ---
test('red: an unknown ground style or stage fails', () => {
  const d = clone(BASE); d.ground.style = 'lava'; rejects(d, '$.ground.style');
  const e = clone(BASE); e.stage = 'arena'; rejects(e, '$.stage');
  const f = clone(BASE); f.stage = 'test-world'; rejects(f, '$.stage');   // the engine has no test-world stage (2026-12-10)
});

test('red: the depth band runs near (+Z, toward the camera) to far, within ±2 m', () => {
  const d = clone(BASE); d.depthBand = { near: -0.6, far: 0.4 }; rejects(d, 'near must be greater than far');
  const e = clone(BASE); e.depthBand.far = -3.5; rejects(e, '$.depthBand.far');
  const f = clone(BASE); f.depthBand.lanes.front = 0.9; rejects(f, 'lane "front"');
});

test('red: spawn stands on the ground or on a perch top, inside the frame', () => {
  const d = clone(BASE); d.spawn.pos = [0, 1, 0]; rejects(d, 'stands on neither');
  const e = clone(BASE); e.spawn.pos = [3, 0, 0]; rejects(e, 'spawn at [3, 0, 0] is outside');
  const ok = clone(BASE); ok.spawn.pos = [1.3, 0.3, 0]; accepts(ok);
});

test('red: ids are unique across perches, props and airObjects', () => {
  const d = clone(BASE); d.airObjects[0].id = 'rock'; rejects(d, 'duplicate id "rock"');
});

test('red: carry and push need physics; a prop and an air object sit inside the frame', () => {
  const d = clone(BASE); delete d.props[0].physics; rejects(d, 'carry and push need physics');
  const e = clone(BASE); e.props[0].pos = [0.6, 0.12, 1]; rejects(e, 'prop "ball" at [0.6, 0.12, 1] is outside');
  const f = clone(BASE); f.airObjects[0].center = [-0.8, 2.5, -0.4]; rejects(f, 'airObject "cloud"');
  const g = clone(BASE); g.props[0].physics.bounce = 1.5; rejects(g, '$.props[0].physics.bounce');
});

test('physics.rollingResistance is optional, a 0..1 coefficient (approved additive field, 2026-10-16)', () => {
  const ok = clone(BASE); ok.props[0].physics.rollingResistance = 0.05; accepts(ok);
  accepts(clone(BASE));                                                   // still optional
  const d = clone(BASE); d.props[0].physics.rollingResistance = -0.1; rejects(d, '$.props[0].physics.rollingResistance');
  const e = clone(BASE); e.props[0].physics.rollingResistance = 1.5; rejects(e, '$.props[0].physics.rollingResistance');
  const f = clone(BASE); f.props[0].physics.rollingResistance = 'low'; rejects(f, '$.props[0].physics.rollingResistance');
  const g = clone(BASE); g.props[0].physics.spin = 1; rejects(g, 'unknown field "spin"');   // physics stays closed otherwise
});

test('spots: named places (peek, lookout, nap, play) are optional data (approved additive field, 2026-10-16)', () => {
  const ok = clone(BASE);
  ok.spots = [{ id: 'nap_rock', kind: 'nap', pos: [1.25, 0.3, -0.05], facing: 30 }, { id: 'peek_left', kind: 'peek', pos: [-1.9, 0, -0.3] }];
  accepts(ok);
  accepts(clone(BASE));                                                   // still optional
});

test('red: a spot with an unknown kind, outside the extent, or a duplicate id fails', () => {
  const d = clone(BASE); d.spots = [{ id: 'x', kind: 'dance', pos: [0, 0, 0] }]; rejects(d, '$.spots[0].kind');
  const e = clone(BASE); e.spots = [{ id: 'far', kind: 'peek', pos: [3.5, 0, 0] }]; rejects(e, 'spot "far" at [3.5, 0, 0] is outside the authored frame');
  const f = clone(BASE); f.spots = [{ id: 'rock', kind: 'lookout', pos: [1.25, 0.3, -0.05] }]; rejects(f, 'duplicate id "rock"');
  const g = clone(BASE); g.spots = [{ id: 'a', kind: 'play', pos: [0, 0, 0] }, { id: 'a', kind: 'nap', pos: [0.2, 0, 0] }]; rejects(g, 'duplicate id "a"');
});

test('red: a spot stands on the ground or on a perch top, like the spawn', () => {
  const d = clone(BASE); d.spots = [{ id: 'hover', kind: 'lookout', pos: [0, 1.2, 0] }];
  rejects(d, 'spot "hover" at [0, 1.2, 0] stands on neither');
});

test('every world.glb spot_<kind> marker matches a data spot of that kind (1 cm), and every data spot has its marker', () => {
  const root = join(libraryRoot, 'worlds');
  for (const d of readdirSync(root, { withFileTypes: true }).filter((x) => x.isDirectory())) {
    const scene = JSON.parse(readFileSync(join(root, d.name, 'scene.json'), 'utf8'));
    const glb = join(root, d.name, 'world.glb');
    if (!scene.spots || !existsSync(glb)) continue;
    const b = readFileSync(glb);
    const gl = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'));
    const markers = gl.nodes.filter((n) => n.name?.startsWith('spot_') && n.mesh === undefined);
    for (const m of markers) {
      const kind = m.name.slice(5);
      const t = m.translation ?? [0, 0, 0];
      assert.ok(scene.spots.some((sp) => sp.kind === kind && sp.pos.every((v, i) => Math.abs(v - t[i]) <= 0.01)),
        `${d.name}: marker ${m.name} at [${t.map((v) => v.toFixed(3))}] matches no ${kind} spot`);
    }
    for (const sp of scene.spots.filter((x) => !ridesFollowingTop(scene, x))) {
      assert.ok(markers.some((m) => m.name === 'spot_' + sp.kind), `${d.name}: spot "${sp.id}" (${sp.kind}) has no spot_${sp.kind} marker in world.glb`);
    }
  }
});

// A spot on a following perch (the face-cam top, SCENE_MANIFEST.md § The adjustable face-cam) rides the streamer's
// rectangle, so no fixed marker in world.glb can mark it: it is exempt, and only it (C, 2026-11-30, obs_stage_stone).
function ridesFollowingTop(scene, sp) {
  return (scene.perches ?? []).some((p) => p.follows && Math.abs(sp.pos[1] - p.y) <= 1e-6
    && sp.pos[0] >= p.x[0] && sp.pos[0] <= p.x[1] && sp.pos[2] >= p.z[0] && sp.pos[2] <= p.z[1]);
}

test('red: only a spot on a following top is exempt from the world.glb marker', () => {
  const scene = JSON.parse(readFileSync(join(libraryRoot, 'worlds', 'obs_stage_stone', 'scene.json'), 'utf8'));
  assert.deepEqual(scene.spots.filter((x) => ridesFollowingTop(scene, x)).map((x) => x.id), ['facecam_perch', 'facecam_lookout']);
  const still = clone(scene); delete still.perches[0].follows;
  assert.equal(still.spots.some((x) => ridesFollowingTop(still, x)), false, 'a top that stays put keeps its markers');
  assert.equal(ridesFollowingTop(scene, { id: 'g', kind: 'nap', pos: [1.413, 0, 0] }), false, 'a ground spot below the top is not exempt');
});

test('camera.parallax.maxAngleDeg is optional, 0..5 degrees (approved additive field, 2026-10-16)', () => {
  const ok = clone(BASE); ok.camera.parallax.maxAngleDeg = 1.9; accepts(ok);
  accepts(clone(BASE));                                                   // still optional; maxOffsetM stays required
  const d = clone(BASE); d.camera.parallax.maxAngleDeg = -1; rejects(d, '$.camera.parallax.maxAngleDeg');
  const e = clone(BASE); e.camera.parallax.maxAngleDeg = 12; rejects(e, '$.camera.parallax.maxAngleDeg');
  const f = clone(BASE); f.camera.parallax.maxAngleDeg = 'two'; rejects(f, '$.camera.parallax.maxAngleDeg');
  const g = clone(BASE); delete g.camera.parallax.maxOffsetM; g.camera.parallax.maxAngleDeg = 2; rejects(g, 'missing required "maxOffsetM"');
});

test('ground.style autumn is a ground style (approved additive value, 2026-10-16); an unknown season is not', () => {
  const ok = clone(BASE); ok.ground.style = 'autumn'; accepts(ok);
  const d = clone(BASE); d.ground.style = 'winter'; rejects(d, '$.ground.style');
});

test('red: a prop ref names a folder in the library (a temp library holding the one prop folder "ball")', () => {
  const lib = mkdtempSync(join(tmpdir(), 'nakama-props-'));
  try {
    mkdirSync(join(lib, 'props', 'ball'), { recursive: true });
    writeFileSync(join(lib, 'props', 'ball', 'prop.json'), '{}');
    mkdirSync(join(lib, 'props', 'no_json'));                          // a folder with no prop.json is not a prop
    assert.deepEqual([...libraryProps(lib)], ['ball']);
    const d = clone(BASE); d.props[0].ref = 'unicorn';
    rejects(d, 'ref "unicorn" names no prop folder', { knownProps: libraryProps(lib) });
    accepts(clone(BASE), { knownProps: libraryProps(lib) });
  } finally { rmSync(lib, { recursive: true, force: true }); }
});

test('a library with no props/ folder has no props: the list is empty, never a throw (Nakama ships none, 2026-12-09)', () => {
  const lib = mkdtempSync(join(tmpdir(), 'nakama-noprops-'));
  try {
    assert.equal(libraryProps(lib).size, 0);
    rejects(clone(BASE), 'ref "ball" names no prop folder', { knownProps: libraryProps(lib) });
  } finally { rmSync(lib, { recursive: true, force: true }); }
  assert.equal(existsSync(join(libraryRoot, 'props')), false, 'the shipped library carries no props/ folder');
  assert.equal(libraryProps(libraryRoot).size, 0);
});

test('red: the desktop stage has no props, perches or air objects, and no ground style', () => {
  const d = clone(BASE); d.stage = 'desktop'; d.ground = { style: 'none', screenFraction: 0 };
  rejects(d, 'desktop stage: props');
  rejects(d, 'desktop stage: perches');
  rejects(d, 'desktop stage: airObjects');
  const e = clone(d); delete e.props; delete e.perches; delete e.airObjects; accepts(e);
  e.ground.style = 'grass'; rejects(e, 'desktop stage: ground.style');
});

test('red: no stage carries a backdrop (it left with the test world, 2026-12-10), and the sky is transparent', () => {
  for (const stage of ['obs', 'desktop']) {
    const d = clone(BASE); d.stage = stage; d.backdrop = { image: 'plate.png', origin: 'generated' };
    rejects(d, '$: unknown field "backdrop"');
  }
  const f = clone(BASE); f.sky = 'color'; rejects(f, '$.sky');
});

test('red: the camera rig never fixes a distance, and its angles stay in range', () => {
  const d = clone(BASE); d.camera.radius = 29; rejects(d, '$.camera: unknown field "radius"');
  const e = clone(BASE); e.camera.fovDeg = 120; rejects(e, '$.camera.fovDeg');
  const f = clone(BASE); f.camera.parallax.maxOffsetM = 2; rejects(f, '$.camera.parallax.maxOffsetM');
});

test('red: tint keys are #rrggbb at rising hours; baked-flat is the only light', () => {
  const d = clone(BASE); d.lighting.tintKeys[2].hour = 5; rejects(d, 'hours must rise');
  const e = clone(BASE); e.lighting.tintKeys[0].color = 'orange'; rejects(e, '$.lighting.tintKeys[0].color');
  const f = clone(BASE); f.lighting.kind = 'realtime'; rejects(f, '$.lighting.kind');
});

test('red: an unknown manifest version and an unknown v2 field both fail', () => {
  const d = clone(BASE); d.manifestVersion = 3; rejects(d, '$.manifestVersion');
  const e = clone(BASE); e.navBounds = { min: [-1, -1], max: [1, 1] }; rejects(e, 'unknown field "navBounds"');
});

// --- version 1: the avatar worlds ---
test('a scene.json without manifestVersion is version 1 (an avatar world) and validates leniently', () => {
  const legacy = {
    name: 'Old Room', sky: 'transparent', spawn: { pos: [0, 0, 0], facing: 0 },
    camera: { mode: 'full', radius: 29, target: [0, 1, 0] },
    navBounds: { min: [-12.6, -3.5], max: [12.6, 0.3] }, wallsStyle: 'disabled-stub',
  };
  const r = validateManifest(legacy);
  assert.deepEqual(r.errors, []);
  assert.equal(r.version, 1);
  rejects({ ...legacy, navBounds: { min: [0, 0] } }, '$.navBounds: missing required "max"');
  rejects({ ...legacy, sky: 'hdri' }, '$.sky');
});

// --- the shipped worlds and the doc ---
test('every shipped world validates: the two OBS worlds, both version 2 companion stages', () => {
  const root = join(libraryRoot, 'worlds');
  const knownProps = libraryProps(libraryRoot);
  const versions = {};
  for (const d of readdirSync(root, { withFileTypes: true }).filter((x) => x.isDirectory())) {
    const file = join(root, d.name, 'scene.json');
    assert.ok(existsSync(file), `${d.name}: scene.json missing`);
    const r = validateManifest(JSON.parse(readFileSync(file, 'utf8')), { knownProps });
    assert.deepEqual(r.errors, [], `${d.name}: ${r.errors.join('; ')}`);
    versions[d.name] = r.version;
  }
  assert.deepEqual(versions, { obs_stage_facecam: 2, obs_stage_stone: 2 });
});

test('the doc: one valid example per stage, and every refused example fails (SCENE_MANIFEST.md)', () => {
  const md = readFileSync(join(here, '..', '..', '..', 'docs', 'world', 'SCENE_MANIFEST.md'), 'utf8');
  const blocks = (tag) => [...md.matchAll(new RegExp('```json ' + tag + '\\r?\\n([\\s\\S]*?)```', 'g'))].map((m) => JSON.parse(m[1]));
  const knownProps = new Set(['ball']);                              // the doc's examples name the fixture ball, as BASE does
  const stages = blocks('example').map((b) => {
    assert.deepEqual(validateManifest(b, { knownProps }).errors, [], `doc example "${b.name}"`);
    return b.stage;
  });
  assert.deepEqual(stages.sort(), ['desktop', 'obs']);
  const refused = blocks('invalid');
  assert.ok(refused.length >= 3, 'the doc shows the three refusals');
  for (const b of refused) assert.equal(validateManifest(b, { knownProps }).ok, false, `doc invalid example "${b.name}" passed`);
});

// --- the interpreter refuses what it does not understand ---
test('the schema interpreter refuses an unsupported keyword instead of ignoring it', () => {
  assert.throws(() => compileSchema({ type: 'object', oneOf: [] }), /unsupported schema keyword "oneOf"/);
  assert.throws(() => compileSchema({ properties: { a: { patternProperties: {} } } }), /unsupported schema keyword "patternProperties"/);
});
