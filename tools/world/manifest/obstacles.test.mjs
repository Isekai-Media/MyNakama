// C6, the world's solids (docs/engine/contracts/WORLD_REQUIREMENTS.md row 10a; SCENE_MANIFEST.md § Obstacles).
// Plain Node: `node --test tools/world/manifest/*.test.mjs`. Red cases first (each law has a manifest that breaks it),
// then the shipped worlds: every solid a companion could walk, hover or land inside is covered by a declared volume,
// measured against the world's own world.glb (anything taller than a paw's step stands inside an obstacle).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from './validate.mjs';
import { obstacleContains, obstacleCovers } from './obstacles.mjs';
import { meshPositions } from './glb.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const worlds = join(here, '..', '..', '..', 'library', 'worlds');
const clone = (o) => structuredClone(o);

/** A valid OBS stage (it carries perches) with a rock (perch top y 0.3 on a box) and a trunk; each red case breaks one thing. */
const BASE = Object.freeze({
  manifestVersion: 2,
  name: 'Fixture Solids',
  stage: 'obs',
  extent: { x: [-2, 2], yMax: 2.2 },
  ground: { style: 'grass', screenFraction: 0.1 },
  depthBand: { near: 0.4, far: -0.6 },
  spawn: { pos: [0, 0, 0], facing: 0 },
  perches: [
    { id: 'rock', kind: 'perch', y: 0.3, x: [1.1, 1.45], z: [-0.2, 0.1],
      edges: { xMin: 'drop', xMax: 'drop', zNear: 'drop', zFar: 'drop' }, allows: ['stand', 'sit', 'land'] },
  ],
  props: [],
  obstacles: [
    { id: 'rock_body', kind: 'box', center: [1.275, 0.15, -0.05], size: [0.4, 0.3, 0.34] },
    { id: 'trunk', kind: 'cylinder', base: [-1.9, 0, -0.3], radiusM: 0.08, heightM: 1.0 },
  ],
  spots: [{ id: 'lookout', kind: 'lookout', pos: [1.3, 0.3, -0.05] }],
  camera: { fovDeg: 28, pitchDeg: 0 },
  lighting: { kind: 'baked-flat' },
  contactShadow: { opacity: 0.35, softness: 0.5 },
  sky: 'transparent',
});

function rejects(doc, needle) {
  const r = validateManifest(doc);
  assert.equal(r.ok, false, `expected a rejection mentioning "${needle}", got ok`);
  assert.ok(r.errors.some((e) => e.includes(needle)), `no error mentions "${needle}": ${JSON.stringify(r.errors)}`);
}
const accepts = (doc) => assert.deepEqual(validateManifest(doc).errors, []);

test('the fixture is valid: a perch and a spot on an obstacle top are on it, not inside it', () => {
  accepts(clone(BASE));
  const none = clone(BASE); delete none.obstacles; accepts(none);                 // optional: a world without C6
  const yawed = clone(BASE); yawed.obstacles[0].yawDeg = 30; accepts(yawed);
});

test('red: the shape of a box and of a cylinder', () => {
  const a = clone(BASE); a.obstacles[0].kind = 'sphere'; rejects(a, '$.obstacles[0].kind');
  const b = clone(BASE); delete b.obstacles[0].size; rejects(b, '$.obstacles[0]: missing required "size"');
  const c = clone(BASE); c.obstacles[0].size = [0.4, 0, 0.34]; rejects(c, '$.obstacles[0].size[1]');
  const d = clone(BASE); d.obstacles[1].radiusM = 0; rejects(d, '$.obstacles[1].radiusM');
  const e = clone(BASE); delete e.obstacles[1].heightM; rejects(e, '$.obstacles[1]: missing required "heightM"');
  const f = clone(BASE); f.obstacles[1].size = [1, 1, 1]; rejects(f, '$.obstacles[1].size: not allowed');     // a cylinder has no size
  const g = clone(BASE); g.obstacles[0].radiusM = 0.1; rejects(g, '$.obstacles[0].radiusM: not allowed');     // a box has no radius
  const h = clone(BASE); h.obstacles[0].mass = 1; rejects(h, 'unknown field "mass"');
  const i = clone(BASE); i.obstacles[0].yawDeg = 400; rejects(i, '$.obstacles[0].yawDeg');
});

test('red: the centre (a cylinder\'s base) inside the extent and the depth band; its top above the ground', () => {
  const a = clone(BASE); a.obstacles[0].center = [2.5, 0.15, -0.05]; rejects(a, 'obstacle "rock_body"');
  const b = clone(BASE); b.obstacles[1].base = [-1.9, 0, -0.8]; rejects(b, 'obstacle "trunk"');
  const c = clone(BASE); c.obstacles[0].center = [1.275, -0.2, -0.05]; rejects(c, 'obstacle "rock_body" lies wholly under the ground');
});

