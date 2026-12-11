// The scene manifest validator: the schema's shape (scene.schema.json) plus the relational laws a schema cannot
// say (inside the stage, ids unique, per-stage-kind rules). Plain Node, no install.
//   import { validateManifest } from './validate.mjs'  → { ok, version, errors }
//   node tools/world/manifest/validate.mjs [scene.json ...]   (no args = every library/worlds/*/scene.json)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileSchema } from './jsonSchemaLite.mjs';
import { validateGlow } from './glowMark.mjs';
import { obstacleContains, obstacleFootprint, swallowsPerch } from './obstacles.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const checkShape = compileSchema(JSON.parse(readFileSync(join(here, '..', '..', '..', 'library', 'worlds', 'scene.schema.json'), 'utf8')));
const EPS = 1e-3;

const fmt = (v) => `[${v.join(', ')}]`;
const within = (v, [lo, hi]) => v >= lo - EPS && v <= hi + EPS;
const SIDES = ['xMin', 'xMax', 'zNear', 'zFar'];
/** The postures the engine's ground allows (packages/ui/src/avatar/stage/surfaces.ts GROUND_ALLOWS). */
const GROUND_ALLOWS = ['stand', 'sit', 'lie', 'sleep'];

/** The relational laws of manifest v2 (a companion stage). Runs only on a shape-valid document. */
function laws(m, { knownProps } = {}) {
  const errors = [];
  const say = (e) => errors.push(e);
  const kind = m.stage;
  const perches = m.perches ?? [];
  const props = m.props ?? [];
  const air = m.airObjects ?? [];
  const spots = m.spots ?? [];
  const solids = m.obstacles ?? [];
  const xs = m.extent.x;
  const { near, far, lanes = {} } = m.depthBand;
  const band = [far, near];

  // Per stage.
  if (kind === 'desktop') {
    if (props.length) say('desktop stage: props are not allowed (the desktop stage carries none)');
    if (perches.length) say('desktop stage: perches are not allowed (the presenter makes ledges from the window tops)');
    if (air.length) say('desktop stage: airObjects are not allowed (nothing is authored on the desktop)');
    if (m.ground.style !== 'none') say('desktop stage: ground.style must be "none" (the taskbar is the ground)');
  }

  // The frame and the band.
  if (!(xs[0] < xs[1])) say(`extent.x: min ${xs[0]} must be below max ${xs[1]}`);
  if (!(near > far)) say(`depthBand: near must be greater than far (near is toward the camera, +Z): near ${near}, far ${far}`);
  for (const [id, z] of Object.entries(lanes)) {
    if (!within(z, band)) say(`depthBand: lane "${id}" at z ${z} is outside the band [${far}, ${near}]`);
  }
  /** A point inside the authored frame: extent x, ground to yMax, inside the depth band. */
  const inFrame = (p) => within(p[0], xs) && within(p[1], [0, m.extent.yMax]) && within(p[2], band);

  // Ids are unique across everything the engine addresses by id.
  const seen = new Set();
  for (const x of [...perches, ...props, ...air, ...spots, ...solids]) {
    if (seen.has(x.id)) say(`duplicate id "${x.id}": ids are unique across perches, props, airObjects, spots and obstacles`);
    seen.add(x.id);
  }

  // Perches: a real top face above the ground, inside the frame, legal affordances (SURFACE.md).
  for (const p of perches) {
    const tag = `perch "${p.id}"`;
    if (!(p.x[0] < p.x[1]) || !(p.z[0] < p.z[1])) say(`${tag}: x and z must each run min < max`);
    if (!within(p.x[0], xs) || !within(p.x[1], xs) || p.y > m.extent.yMax + EPS || !within(p.z[0], band) || !within(p.z[1], band)) {
      say(`${tag} (x ${fmt(p.x)}, y ${p.y}, z ${fmt(p.z)}) is outside the authored frame`);
    }
    if (p.kind === 'perch' && p.allows.includes('walk')) say(`${tag}: a perch is never walked (make it a ledge)`);
    if (p.allows.includes('edge-sit') && !SIDES.some((s) => p.edges[s] === 'drop')) say(`${tag}: edge-sit needs at least one drop edge`);
  }

  // Props: inside the frame, a known folder, physics for what moves, each affordance once.
  for (const p of props) {
    const tag = `prop "${p.id}"`;
    if (!inFrame(p.pos)) say(`${tag} at ${fmt(p.pos)} is outside the authored frame`);
    if (knownProps && !knownProps.has(p.ref)) say(`${tag}: ref "${p.ref}" names no prop folder (library/props/${p.ref}/prop.json)`);
    const kinds = p.affordances.map((a) => a.kind);
    if (new Set(kinds).size !== kinds.length) say(`${tag}: each affordance kind appears once`);
    if (!p.physics && kinds.some((k) => k === 'carry' || k === 'push')) say(`${tag}: carry and push need physics`);
  }

  for (const a of air) {
    if (!inFrame(a.center)) say(`airObject "${a.id}" at ${fmt(a.center)} is outside the authored frame`);
  }

  // Obstacles (C6): the centre (a cylinder's base) inside the extent and the band, the top above the ground. World law
  // beyond the contract: no obstacle swallows a perch top (a top may sit ON one), a spot or a prop.
  for (const o of solids) {
    const f = obstacleFootprint(o), tag = `obstacle "${o.id}"`;
    if (!within(f.x, xs) || !within(f.z, band)) say(`${tag} at x ${f.x}, z ${f.z} lies outside the authored frame or the depth band`);
    if (!(f.y[1] > 0)) say(`${tag} lies wholly under the ground (its top must be above y = 0)`);
    for (const p of perches) if (swallowsPerch(o, p)) say(`${tag} swallows perch "${p.id}": its top must sit at or under y ${p.y} there`);
  }
  const inside = (pos) => solids.find((o) => obstacleContains(o, pos));
  for (const [label, pos] of [['spawn', m.spawn.pos], ...spots.map((s) => [`spot "${s.id}"`, s.pos]), ...props.map((p) => [`prop "${p.id}"`, p.pos])]) {
    const o = inside(pos);
    if (o) say(`${label} at ${fmt(pos)} lies inside the obstacle "${o.id}"`);
  }

  // Spawn and spots: inside the frame, on the ground or on a perch's top.
  const standsOn = (p) => Math.abs(p[1]) <= EPS || perches.some((q) => Math.abs(p[1] - q.y) <= EPS && within(p[0], q.x) && within(p[2], q.z));
  for (const [label, pos] of [['spawn', m.spawn.pos], ...spots.map((s) => [`spot "${s.id}"`, s.pos])]) {
    if (!inFrame(pos)) say(`${label} at ${fmt(pos)} is outside the authored frame`);
    if (!standsOn(pos)) say(`${label} at ${fmt(pos)} stands on neither the ground (y 0) nor a perch top`);
  }
  // The spawn's posture (optional): the surface it starts on allows it (the engine's ground: stand, sit, lie, sleep).
  const posture = m.spawn.posture, sp = m.spawn.pos;
  if (posture) {
    const under = Math.abs(sp[1]) <= EPS ? null : perches.find((q) => Math.abs(sp[1] - q.y) <= EPS && within(sp[0], q.x) && within(sp[2], q.z));
    if (under === null && !GROUND_ALLOWS.includes(posture)) say(`spawn posture "${posture}" is not allowed on the ground (${GROUND_ALLOWS.join(', ')})`);
    if (under && !under.allows.includes(posture)) say(`spawn posture "${posture}" is not allowed on "${under.id}" (it allows ${under.allows.join(', ')})`);
  }

  // A box's screen rectangle (optional): on its canvas, min < max.
  for (const o of solids) {
    const r = o.screen?.rectPx, c = o.screen?.canvasPx;
    if (!r) continue;
    if (!(r.x[0] < r.x[1] && r.y[0] < r.y[1] && r.x[0] >= 0 && r.y[0] >= 0 && r.x[1] <= c[0] && r.y[1] <= c[1])) {
      say(`obstacle "${o.id}": its screen rectangle (x ${fmt(r.x)}, y ${fmt(r.y)}) must run min < max on its ${c[0]}x${c[1]} canvas`);
    }
  }

  // F1 (SCENE_MANIFEST.md § The adjustable face-cam): an adjustable box is the projection of the streamer's rectangle,
  // so it is square to the screen, fills the band and carries its default rectangle; one box per setting. A perch that
  // follows one is that box's whole top, one per box.
  const adjustable = solids.filter((o) => o.adjustable);
  for (const o of adjustable) {
    const tag = `obstacle "${o.id}" is adjustable ("${o.adjustable}")`;
    if (kind !== 'obs') say(`${tag}: only on an obs stage (the setting is the streamer's OBS canvas)`);
    if (!o.screen) say(`${tag}: it needs a screen (its default rectangle)`);
    if ((o.yawDeg ?? 0) !== 0) say(`${tag}: it must stand square to the screen (yawDeg 0)`);
    const z = [o.center[2] - o.size[2] / 2, o.center[2] + o.size[2] / 2];
    if (z[0] > far + EPS || z[1] < near - EPS) say(`${tag}: it must fill the depth band (z ${fmt(z)} vs [${far}, ${near}])`);
  }
  for (const name of new Set(adjustable.map((o) => o.adjustable))) {
    if (adjustable.filter((o) => o.adjustable === name).length > 1) say(`two obstacles follow "${name}": one box per setting`);
  }
  const followers = perches.filter((p) => p.follows);
  for (const p of followers) {
    const o = adjustable.find((a) => a.id === p.follows);
    if (!o) { say(`perch "${p.id}" follows "${p.follows}", which is no adjustable obstacle`); continue; }
    const [cx, cy, cz] = o.center, [sx, sy, sz] = o.size;
    const face = [[p.y, cy + sy / 2], [p.x[0], cx - sx / 2], [p.x[1], cx + sx / 2], [p.z[0], cz - sz / 2], [p.z[1], cz + sz / 2]];
    if (face.some(([a, e]) => Math.abs(a - e) > EPS)) say(`perch "${p.id}" follows "${o.id}" but does not cover its top (y, x and z must be the box's top face)`);
  }
  for (const id of new Set(followers.map((p) => p.follows))) {
    if (followers.filter((p) => p.follows === id).length > 1) say(`two perches follow "${id}": one top per box`);
  }

  // The tint keys rise through the day.
  const keys = m.lighting.tintKeys ?? [];
  for (let i = 1; i < keys.length; i++) {
    if (!(keys[i].hour > keys[i - 1].hour)) say(`lighting.tintKeys: hours must rise (key ${i} at ${keys[i].hour} after ${keys[i - 1].hour})`);
  }
  return errors;
}

