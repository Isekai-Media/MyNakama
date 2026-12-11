/**
 * The WORLD REQUIREMENTS (docs/engine/contracts/WORLD_REQUIREMENTS.md): what the engine needs from a scene
 * manifest, and the check it runs before using one. The manifest format is the world's (docs/world/); this module
 * is the engine's side of that seam: the fields it reads and the surfaces it derives from them.
 */
import { isObj, named, finite, oneOf, isRange, isVec3, within } from './check.ts';
import { rotateByYaw, type Vec3 } from './space.ts';
import { validateSurface, type Surface, type SurfaceAffordance } from './surface.ts';
import { STAGE_PIN, type PresenterKind } from './stage.ts';
import { OBSTACLE_KINDS, validateObstacle, obstacleContains, obstacleFootprint, type ManifestObstacle } from './obstacle.ts';

export const WORLD_PIN = {
  contract: 'world-requirements',
  version: 2,
  manifestVersion: 2,
  stages: STAGE_PIN.presenters,
  groundStyles: ['grass', 'stone', 'cloud', 'snow', 'wood', 'autumn', 'none'],
  propAffordances: ['sit', 'perch', 'carry', 'push'],
  physicsAffordances: ['carry', 'push'],
  obstacleKinds: OBSTACLE_KINDS,
  parallaxFollows: ['mouse', 'companion'],
  lightingKinds: ['baked-flat'],
  skies: ['transparent'],
} as const;

type GroundStyle = (typeof WORLD_PIN.groundStyles)[number];

/**
 * The floors an OBS stage still shows (2026-11-16: the plane, cloud, grass,
 * snow and wood floors go, "we'll keep the stone one"): stone, and none (the OBS environment adds nothing of its own).
 * The other styles stay valid on any other stage (grass, wood); on an OBS
 * stage a trimmed floor is not drawn (`obsFloorTrimmed`): it loads as the OBS environment, with no floor of its own.
 */
export const OBS_FLOOR_STYLES: readonly GroundStyle[] = ['stone', 'none'];
/** An OBS stage world whose floor was trimmed from what the engine shows (a saved or linked one still loads, floorless). */
export function obsFloorTrimmed(scene: unknown): boolean {
  if (!isObj(scene) || scene.stage !== 'obs' || !isObj(scene.ground)) return false;
  return typeof scene.ground.style === 'string' && !(OBS_FLOOR_STYLES as readonly string[]).includes(scene.ground.style);
}
type PropAffordanceKind = (typeof WORLD_PIN.propAffordances)[number];

/** A manifest perch: a SURFACE (ledge or perch) whose source is implied (`manifest`). */
export type ManifestPerch = Omit<Surface, 'source'>;

interface ManifestProp {
  id: string;
  /** The prop folder, `library/props/<ref>/`. */
  ref: string;
  pos: Vec3;
  /** Degrees; absent = 0. */
  facing?: number;
  affordances: Array<{ kind: PropAffordanceKind; contact: Vec3 }>;
  /** `rollingResistance` (optional, additive: the ball card): a constant deceleration of that times g while it rolls. */
  physics?: { massKg: number; radiusM: number; bounce: number; friction: number; rollingResistance?: number };
}

export interface WorldManifest {
  manifestVersion: 2;
  stage: PresenterKind;
  extent: { x: [number, number]; yMax: number };
  ground: { style: GroundStyle; screenFraction: number };
  depthBand: { near: number; far: number; lanes?: Record<string, number> };
  /** `posture` (round 8, optional): the posture it starts in there (`sleep`: asleep), one its surface allows. */
  spawn: { pos: Vec3; facing: number; posture?: string };
  perches?: ManifestPerch[];
  props?: ManifestProp[];
  airObjects?: Array<{ id: string; center: Vec3; radiusM: number }>;
  /** C6: solid volumes the companion never shares space with (absent: none, as before). */
  obstacles?: ManifestObstacle[];
  camera: { fovDeg: number; pitchDeg: number; parallax?: { maxOffsetM: number; follows: (typeof WORLD_PIN.parallaxFollows)[number] } };
  lighting: { kind: (typeof WORLD_PIN.lightingKinds)[number]; tintKeys?: Array<{ hour: number; color: string }> };
  contactShadow: { opacity: number; softness: number };
  sky: (typeof WORLD_PIN.skies)[number];
}

