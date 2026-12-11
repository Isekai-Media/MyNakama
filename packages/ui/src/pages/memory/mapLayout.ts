/**
 * Where each note sits on the Memories map, in plain code (no layout library): each domain gets one
 * patch of a 3 × 2 grid, and its notes spiral out from the patch's centre on a sunflower spiral, which
 * spaces points evenly at any count. Deterministic: the same notes always land in the same places.
 */
import { MEMORY_CATEGORIES, type MemoryCategory } from '@nakama/contracts/memory';

export const MAP_SIZE = { width: 960, height: 640 } as const;
const COLUMNS = 3;
const ROWS = 2;
/** Space between neighbours on the spiral, at most; a crowded patch packs tighter to stay inside it. */
const SPACING = 15;
const PATCH_MARGIN = 18;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

interface MapPoint {
  x: number;
  y: number;
}

/** The centre of a domain's patch (its label sits above the spiral). */
export function patchCentre(category: MemoryCategory): MapPoint {
  const i = MEMORY_CATEGORIES.indexOf(category);
  const w = MAP_SIZE.width / COLUMNS;
  const h = MAP_SIZE.height / ROWS;
  return { x: w * (i % COLUMNS) + w / 2, y: h * Math.floor(i / COLUMNS) + h / 2 };
}

export function layoutMap(nodes: readonly { path: string; category: MemoryCategory }[]): Record<string, MapPoint> {
  const radius = Math.min(MAP_SIZE.width / COLUMNS, MAP_SIZE.height / ROWS) / 2 - PATCH_MARGIN;
  const out: Record<string, MapPoint> = {};
  for (const category of MEMORY_CATEGORIES) {
    const inside = nodes.filter((n) => n.category === category).map((n) => n.path).sort();
    if (!inside.length) continue;
    const step = Math.min(SPACING, radius / Math.sqrt(inside.length + 0.5));
    const c = patchCentre(category);
    inside.forEach((path, k) => {
      const r = step * Math.sqrt(k + 0.5);
      const a = k * GOLDEN_ANGLE;
      out[path] = { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
    });
  }
  return out;
}
