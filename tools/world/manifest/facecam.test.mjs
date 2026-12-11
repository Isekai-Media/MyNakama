// The face-cam stage (library/worlds/obs_stage_facecam; SCENE_MANIFEST.md § The face-cam box): an empty OBS stage with
// the streamer's face-cam as one solid box in the bottom-right corner, its top a perch D3 sleeps, sits and lands on.
// Plain Node: `node --test tools/world/manifest/*.test.mjs`. Whether the real D3 reaches the top is the engine's to
// judge: `placesProbe.mjs` (it needs D3's prop.glb and Node's type transform, so it is a probe, not this test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest, libraryProps } from './validate.mjs';
import { obstacleContains } from './obstacles.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const libraryRoot = join(here, '..', '..', '..', 'library');
const dir = join(libraryRoot, 'worlds', 'obs_stage_facecam');
const read = (id) => JSON.parse(readFileSync(join(libraryRoot, 'worlds', id, 'scene.json'), 'utf8'));
const clone = (o) => structuredClone(o);
const world = () => read('obs_stage_facecam');
const box = (w) => w.obstacles.find((o) => o.id === 'facecam');
const top = (w) => w.perches.find((p) => p.id === 'facecam_top');
const span = (b, i) => [b.center[i] - b.size[i] / 2, b.center[i] + b.size[i] / 2];
const EPS = 1e-6;

test('obs_stage_facecam is the OBS family\'s empty stage with one box: transparent, no geometry to draw', () => {
  assert.ok(existsSync(join(dir, 'scene.json')), 'library/worlds/obs_stage_facecam/scene.json is missing');
  assert.equal(existsSync(join(dir, 'world.glb')), false, 'the live overlay draws nothing: no world.glb');
  const w = world(), family = read('obs_stage_stone');
  assert.deepEqual(validateManifest(w, { knownProps: libraryProps(libraryRoot) }).errors, []);
  for (const k of ['manifestVersion', 'stage', 'tier', 'extent', 'depthBand', 'lighting', 'contactShadow', 'sky', 'atmosphere']) {
    assert.deepEqual(w[k], family[k], `${k} is the OBS family's`);
  }
  assert.deepEqual(w.ground, { style: 'none', screenFraction: 0.05 }, 'no ground drawn, on the family\'s one ground line');
  assert.deepEqual(w.camera, { fovDeg: 28, pitchDeg: 0 }, 'no parallax: nothing to slide');
  assert.equal(w.props, undefined, 'no props: nothing else on the stage');
  assert.equal(w.airObjects, undefined);
  assert.deepEqual(w.obstacles.map((o) => o.id), ['facecam'], 'one solid: the face-cam box');
  assert.deepEqual(w.perches.map((p) => p.id), ['facecam_top'], 'one perch: its top');
});

test('the box sits where a face-cam does: bottom-right, about 16:9, about a quarter of the frame wide (1920x1080)', () => {
  const b = box(world());
  assert.equal(b.kind, 'box');
  assert.equal(b.yawDeg ?? 0, 0, 'square to the screen');
  const s = b.screen;
  assert.ok(s, 'the box carries its screen rectangle (the data a harness draws and the streamer\'s setting moves)');
  assert.deepEqual(s.canvasPx, [1920, 1080]);
  assert.equal(s.companionPx, 240, 'measured at the film\'s companion size');
  assert.equal(s.debugOutline, true, 'a film or review harness may outline it');
  const [x0, x1] = s.rectPx.x, [y0, y1] = s.rectPx.y, wpx = x1 - x0, hpx = y1 - y0;
  assert.ok(Math.abs(wpx / 1920 - 0.25) <= 0.03, `about a quarter of the width: ${wpx} px`);
  assert.ok(Math.abs(wpx / hpx - 16 / 9) <= 0.05, `about 16:9: ${wpx} x ${hpx}`);
  assert.ok(x1 <= 1920 && 1920 - x1 <= 64 && y1 <= 1080 && 1080 - y1 <= 64, `in the bottom-right corner: x ${s.rectPx.x}, y ${s.rectPx.y}`);
  assert.ok(b.center[0] > 0, 'right of centre in metres too');
});