/** The engine's limits on what a manifest may say. */
const DEPTH_LIMIT_M = 2;
const FOV_DEG: readonly [number, number] = [10, 90];
const PITCH_DEG: readonly [number, number] = [-30, 30];
const PARALLAX_MAX_M = 0.5;
const GROUND_FRACTION: readonly [number, number] = [0, 0.5];
/** Keys that would fix the camera's distance: the engine owns it (the overlay-is-the-world ruling). */
const CAMERA_DISTANCE_KEYS = ['radius', 'distance', 'position'] as const;
const HEX = /^#[0-9a-fA-F]{6}$/;
const ON_SURFACE_EPS = 1e-6;

const unit = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;

/** Check a manifest against everything the engine needs from it. Returns every error. */
export function validateWorldForEngine(raw: unknown): string[] {
  if (!isObj(raw)) return ['manifest must be an object'];
  const errors: string[] = [];
  if (raw.manifestVersion !== WORLD_PIN.manifestVersion) errors.push(`manifest.manifestVersion must be ${WORLD_PIN.manifestVersion} (none, or 1, is an avatar scene.json, read by the old path)`);
  if (!oneOf(WORLD_PIN.stages, raw.stage)) errors.push(`manifest.stage must be one of ${WORLD_PIN.stages.join(', ')}`);

  const ext = isObj(raw.extent) && isRange(raw.extent.x) && finite(raw.extent.yMax) && raw.extent.yMax > 0
    ? { x: raw.extent.x, yMax: raw.extent.yMax } : undefined;
  if (!ext) errors.push('manifest.extent must be { x: [min, max], yMax > 0 } metres');

  if (!isObj(raw.ground)) errors.push('manifest.ground is required (the ground line is y = 0)');
  else {
    if (!oneOf(WORLD_PIN.groundStyles, raw.ground.style)) errors.push(`manifest.ground.style must be one of ${WORLD_PIN.groundStyles.join(', ')}`);
    if (!finite(raw.ground.screenFraction) || !within(raw.ground.screenFraction, GROUND_FRACTION)) errors.push(`manifest.ground.screenFraction must be in [${GROUND_FRACTION.join(', ')}]`);
  }

  const d = raw.depthBand;
  const band = isObj(d) && finite(d.near) && finite(d.far) && d.near > d.far && Math.abs(d.near) <= DEPTH_LIMIT_M && Math.abs(d.far) <= DEPTH_LIMIT_M
    ? ([d.far, d.near] as [number, number]) : undefined;
  if (!band) errors.push(`manifest.depthBand must be { near, far } with near > far, both within ±${DEPTH_LIMIT_M} m`);
  else if (isObj(d) && d.lanes !== undefined) {
    if (!isObj(d.lanes)) errors.push('manifest.depthBand.lanes must map names to depths');
    else for (const [name, z] of Object.entries(d.lanes)) if (!finite(z) || !within(z, band)) errors.push(`manifest.depthBand.lanes.${name} must be a depth inside the band`);
  }

  const inFrame = (x: [number, number] | number) => !ext || (Array.isArray(x) ? x[0] >= ext.x[0] && x[1] <= ext.x[1] : within(x, ext.x));
  const inBand = (z: [number, number] | number) => !band || (Array.isArray(z) ? z[0] >= band[0] && z[1] <= band[1] : within(z, band));

  const perches: ManifestPerch[] = [];
  if (raw.perches !== undefined && !Array.isArray(raw.perches)) errors.push('manifest.perches must be a list');
  else (raw.perches as unknown[] | undefined ?? []).forEach((p, i) => {
    const at = `manifest.perches[${i}]`;
    if (!isObj(p)) { errors.push(`${at} must be an object`); return; }
    if (p.kind !== 'ledge' && p.kind !== 'perch') errors.push(`${at}: kind must be ledge or perch (the ground is manifest.ground)`);
    const surfaceErrors = validateSurface({ ...p, source: 'manifest' });
    errors.push(...surfaceErrors.map((e) => `${at}: ${e}`));
    if (isRange(p.x) && !inFrame(p.x)) errors.push(`${at} lies outside the authored frame (extent.x)`);
    if (finite(p.y) && ext && p.y > ext.yMax) errors.push(`${at} lies outside the authored frame (above extent.yMax)`);
    if (isRange(p.z) && !inBand(p.z)) errors.push(`${at} lies outside the depth band`);
    if (!surfaceErrors.length) perches.push(p as unknown as ManifestPerch);
  });

  if (raw.props !== undefined && !Array.isArray(raw.props)) errors.push('manifest.props must be a list');
  else (raw.props as unknown[] | undefined ?? []).forEach((p, i) => errors.push(...validateProp(p, `manifest.props[${i}]`, inFrame, inBand)));

  if (raw.airObjects !== undefined) {
    if (!Array.isArray(raw.airObjects)) errors.push('manifest.airObjects must be a list');
    else raw.airObjects.forEach((a, i) => {
      if (!isObj(a) || !named(a.id) || !isVec3(a.center) || !finite(a.radiusM) || a.radiusM <= 0) errors.push(`manifest.airObjects[${i}] needs an id, a center [x, y, z] and radiusM > 0`);
    });
  }

  const obstacles: ManifestObstacle[] = [];
  if (raw.obstacles !== undefined && !Array.isArray(raw.obstacles)) errors.push('manifest.obstacles must be a list');
  else (raw.obstacles as unknown[] | undefined ?? []).forEach((o, i) => {
    const at = `manifest.obstacles[${i}]`;
    const own = validateObstacle(o, at);
    errors.push(...own);
    if (own.length) return;
    const ob = o as ManifestObstacle, f = obstacleFootprint(ob);
    if (!inFrame(f.x) || !inBand(f.z)) errors.push(`${at} lies outside the authored frame or the depth band`);
    if (f.y[1] <= 0) errors.push(`${at} lies wholly under the ground (its top must be above y = 0)`);
    obstacles.push(ob);
  });

  const ids = new Set<string>();
  for (const list of [raw.perches, raw.props, raw.airObjects, raw.obstacles]) if (Array.isArray(list)) for (const it of list) if (isObj(it) && named(it.id)) {
    if (ids.has(it.id)) errors.push(`manifest uses id ${it.id} twice`);
    ids.add(it.id);
  }

  const s = raw.spawn;
  if (!isObj(s) || !isVec3(s.pos) || !finite(s.facing)) errors.push('manifest.spawn must be { pos: [x, y, z], facing }');
  else {
    const [x, y, z] = s.pos;
    if (!inFrame(x) || !inBand(z)) errors.push('manifest.spawn lies outside the authored frame or the depth band');
    const onGround = Math.abs(y) <= ON_SURFACE_EPS;
    const onPerch = perches.some((p) => Math.abs(p.y - y) <= ON_SURFACE_EPS && within(x, p.x) && within(z, p.z));
    if (!onGround && !onPerch) errors.push('manifest.spawn must stand on the ground (y = 0) or on a perch\'s top');
    for (const o of obstacles) if (obstacleContains(o, [x, y, z])) errors.push(`manifest.spawn lies inside the obstacle '${o.id}'`);
    if (s.posture !== undefined) {
      const perch = perches.find((p) => Math.abs(p.y - y) <= ON_SURFACE_EPS && within(x, p.x) && within(z, p.z));
      if (!named(s.posture)) errors.push('manifest.spawn.posture must be a posture name');
      else if (!onGround && perch && Array.isArray(perch.allows) && !(perch.allows as readonly string[]).includes(s.posture)) errors.push(`manifest.spawn.posture '${s.posture}' is not one its perch '${perch.id}' allows`);
    }
  }

  errors.push(...validateCamera(raw.camera));
  errors.push(...validateLighting(raw.lighting));
  const cs = raw.contactShadow;
  if (!isObj(cs) || !unit(cs.opacity) || !unit(cs.softness)) errors.push('manifest.contactShadow must be { opacity, softness }, both in [0, 1]');
  if (!oneOf(WORLD_PIN.skies, raw.sky)) errors.push(`manifest.sky must be ${WORLD_PIN.skies.join(' or ')} (the overlay composites over the game or desktop)`);
  return errors;
}

