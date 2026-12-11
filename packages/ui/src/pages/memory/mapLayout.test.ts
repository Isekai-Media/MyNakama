/** The map's layout: plain code, no dependency. Each domain gets its own patch of the map and its
 *  notes spiral out from the patch's centre: the same notes always land in the same places. */
import { describe, expect, it } from 'vitest';
import { MAP_SIZE, layoutMap } from './mapLayout.ts';

const nodes = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ path: `n${i}.md`, category: (['people', 'games', 'topics', 'health', 'work', 'log'] as const)[i % 6]! }));

describe('layoutMap', () => {
  it('the same notes land in the same places', () => {
    expect(layoutMap(nodes(30))).toEqual(layoutMap(nodes(30)));
  });

  it('every note sits inside the map', () => {
    for (const p of Object.values(layoutMap(nodes(200)))) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.y).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(MAP_SIZE.width);
      expect(p.y).toBeLessThan(MAP_SIZE.height);
    }
  });

  it('a domain\'s notes sit together, nearer their own patch than any other', () => {
    const at = layoutMap(nodes(120));
    const centre = (cat: number) => {
      const ps = nodes(120).filter((_, i) => i % 6 === cat).map((n) => at[n.path]!);
      return { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length };
    };
    const centres = [0, 1, 2, 3, 4, 5].map(centre);
    nodes(120).forEach((n, i) => {
      const p = at[n.path]!;
      const d = centres.map((c) => Math.hypot(c.x - p.x, c.y - p.y));
      expect(d.indexOf(Math.min(...d))).toBe(i % 6);
    });
  });

  it('readable at 200 notes: no two notes on top of each other', () => {
    const ps = Object.values(layoutMap(nodes(200)));
    let closest = Infinity;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) closest = Math.min(closest, Math.hypot(ps[i]!.x - ps[j]!.x, ps[i]!.y - ps[j]!.y));
    expect(closest).toBeGreaterThanOrEqual(12);
  });
});