/**
 * Validate one scene.json document. version: 2 (a companion stage), 1 (no manifestVersion: an avatar world), or null.
 * options.knownProps: a Set of prop folder ids; when given, every prop's ref must be one of them.
 */
export function validateManifest(doc, options = {}) {
  const errors = checkShape(doc);
  const mv = doc && typeof doc === 'object' ? doc.manifestVersion : undefined;
  const version = mv === 2 ? 2 : mv === undefined || mv === 1 ? 1 : null;
  if (errors.length === 0 && version === 2) errors.push(...laws(doc, options));
  return { ok: errors.length === 0, version, errors };
}

/**
 * The prop folders in the library (library/props/<id>/prop.json). The shipped library has none: a library with no props/
 * folder has no props, so every scene prop ref is refused.
 */
export function libraryProps(libraryRoot) {
  const root = join(libraryRoot, 'props');
  if (!existsSync(root)) return new Set();
  return new Set(readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'prop.json')))
    .map((d) => d.name));
}

/** CLI: validate the given files, or every shipped world, against the library's props. Exit 1 on any failure. */
function main(argv) {
  const libraryRoot = resolve(here, '..', '..', '..', 'library');
  const knownProps = libraryProps(libraryRoot);
  let files = argv;
  if (files.length === 0) {
    const root = join(libraryRoot, 'worlds');
    files = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'scene.json')))
      .map((d) => join(root, d.name, 'scene.json'));
  }
  let bad = 0;
  for (const f of files) {
    const doc = JSON.parse(readFileSync(f, 'utf8'));
    const r = validateManifest(doc, { knownProps });
    const glb = join(dirname(f), 'world.glb');                       // the glow mark: the glb agrees with lighting.glow
    if (r.version === 2 && existsSync(glb)) {
      const glowErrors = validateGlow(doc, readFileSync(glb));
      if (glowErrors.length) Object.assign(r, { ok: false, errors: [...r.errors, ...glowErrors.map((e) => `world.glb: ${e}`)] });
    }
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} v${r.version ?? '?'}${r.version === 1 ? ' (avatar world)' : ''} ${f}`);
    for (const e of r.errors) console.log(`     ${e}`);
    if (!r.ok) bad++;
  }
  process.exitCode = bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