test('red: the box is solid at every side and every height, and nothing passes under, behind or in front of it', () => {
  const w = world(), b = box(w);
  const [x0, x1] = span(b, 0), [y0, y1] = span(b, 1), [z0, z1] = span(b, 2);
  assert.ok(y0 <= 0, `its underside is at or below the ground (${y0}): no gap to walk or fly under`);
  assert.ok(z0 <= w.depthBand.far && z1 >= w.depthBand.near, `it fills the depth band (z ${z0}..${z1}): no way round it in depth`);
  const n = 10;
  for (let i = 0; i <= n; i++) for (let j = 0; j < n; j++) for (let k = 0; k <= n; k++) {
    const p = [x0 + 1e-4 + ((x1 - x0 - 2e-4) * i) / n, Math.max(y0, 0) + ((y1 - Math.max(y0, 0)) * j) / n, z0 + 1e-4 + ((z1 - z0 - 2e-4) * k) / n];
    assert.ok(obstacleContains(b, p), `inside at [${p.map((v) => v.toFixed(3))}]`);
  }
  for (const y of [0, (y1 - y0) / 2, y1 - 0.01]) {
    assert.equal(obstacleContains(b, [x0 - 0.01, y, 0]), false, 'just left of its left wall is free');
    assert.equal(obstacleContains(b, [(x0 + x1) / 2, y, z1 + 0.01]), false, 'just in front of its face is free (out of the band)');
  }
  assert.equal(obstacleContains(b, [(x0 + x1) / 2, y1, 0]), false, 'standing on the top is not inside');
  const sunk = clone(w); sunk.spawn.pos = [(x0 + x1) / 2, 0, 0];
  assert.match(validateManifest(sunk).errors.join('; '), /spawn at .* lies inside the obstacle "facecam"/, 'a spawn under the top is refused');
});

test('red: its top is the perch facecam_top, with the face-cam affordances, flush on the box', () => {
  const w = world(), b = box(w), p = top(w);
  const [x0, x1] = span(b, 0), [, y1] = span(b, 1), [z0, z1] = span(b, 2);
  assert.equal(p.kind, 'perch');
  assert.ok(Math.abs(p.y - y1) <= EPS, `the top at the box's top (${p.y} vs ${y1})`);
  assert.ok(p.x[0] >= x0 - EPS && p.x[1] <= x1 + EPS && p.z[0] >= z0 - EPS && p.z[1] <= z1 + EPS, 'the top lies on the box');
  assert.deepEqual([...p.allows].sort(), ['edge-sit', 'land', 'lie', 'perch', 'sit', 'sleep', 'stand', 'takeoff'].sort());
  assert.equal(p.edges.xMin, 'drop', 'its left side drops to the stage');
  assert.equal(p.edges.zNear, 'drop', 'its front drops (the edge-sit edge, facing the viewer)');
  const lifted = clone(w); lifted.obstacles[0].size[1] += 0.02; lifted.obstacles[0].center[1] += 0.01;
  assert.match(validateManifest(lifted).errors.join('; '), /swallows perch "facecam_top"/, 'a box above its perch is refused');
});

test('red: D3 starts asleep on the top, at the nap spot; the top also has a lookout', () => {
  const w = world(), p = top(w);
  const nap = w.spots.find((s) => s.id === 'facecam_perch'), look = w.spots.find((s) => s.kind === 'lookout');
  assert.equal(nap?.kind, 'nap', 'facecam_perch is the nap spot');
  assert.ok(look, 'a lookout spot');
  for (const s of [nap, look]) assert.ok(Math.abs(s.pos[1] - p.y) <= EPS && s.pos[0] >= p.x[0] && s.pos[0] <= p.x[1], `${s.id} stands on facecam_top`);
  assert.deepEqual(w.spawn.pos, nap.pos, 'the spawn is the nap spot');
  assert.equal(w.spawn.posture, 'sleep', 'and it starts asleep');
});

test('red: spawn.posture must be a posture its surface allows', () => {
  const w = world();
  const a = clone(w); a.spawn.posture = 'fly'; assert.match(validateManifest(a).errors.join('; '), /\$\.spawn\.posture/);
  const b = clone(w); b.perches[0].allows = b.perches[0].allows.filter((x) => x !== 'sleep');
  assert.match(validateManifest(b).errors.join('; '), /spawn posture "sleep" is not allowed on "facecam_top"/);
  const c = clone(w); c.spawn = { pos: [0, 0, 0], facing: 0, posture: 'perch' };
  assert.match(validateManifest(c).errors.join('; '), /spawn posture "perch" is not allowed on the ground/);
  const d = clone(w); d.spawn = { pos: [0, 0, 0], facing: 0, posture: 'sleep' }; assert.deepEqual(validateManifest(d).errors, []);
});

