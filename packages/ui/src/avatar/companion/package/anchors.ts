/**
 * Where the engine attaches its own visuals to a companion, as species data (`behaviour.anchors` in the creature card).
 * `bubble`: the bone the thought bubble rides (its head), the crown's offset from that bone in
 * the companion's standing heights (x right, y up, z toward the viewer: world axes, not the bone's), the gap above the
 * crown and the dots bubble's width, both in its on-screen heights. Nothing here names a species: each card names its own.
 */
export interface BubbleAnchor {
  bone: string;
  offset: [number, number, number];
  gap: number;
  width: number;
}

export interface CompanionAnchors { bubble?: BubbleAnchor }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The bubble anchor, read field by field (null when absent), with every problem. */
export function readBubbleAnchor(raw: unknown, at = 'behaviour.anchors.bubble'): { anchor: BubbleAnchor | null; errors: string[] } {
  if (raw === undefined) return { anchor: null, errors: [] };
  if (!isObj(raw)) return { anchor: null, errors: [`${at} must be { bone, offset, gap, width }`] };
  const errors: string[] = [];
  if (typeof raw.bone !== 'string' || !raw.bone.trim()) errors.push(`${at}.bone must name a bone`);
  if (!Array.isArray(raw.offset) || raw.offset.length !== 3 || !raw.offset.every(num)) errors.push(`${at}.offset must be [x, y, z] in standing heights`);
  if (!num(raw.gap) || raw.gap < 0) errors.push(`${at}.gap must be >= 0 (on-screen heights)`);
  if (!num(raw.width) || raw.width <= 0) errors.push(`${at}.width must be > 0 (on-screen heights)`);
  if (errors.length) return { anchor: null, errors };
  return { anchor: { bone: raw.bone as string, offset: raw.offset as [number, number, number], gap: raw.gap as number, width: raw.width as number }, errors: [] };
}

/** Every problem with a `behaviour.anchors` block. */
export function validateAnchors(raw: unknown): string[] {
  if (!isObj(raw)) return ['behaviour.anchors must be an object'];
  const errors: string[] = [];
  for (const k of Object.keys(raw)) if (k !== 'bubble' && k !== 'basis' && !k.endsWith('Basis')) errors.push(`behaviour.anchors.${k} is not an anchor (bubble)`);
  return errors.concat(readBubbleAnchor(raw.bubble).errors);
}