function validateProp(p: unknown, at: string, inFrame: (x: number) => boolean, inBand: (z: number) => boolean): string[] {
  if (!isObj(p)) return [`${at} must be an object`];
  const errors: string[] = [];
  if (!named(p.id)) errors.push(`${at}.id must be a name`);
  if (!named(p.ref)) errors.push(`${at}.ref must name a prop folder`);
  if (!isVec3(p.pos)) errors.push(`${at}.pos must be [x, y, z]`);
  else if (!inFrame(p.pos[0]) || !inBand(p.pos[2])) errors.push(`${at} lies outside the authored frame or the depth band`);
  if (p.facing !== undefined && !finite(p.facing)) errors.push(`${at}.facing must be degrees`);
  let needsPhysics = false;
  if (!Array.isArray(p.affordances)) errors.push(`${at}.affordances must be a list`);
  else p.affordances.forEach((a, j) => {
    if (!isObj(a) || !oneOf(WORLD_PIN.propAffordances, a.kind)) {
      errors.push(`${at}.affordances[${j}] has unknown kind ${isObj(a) ? String(a.kind) : ''} (${WORLD_PIN.propAffordances.join(', ')})`);
      return;
    }
    if (!isVec3(a.contact)) errors.push(`${at}.affordances[${j}].contact must be [x, y, z] in the prop's local space`);
    if ((WORLD_PIN.physicsAffordances as readonly string[]).includes(a.kind)) needsPhysics = true;
  });
  const ph = p.physics;
  if (ph === undefined) {
    if (needsPhysics) errors.push(`${at} can be carried or pushed, so it needs physics`);
  } else if (!isObj(ph) || !finite(ph.massKg) || ph.massKg <= 0 || !finite(ph.radiusM) || ph.radiusM <= 0 || !unit(ph.bounce) || !unit(ph.friction)) {
    errors.push(`${at}.physics must be { massKg > 0, radiusM > 0, bounce and friction in [0, 1] }`);
  } else if (ph.rollingResistance !== undefined && (!finite(ph.rollingResistance) || ph.rollingResistance < 0)) {
    errors.push(`${at}.physics.rollingResistance must be >= 0 (a deceleration of that times g while it rolls)`);
  } else if (isVec3(p.pos) && p.pos[1] < ph.radiusM - ON_SURFACE_EPS) {
    errors.push(`${at}: its physics sphere is centred on its origin, so at pos.y ${p.pos[1]} it sinks below the ground (needs pos.y >= radiusM ${ph.radiusM})`);
  }
  return errors;
}