test('red: the screen rectangle lies on its canvas and only a box carries one', () => {
  const w = world();
  const a = clone(w); a.obstacles[0].screen.rectPx.x = [1500, 1400]; assert.match(validateManifest(a).errors.join('; '), /screen rectangle/);
  const b = clone(w); b.obstacles[0].screen.rectPx.y = [800, 1100]; assert.match(validateManifest(b).errors.join('; '), /screen rectangle/);
  const c = clone(w); c.obstacles[0].screen.debugOutline = 'yes'; assert.match(validateManifest(c).errors.join('; '), /debugOutline/);
  const d = clone(w); d.obstacles.push({ id: 'post', kind: 'cylinder', base: [-1, 0, 0], radiusM: 0.1, heightM: 0.5, screen: w.obstacles[0].screen });
  assert.match(validateManifest(d).errors.join('; '), /\$\.obstacles\[1\]\.screen: not allowed/);
});

// F1, the adjustable face cam (2026-11-02): the box
// is bound to the streamer's setting `streamerSetup.facecamRect` ({ x, y, w, h } canvas px, or null = this default),
// and its top follows it. SCENE_MANIFEST.md § The adjustable face-cam.
const setting = (s, [cw, ch]) => {
  const kx = cw / s.canvasPx[0], ky = ch / s.canvasPx[1], [x0, x1] = s.rectPx.x, [y0, y1] = s.rectPx.y;
  return { x: x0 * kx, y: y0 * ky, w: (x1 - x0) * kx, h: (y1 - y0) * ky };
};

test('F1 red: the box is adjustable, bound to facecamRect, and its default is today\'s box to the digit', () => {
  const w = world(), b = box(w), p = top(w);
  assert.equal(b.adjustable, 'facecamRect', 'the obstacle names the setting it follows');
  assert.deepEqual(b.screen, { canvasPx: [1920, 1080], companionPx: 240, rectPx: { x: [1408, 1888], y: [778, 1048] }, debugOutline: true });
  assert.deepEqual([b.center, b.size, b.yawDeg ?? 0], [[1.413, 0.232, 0], [0.986, 0.556, 0.6], 0], 'the default solid is unchanged');
  assert.deepEqual([p.y, p.x, p.z, p.edges], [0.51, [0.92, 1.906], [-0.3, 0.3], { xMin: 'drop', xMax: 'wall', zNear: 'drop', zFar: 'wall' }], 'the default top is unchanged');
  assert.deepEqual([w.spawn, w.spots.map((s) => s.pos)], [{ pos: [1.413, 0.51, 0], facing: 0, posture: 'sleep' }, [[1.413, 0.51, 0], [1.3, 0.51, 0.15]]], 'the spawn and spots are unchanged');
});

test('F1: the default in the setting\'s shape, scaled to the streamer\'s canvas', () => {
  const s = box(world()).screen;
  assert.deepEqual(setting(s, [1920, 1080]), { x: 1408, y: 778, w: 480, h: 270 });
  const r = setting(s, [2560, 1440]); // a 2K streamer canvas
  for (const [k, v] of Object.entries({ x: 1877.333, y: 1037.333, w: 640, h: 360 })) assert.ok(Math.abs(r[k] - v) < 1e-3, `${k} ${r[k]} vs ${v}`);
  assert.ok(r.x + r.w <= 2560 && r.y + r.h <= 1440 && r.w >= 40 && r.h >= 40, 'the scaled default passes the daemon\'s check (inside the canvas, w and h >= 40)');
});

test('F1 red: facecam_top follows the box, covering its whole top', () => {
  const w = world(), b = box(w), p = top(w);
  assert.equal(p.follows, 'facecam');
  const [x0, x1] = span(b, 0), [, y1] = span(b, 1), [z0, z1] = span(b, 2);
  for (const [a, e] of [[p.y, y1], [p.x[0], x0], [p.x[1], x1], [p.z[0], z0], [p.z[1], z1]]) assert.ok(Math.abs(a - e) <= 1e-3, `${a} vs ${e}`);
});