test('red: ids are unique with every other list', () => {
  const a = clone(BASE); a.obstacles[0].id = 'rock'; rejects(a, 'duplicate id "rock"');
  const b = clone(BASE); b.obstacles[1].id = 'lookout'; rejects(b, 'duplicate id "lookout"');
  const c = clone(BASE); c.obstacles[1].id = 'rock_body'; rejects(c, 'duplicate id "rock_body"');
});

test('red: the spawn may not lie inside one (its bottom counts, its top does not)', () => {
  const a = clone(BASE); a.spawn.pos = [-1.9, 0, -0.3]; rejects(a, 'spawn at [-1.9, 0, -0.3] lies inside the obstacle "trunk"');
  const ok = clone(BASE); ok.spawn.pos = [1.3, 0.3, -0.05]; accepts(ok);                // on the rock's top, which is a perch
});

test('red (world law): an obstacle never swallows a perch top, a spot or a prop', () => {
  const a = clone(BASE); a.obstacles[0].size[1] = 0.32; rejects(a, 'obstacle "rock_body" swallows perch "rock"');
  const b = clone(BASE); b.spots.push({ id: 'in_trunk', kind: 'peek', pos: [-1.9, 0, -0.29] }); rejects(b, 'spot "in_trunk" at [-1.9, 0, -0.29] lies inside the obstacle "trunk"');
  const c = clone(BASE); c.props.push({ id: 'ball', ref: 'ball', pos: [-1.88, 0.12, -0.3], affordances: [{ kind: 'carry', contact: [0, 0, 0] }],
    physics: { massKg: 0.1, radiusM: 0.12, bounce: 0.5, friction: 0.5 } });
  rejects(c, 'prop "ball" at [-1.88, 0.12, -0.3] lies inside the obstacle "trunk"');
  const ok = clone(BASE); ok.obstacles[0].size[1] = 0.29; accepts(ok);                  // a top under the perch is fine
});

test('the geometry: a yawed box, a cylinder, faces count as touching', () => {
  const box = { id: 'b', kind: 'box', center: [0, 0.5, 0], size: [1, 1, 0.2], yawDeg: 90 };
  assert.equal(obstacleContains(box, [0, 0.5, 0.45]), true);            // yawed 90: the 1 m width now runs along z
  assert.equal(obstacleContains(box, [0.45, 0.5, 0]), false);
  assert.equal(obstacleContains(box, [0, 1, 0]), false);                 // the top is not inside
  assert.equal(obstacleContains(box, [0, 0, 0]), true);                  // the bottom is
  const cyl = { id: 'c', kind: 'cylinder', base: [1, 0, 1], radiusM: 0.1, heightM: 1 };
  assert.equal(obstacleContains(cyl, [1.09, 0.5, 1]), true);
  assert.equal(obstacleContains(cyl, [1.11, 0.5, 1]), false);
  assert.equal(obstacleCovers(cyl, [1.1, 1, 1]), true);                  // covering is inclusive of every face
  assert.equal(obstacleCovers(cyl, [1.1, 1.003, 1]), false);
});

// --- the shipped worlds: what each world.glb draws above the ground, and what is left out on purpose ---
/**
 * A paw steps over anything under STEP (pebbles, cobbles, a strip's bumps). Above it, every vertex a world.glb draws
 * must lie inside one of the world's declared obstacles or air objects, so the companion never walks through a solid.
 */
const STEP = 0.05;
const shipped = readdirSync(worlds, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(worlds, d.name, 'scene.json'))).map((d) => d.name);

test('every world.glb draws nothing taller than a paw\'s step outside its declared obstacles', () => {
  const drawn = shipped.filter((w) => existsSync(join(worlds, w, 'world.glb')));
  assert.deepEqual(drawn, ['obs_stage_stone'], 'the one shipped world with geometry (the face-cam world draws none)');
  for (const w of drawn) {
    const scene = JSON.parse(readFileSync(join(worlds, w, 'scene.json'), 'utf8'));
    const solids = [...(scene.obstacles ?? []), ...(scene.airObjects ?? []).map((a) => ({ sphere: a }))];
    for (const [mesh, points] of Object.entries(meshPositions(readFileSync(join(worlds, w, 'world.glb'))))) {
      assert.ok(points.length, `${w}: mesh "${mesh}" is empty`);
      const loose = points.filter((p) => p[1] > STEP
        && !solids.some((o) => (o.sphere ? Math.hypot(p[0] - o.sphere.center[0], p[1] - o.sphere.center[1], p[2] - o.sphere.center[2]) <= o.sphere.radiusM
          : obstacleCovers(o, p, 0))));
      assert.equal(loose.length, 0, `${w}: ${loose.length} of ${mesh}'s vertices stand above ${STEP} m outside every obstacle, e.g. [${loose[0]?.map((v) => v.toFixed(3))}]`);
    }
  }
});