function validateCamera(c: unknown): string[] {
  if (!isObj(c)) return ['manifest.camera must be { fovDeg, pitchDeg, parallax? }'];
  const errors: string[] = [];
  if (!finite(c.fovDeg) || c.fovDeg <= FOV_DEG[0] || c.fovDeg >= FOV_DEG[1]) errors.push(`manifest.camera.fovDeg must be in (${FOV_DEG.join(', ')})`);
  if (!finite(c.pitchDeg) || !within(c.pitchDeg, PITCH_DEG)) errors.push(`manifest.camera.pitchDeg must be in [${PITCH_DEG.join(', ')}]`);
  for (const k of CAMERA_DISTANCE_KEYS) if (c[k] !== undefined) errors.push(`manifest.camera.${k}: the engine owns the camera distance (it follows the companion's size setting)`);
  if (c.parallax !== undefined) {
    const p = c.parallax;
    if (!isObj(p) || !finite(p.maxOffsetM) || !within(p.maxOffsetM, [0, PARALLAX_MAX_M]) || !oneOf(WORLD_PIN.parallaxFollows, p.follows)) {
      errors.push(`manifest.camera.parallax must be { maxOffsetM in [0, ${PARALLAX_MAX_M}], follows: ${WORLD_PIN.parallaxFollows.join(' or ')} }`);
    }
  }
  return errors;
}

