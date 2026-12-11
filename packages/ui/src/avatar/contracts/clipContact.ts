/**
 * Clip contact (SURFACE.md § Clip contact; additive, approved): where a clip meets a
 * raised surface, declared on its creature card entry exactly as the authoring tool's library/schema/clipContact.mjs defines it.
 * Space: the companion's model space (+Y up, +Z its forward, +X its own left: SURFACE's axes at facing 0), model units,
 * the contact plane y = 0.
 * - `edge` (an edge-sit): the edge line is p . normal = offset; the top is p . normal < offset, the drop beyond; `normal`
 *   points into the drop; `along` is the span the clip takes along the edge (on normal x up).
 * - `footprint` (a perch): the x and z ranges the support needs.
 * `hangs`: the clip's region names allowed below the plane, over the drop only. The engine places it (navigator/placement.ts).
 */
import type { Vec3 } from './space.ts';

export const CLIP_CONTACT_PIN = {
  kinds: { edge: ['edge-sit'], footprint: ['perch'] },
  edgeFields: ['normal', 'offset', 'along'],
  footprintFields: ['x', 'z'],
  common: ['kind', 'affordance', 'hangs', 'basis'],
  space: 'companion model space: +Y up, +Z its forward, +X its own left; model units; the contact plane is y = 0',
} as const;

export type ClipContact =
  | { kind: 'edge'; affordance: 'edge-sit'; normal: Vec3; offset: number; along: [number, number]; hangs: string[]; basis: string }
  | { kind: 'footprint'; affordance: 'perch'; x: [number, number]; z: [number, number]; hangs: string[]; basis: string };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const range = (r: unknown): r is [number, number] => Array.isArray(r) && r.length === 2 && r.every(finite) && (r as number[])[0]! < (r as number[])[1]!;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every problem with a contact declaration (the authoring tool's rules; the engine takes the region names as given). */
export function validateClipContact(raw: unknown): string[] {
  if (!isObj(raw)) return ['contact must be an object'];
  const errors: string[] = [];
  const kinds = CLIP_CONTACT_PIN.kinds as Record<string, readonly string[]>;
  const allowed = typeof raw.kind === 'string' ? kinds[raw.kind] : undefined;
  if (!allowed) errors.push(`contact kind must be ${Object.keys(kinds).join(' or ')} (is ${String(raw.kind)})`);
  else if (!allowed.includes(raw.affordance as string)) errors.push(`contact affordance must be ${allowed.join(' or ')} for a ${String(raw.kind)}`);
  if (raw.kind === 'edge') {
    const n = raw.normal as number[];
    if (!(Array.isArray(n) && n.length === 3 && n.every(finite) && n[1] === 0 && Math.abs(Math.hypot(n[0]!, n[2]!) - 1) < 1e-9)) errors.push('contact normal must be a unit horizontal vector [x, 0, z]');
    if (!finite(raw.offset)) errors.push('contact offset must be a number (model units)');
    if (!range(raw.along)) errors.push('contact along must be [min, max], min < max');
  } else if (raw.kind === 'footprint') {
    if (!range(raw.x)) errors.push('contact x must be [min, max], min < max');
    if (!range(raw.z)) errors.push('contact z must be [min, max], min < max');
  }
  const h = raw.hangs;
  if (!Array.isArray(h) || !h.every((r) => typeof r === 'string' && r.length > 0) || new Set(h).size !== h.length) errors.push('contact hangs must list distinct region names');
  if (typeof raw.basis !== 'string' || !raw.basis.trim()) errors.push('contact basis must be stated');
  return errors;
}

/** The edge's own direction, normal x up: the axis `along` is measured on. */
export function alongEdge([nx, , nz]: Vec3): Vec3 {
  return [-nz, 0, nx];
}