test('F1 red: the laws of an adjustable box and a following top', () => {
  const errs = (f) => { const w = clone(world()); f(w); return validateManifest(w).errors.join('; '); };
  assert.match(errs((w) => { w.obstacles[0].adjustable = 'webcam'; }), /\$\.obstacles\[0\]\.adjustable/, 'an unknown setting');
  assert.match(errs((w) => { w.obstacles.push({ id: 'post', kind: 'cylinder', base: [-1, 0, 0], radiusM: 0.1, heightM: 0.5, adjustable: 'facecamRect' }); }), /\$\.obstacles\[1\]\.adjustable: not allowed/, 'a cylinder');
  assert.match(errs((w) => { delete w.obstacles[0].screen; }), /"facecam" is adjustable .* screen/, 'no default rectangle');
  assert.match(errs((w) => { w.obstacles[0].yawDeg = 10; }), /"facecam" is adjustable .* square to the screen/, 'yawed');
  assert.match(errs((w) => { w.obstacles[0].size[2] = 0.4; w.perches[0].z = [-0.2, 0.2]; w.spots[1].pos[2] = 0.1; }), /"facecam" is adjustable .* fill the depth band/, 'not through the band');
  assert.match(errs((w) => { w.stage = 'desktop'; }), /"facecam" is adjustable .* obs stage/, 'off the OBS stage');
  assert.match(errs((w) => { w.obstacles.push({ ...clone(w.obstacles[0]), id: 'facecam2', center: [-1.413, 0.232, 0] }); }), /two obstacles follow "facecamRect"/, 'one box per setting');
  assert.match(errs((w) => { w.perches[0].follows = 'nothing'; }), /perch "facecam_top" follows "nothing", which is no adjustable obstacle/);
  assert.match(errs((w) => { delete w.obstacles[0].adjustable; }), /perch "facecam_top" follows "facecam", which is no adjustable obstacle/);
  assert.match(errs((w) => { w.perches[0].x = [1.0, 1.906]; w.spots[1].pos[0] = 1.3; }), /perch "facecam_top" follows "facecam" but does not cover its top/);
  assert.match(errs((w) => { w.perches.push({ ...clone(w.perches[0]), id: 'facecam_top2' }); }), /two perches follow "facecam"/);
  assert.deepEqual(errs((w) => { delete w.perches[0].follows; }), '', 'a top that does not follow is still lawful (it just stays put)');
});

// C (2026-11-30; the hand test of a6cbb7be, "Can you sit on top of the face cam?" in the stone world): every OBS
// world that knows the face cam carries obs_stage_facecam's contract unchanged. The source of truth is that world's
// scene.json; build_obs_stages.py copies the pieces from it (WITH_FACECAM), so a rebuild cannot fork them.
const FACECAM_WORLDS = ['obs_stage_facecam', 'obs_stage_stone'];
const facecamPieces = (w) => ({
  obstacles: (w.obstacles ?? []).filter((o) => o.adjustable === 'facecamRect'),
  perches: (w.perches ?? []).filter((p) => p.follows === 'facecam'),
  spots: (w.spots ?? []).filter((s) => s.id.startsWith('facecam_')),
});
const worldIds = () => readdirSync(join(libraryRoot, 'worlds'), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(libraryRoot, 'worlds', d.name, 'scene.json'))).map((d) => d.name);

test('C red: the stone world has the face-cam box, its following top, and the nap and lookout spots on it', () => {
  const stone = read('obs_stage_stone');
  assert.deepEqual(validateManifest(stone, { knownProps: libraryProps(libraryRoot) }).errors, []);
  assert.deepEqual(facecamPieces(stone), facecamPieces(world()), 'the face-cam contract, to the digit');
  assert.deepEqual(stone.obstacles.map((o) => o.id), ['facecam'], 'no other solid');
  assert.deepEqual(stone.perches.map((p) => p.id), ['facecam_top']);
  assert.deepEqual(stone.spots.map((s) => s.id), ['facecam_perch', 'facecam_lookout']);
});

test('C: the stone world keeps its own ground and look', () => {
  const stone = read('obs_stage_stone'), base = world();
  assert.ok(existsSync(join(libraryRoot, 'worlds', 'obs_stage_stone', 'world.glb')), 'its strip still draws');
  assert.deepEqual(stone.ground, { style: 'stone', screenFraction: 0.05 });
  assert.deepEqual(stone.camera, { fovDeg: 28, pitchDeg: 0, parallax: { maxOffsetM: 0.15, follows: 'companion', maxAngleDeg: 1.45 } });
  assert.deepEqual(stone.spawn, { pos: [0, 0, 0], facing: 0 }, 'it still wakes in the middle of the strip');
  for (const k of ['manifestVersion', 'stage', 'tier', 'extent', 'depthBand', 'lighting', 'contactShadow', 'sky', 'atmosphere']) {
    assert.deepEqual(stone[k], base[k], `${k} is the OBS family's`);
  }
  assert.equal(stone.props, undefined);
  assert.equal(stone.airObjects, undefined);
});

test('C: every world with a face-cam box carries the same contract (no silent fork)', () => {
  const found = worldIds().filter((id) => facecamPieces(read(id)).obstacles.length);
  assert.deepEqual(found.sort(), [...FACECAM_WORLDS].sort(), 'the worlds that know the face cam');
  for (const id of found) assert.deepEqual(facecamPieces(read(id)), facecamPieces(world()), `${id}: its face-cam pieces are obs_stage_facecam's`);
});
