/**
 * Pure scene-composition + affordance helpers (no three.js / DOM), unit-testable
 * headlessly. The engine treats a SCENE as a world (.glb + scene.json) + N SEPARATE
 * prop instances (s-prop-system): props are the collidable/interactable objects, the
 * world is the walkable stage. This module owns (a) slot-aware PLACEMENT and (b) the
 * prop AFFORDANCE map the wander director + AutoAI consume.
 */

/** A named placement slot a world's scene.json offers for a prop. Slot-aware
 *  placement drops chosen props here instead of a generic row. */
export interface SceneSlot {
  id: string;
  pos: [number, number, number];
  /** degrees, 0 = +Z. */
  facing?: number;
  /** optional: prop kinds/tags/ids this slot accepts (e.g. ['seat']). Omitted = any. */
  accepts?: string[];
}

export interface PropToPlace {
  id?: string;
  url: string;
  anchors?: Array<{ id?: string; type?: string; pos?: [number, number, number]; facing?: number; clip?: string }>;
  collision?: { solid?: boolean; radius?: number };
  /** prop kinds/tags (from prop.json) used for slot `accepts` matching. */
  tags?: string[];
}

interface PropPlacement {
  id?: string;
  url: string;
  pos: [number, number, number];
  facing: number;
  anchors?: PropToPlace['anchors'];
  collision?: PropToPlace['collision'];
}

/**
 * Compose prop placements for a scene: drop each chosen prop into a world SLOT
 * (honoring optional `accepts` kind/tag/id matching); props with no matching/free
 * slot fall back to a centered row to the avatar's side (the v1 behavior). Pure +
 * deterministic. Graceful: no slots → everything rows, so today's worlds are
 * unchanged until c-world-prop-split authors `propSlots`.
 */
export function composePropPlacements(
  chosen: PropToPlace[],
  slots?: SceneSlot[],
  opts: { rowStart?: number; rowGap?: number; rowZ?: number; rowFacing?: number } = {},
): PropPlacement[] {
  const rowStart = opts.rowStart ?? -1.1;
  const rowGap = opts.rowGap ?? 0.7;
  const rowZ = opts.rowZ ?? 0.2;
  const rowFacing = opts.rowFacing ?? 180;
  const free = [...(slots ?? [])];
  const out: PropPlacement[] = [];
  let rowN = 0;
  for (const p of chosen) {
    const accepts = (s: SceneSlot) =>
      !s.accepts ||
      s.accepts.length === 0 ||
      (p.tags ?? []).some((t) => s.accepts!.includes(t)) ||
      (p.id != null && s.accepts.includes(p.id));
    const idx = free.findIndex(accepts);
    if (idx >= 0) {
      const s = free.splice(idx, 1)[0]!;
      out.push({ id: p.id, url: p.url, pos: s.pos, facing: s.facing ?? 0, anchors: p.anchors, collision: p.collision });
    } else {
      out.push({
        id: p.id,
        url: p.url,
        pos: [rowStart - rowN * rowGap, 0, rowZ],
        facing: rowFacing,
        anchors: p.anchors,
        collision: p.collision,
      });
      rowN++;
    }
  }
  return out;
}

/** What the avatar can DO at a prop — a normalized verb the behaviors reason about. */
export type AffordanceKind = 'sit' | 'use' | 'grab' | 'lean' | 'look';

interface Affordance {
  propId: string;
  kind: AffordanceKind;
  anchorId?: string;
  clip?: string;
  /** Anchor offset LOCAL to the prop (metres) — the engine rotates it by the prop yaw. */
  offset: [number, number, number];
}

const AFFORDANCE_OF: Record<string, AffordanceKind> = {
  sit: 'sit',
  seat: 'sit',
  use: 'use',
  read: 'use',
  work: 'use',
  hold: 'grab',
  grab: 'grab',
  pickup: 'grab',
  lean: 'lean',
  look: 'look',
};

/** Normalize a prop.json anchor `type` to an affordance verb (default 'use'). */
export function classifyAffordance(type?: string): AffordanceKind {
  if (!type) return 'use';
  return AFFORDANCE_OF[type.toLowerCase()] ?? 'use';
}

/**
 * Build the AFFORDANCE map for placed props — what the avatar can DO (sit/use/grab/
 * lean/look) at each, from its interaction anchors. Pure; the renderer wraps this to
 * add world positions, and the wander director + AutoAI utility scheduler consume it
 * to pick a prop + walk to its anchor + play the right clip.
 */
export function extractAffordances(
  props: Array<{ id: string; anchors?: Array<{ id?: string; type?: string; pos?: [number, number, number]; clip?: string }> }>,
): Affordance[] {
  const out: Affordance[] = [];
  for (const p of props) {
    for (const a of p.anchors ?? []) {
      out.push({
        propId: p.id,
        kind: classifyAffordance(a.type),
        anchorId: a.id,
        clip: a.clip,
        offset: a.pos ?? [0, 0, 0],
      });
    }
  }
  return out;
}
