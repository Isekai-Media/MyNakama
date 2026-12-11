/**
 * The director's roads (`kit.js` ROADS and route()): the loops are the places; a transition clip (from → to) or a
 * declared blend pair (both ways) is a road between two of them. route() is the shortest road, as the clips to play
 * in order: a transition's own clip, or for a blend pair the loop it leads to. [] when already there; null when no
 * road reaches it. Pure data, no three.js.
 */
import type { CompanionManifest } from '@nakama/contracts/companion';

interface Road { to: string; clip: string | null }
export type Roads = ReadonlyMap<string, readonly Road[]>;

export function buildRoads(man: Pick<CompanionManifest, 'clips' | 'transitions'>): Roads {
  const roads = new Map<string, Road[]>();
  const road = (a: string, b: string, clip: string | null) => { const r = roads.get(a); if (r) r.push({ to: b, clip }); else roads.set(a, [{ to: b, clip }]); };
  for (const m of man.clips) if (m.kind === 'transition' && m.from && m.to) road(m.from, m.to, m.name);
  for (const [a, b] of man.transitions.blend) { road(a, b, null); road(b, a, null); }
  return roads;
}

export function route(roads: Roads, from: string, to: string): string[] | null {
  if (from === to) return [];
  const seen = new Set([from]), q: [string, string[]][] = [[from, []]];
  for (let i = 0; i < q.length; i++) {
    const [at, path] = q[i]!;
    for (const r of roads.get(at) ?? []) {
      if (seen.has(r.to)) continue;
      const p = [...path, r.clip ?? r.to];
      if (r.to === to) return p;
      seen.add(r.to);
      q.push([r.to, p]);
    }
  }
  return null;
}
