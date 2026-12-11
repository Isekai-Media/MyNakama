/**
 * The SURFACE contract (docs/engine/contracts/SURFACE.md): a flat, horizontal top face the companion may stand on,
 * its four edges with their outward normals, and what it allows. Filled by a world's manifest, by the OBS presenter
 * (the ground only) and later by the desktop presenter (the taskbar, window top edges).
 */
import { isObj, named, finite, oneOf, isRange } from './check.ts';
import type { Vec3 } from './space.ts';
import { CLIP_CONTACT_PIN } from './clipContact.ts';

export const SURFACE_PIN = {
  contract: 'surface',
  version: 1,
  kinds: ['ground', 'ledge', 'perch'],
  sources: ['stage', 'manifest', 'taskbar', 'window'],
  sides: ['xMin', 'xMax', 'zFar', 'zNear'],
  edgeKinds: ['drop', 'wall', 'exit'],
  affordances: ['stand', 'walk', 'sit', 'lie', 'sleep', 'perch', 'edge-sit', 'takeoff', 'land'],
  normals: { xMin: [-1, 0, 0], xMax: [1, 0, 0], zFar: [0, 0, -1], zNear: [0, 0, 1] },
  walkMinBodyLengths: 2,
  /** Additive (2026-10-16): the clip contact a creature card's clip entry may carry (clipContact.ts). */
  clipContact: CLIP_CONTACT_PIN,
} as const;

type SurfaceKind = (typeof SURFACE_PIN.kinds)[number];
type SurfaceSource = (typeof SURFACE_PIN.sources)[number];
export type SurfaceSide = (typeof SURFACE_PIN.sides)[number];
export type EdgeKind = (typeof SURFACE_PIN.edgeKinds)[number];
export type SurfaceAffordance = (typeof SURFACE_PIN.affordances)[number];

export interface Surface {
  id: string;
  kind: SurfaceKind;
  source: SurfaceSource;
  /** Height of the top face, metres (the ground is 0). */
  y: number;
  x: [number, number];
  z: [number, number];
  edges: Record<SurfaceSide, EdgeKind>;
  /** What the companion may do here: a permission; the engine still drops what the companion does not fit. */
  allows: SurfaceAffordance[];
}

/** Each side's outward, horizontal unit normal. */
export const EDGE_NORMALS: Readonly<Record<SurfaceSide, Readonly<Vec3>>> = SURFACE_PIN.normals;

const GROUND_REFUSES: readonly SurfaceAffordance[] = ['perch', 'edge-sit'];

/** Schema and rule check of one surface. Returns every error. */
export function validateSurface(raw: unknown): string[] {
  if (!isObj(raw)) return ['surface must be an object'];
  const at = named(raw.id) ? `surface ${raw.id}` : 'surface';
  const errors: string[] = [];
  if (!named(raw.id)) errors.push('surface.id must be a name');
  const kind = oneOf(SURFACE_PIN.kinds, raw.kind) ? raw.kind : undefined;
  if (!kind) errors.push(`${at}: kind must be one of ${SURFACE_PIN.kinds.join(', ')}`);
  if (!oneOf(SURFACE_PIN.sources, raw.source)) errors.push(`${at}: source must be one of ${SURFACE_PIN.sources.join(', ')}`);
  if (!finite(raw.y)) errors.push(`${at}: y must be metres`);
  else if (kind === 'ground' && raw.y !== 0) errors.push(`${at}: the ground is at y = 0`);
  else if (kind && kind !== 'ground' && raw.y <= 0) errors.push(`${at}: a ${kind} must sit above the ground (y > 0)`);
  if (!isRange(raw.x)) errors.push(`${at}: x must be [min, max] metres`);
  if (!isRange(raw.z)) errors.push(`${at}: z must be [min, max] metres`);

  const edges: Partial<Record<SurfaceSide, EdgeKind>> = {};
  if (!isObj(raw.edges)) errors.push(`${at}: edges must name a kind for ${SURFACE_PIN.sides.join(', ')}`);
  else for (const side of SURFACE_PIN.sides) {
    const e = raw.edges[side];
    if (!oneOf(SURFACE_PIN.edgeKinds, e)) errors.push(`${at}: edges.${side} must be one of ${SURFACE_PIN.edgeKinds.join(', ')}`);
    else edges[side] = e;
  }
  for (const side of SURFACE_PIN.sides) {
    if (edges[side] !== 'exit') continue;
    if (kind !== 'ground') errors.push(`${at}: only the ground may exit the stage (edges.${side})`);
    else if (side !== 'xMin' && side !== 'xMax') errors.push(`${at}: the ground exits only through its sides, not edges.${side}`);
  }
  if (kind === 'ground' && Object.values(edges).includes('drop')) errors.push(`${at}: the ground has no drop edge`);

  if (!Array.isArray(raw.allows)) errors.push(`${at}: allows must be a list`);
  else {
    const allows = raw.allows as unknown[];
    for (const a of allows) if (!oneOf(SURFACE_PIN.affordances, a)) errors.push(`${at}: allows has unknown ${String(a)}`);
    if (kind === 'ground') for (const a of GROUND_REFUSES) if (allows.includes(a)) errors.push(`${at}: the ground never allows ${a}`);
    if (kind === 'perch' && allows.includes('walk')) errors.push(`${at}: a perch is too short to walk`);
    if (allows.includes('edge-sit') && !Object.values(edges).includes('drop')) errors.push(`${at}: edge-sit needs at least one drop edge`);
  }
  return errors;
}

/** A stage's whole surface list: exactly one ground, unique ids, each surface legal. */
export function validateSurfaceSet(raw: unknown): string[] {
  if (!Array.isArray(raw)) return ['surfaces must be a list'];
  const errors = raw.flatMap(validateSurface);
  const grounds = raw.filter((s) => isObj(s) && s.kind === 'ground').length;
  if (grounds !== 1) errors.push(`surfaces must hold exactly one ground (found ${grounds})`);
  const seen = new Set<string>();
  for (const s of raw) if (isObj(s) && named(s.id)) {
    if (seen.has(s.id)) errors.push(`surfaces list ${s.id} twice`);
    seen.add(s.id);
  }
  return errors;
}