function validateLighting(l: unknown): string[] {
  if (!isObj(l) || !oneOf(WORLD_PIN.lightingKinds, l.kind)) return [`manifest.lighting.kind must be ${WORLD_PIN.lightingKinds.join(' or ')}`];
  if (l.tintKeys === undefined) return [];
  const refusal = ['manifest.lighting.tintKeys must be at least two { hour in [0, 24], color "#rrggbb" }, hours rising'];
  if (!Array.isArray(l.tintKeys) || l.tintKeys.length < 2) return refusal;
  let last = -Infinity;
  for (const k of l.tintKeys) {
    if (!isObj(k) || !finite(k.hour) || !within(k.hour, [0, 24]) || k.hour <= last || typeof k.color !== 'string' || !HEX.test(k.color)) return refusal;
    last = k.hour;
  }
  return [];
}

const GROUND_ALLOWS: SurfaceAffordance[] = ['stand', 'walk', 'sit', 'lie', 'sleep', 'takeoff', 'land'];
const CONTACT_ALLOWS: SurfaceAffordance[] = ['stand', 'sit', 'perch', 'edge-sit', 'takeoff', 'land'];

/**
 * The surfaces a valid manifest yields: the ground (across the authored frame; the stage widens it to what it
 * shows), every perch, and one perch per `sit` or `perch` contact above the ground on a prop, a square of the
 * companion's footprint centred on the contact.
 */
export function manifestSurfaces(m: WorldManifest, footprintM: number): Surface[] {
  const band: [number, number] = [m.depthBand.far, m.depthBand.near];
  const side = m.stage === 'desktop' ? 'wall' : 'exit';
  const out: Surface[] = [{
    id: 'ground', kind: 'ground', source: 'manifest', y: 0, x: [m.extent.x[0], m.extent.x[1]], z: band,
    edges: { xMin: side, xMax: side, zFar: 'wall', zNear: 'wall' }, allows: [...GROUND_ALLOWS],
  }];
  for (const p of m.perches ?? []) out.push({ ...p, source: 'manifest' });
  const half = footprintM / 2;
  for (const prop of m.props ?? []) prop.affordances.forEach((a, i) => {
    if (a.kind !== 'sit' && a.kind !== 'perch') return;
    const [dx, dy, dz] = rotateByYaw(a.contact, prop.facing ?? 0);
    const [x, y, z] = [prop.pos[0] + dx, prop.pos[1] + dy, prop.pos[2] + dz];
    if (y <= 0) return; // a contact on the floor is the ground's
    out.push({
      id: `${prop.id}:${a.kind}:${i}`, kind: 'perch', source: 'manifest', y, x: [x - half, x + half], z: [z - half, z + half],
      edges: { xMin: 'drop', xMax: 'drop', zFar: 'drop', zNear: 'drop' }, allows: [...CONTACT_ALLOWS],
    });
  });
  return out;
}
