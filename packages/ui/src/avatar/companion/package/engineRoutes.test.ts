// The engine-code routes as data (phase D; the chain gate's 5 code-only routes): transitions that exist only
// in machine.ts, exported in companion/engineRoutes.json for the chain gate (the authoring tool's gate.json `engineCode` shape:
// joins, file, line, rule, basis). Pinned here to the code: each anchor occurs once in machine.ts, at the line the file
// names, and against D3's card the routes expand to the 5 the gate lists.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

const routesUrl = new URL('./engineRoutes.json', import.meta.url);
const machine = readFileSync(new URL('../machine.ts', import.meta.url), 'utf8').split('\n');
const card = new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url);

interface Route { joins: string; file: string; line: number; anchors: string[]; rule: string; basis: string; from?: string | null; clip?: string | null; to?: string | null }

describe('the engine-code routes as data (companion/engineRoutes.json)', () => {
  it('exists, in the gate\'s shape, one entry per route kind', () => {
    expect(existsSync(routesUrl)).toBe(true);
    const doc = JSON.parse(readFileSync(routesUrl, 'utf8')) as { version: number; routes: Route[] };
    expect(doc.version).toBe(1);
    expect(doc.routes.map((r) => r.joins)).toEqual(['base-to-place-loop', 'place-loop-to-takeoff', 'fall']);
    for (const r of doc.routes) {
      expect(r.file).toBe('packages/ui/src/avatar/companion/machine.ts'); // repo-relative, never a workspace path
      expect(r.rule.length).toBeGreaterThan(20);
    }
  });

  it('every anchor occurs once in machine.ts; each route\'s line is its first anchor\'s line (update the file when the code moves)', () => {
    const doc = JSON.parse(readFileSync(routesUrl, 'utf8')) as { routes: Route[] };
    for (const r of doc.routes) {
      const lines = r.anchors.map((a) => {
        const at = machine.flatMap((l, i) => (l.includes(a) ? [i + 1] : []));
        expect(at, `'${a}'`).toHaveLength(1);
        return at[0]!;
      });
      expect(r.line, r.joins).toBe(lines[0]);
    }
  });

  it.skipIf(!existsSync(card))('against D3\'s card, they expand to the gate\'s 5 code-only routes', () => {
    const doc = JSON.parse(readFileSync(routesUrl, 'utf8')) as { routes: Route[] };
    const b = JSON.parse(readFileSync(card, 'utf8')).behaviour;
    // The gate's expandEngineCode (the authoring tool scripts/chain/edges.mjs): a place loop per posture that needs a place.
    const placed = Object.values(b.postures.states as Record<string, { needs?: unknown; loop: string }>).filter((s) => s.needs).map((s) => s.loop);
    const expanded = doc.routes.flatMap((r) => (r.joins === 'base-to-place-loop' || r.joins === 'place-loop-to-takeoff' ? placed.map(() => r) : [r]));
    expect(placed.sort()).toEqual(['edge_sit', 'perch']);
    expect(expanded).toHaveLength(5);
  });
});
