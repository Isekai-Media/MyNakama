// The body keeps time with the voice (slice A): a clip's `variants` (the move's small variations, played in turn while a
// reply's voice speaks) and `cycle.think` (thinking beats) are optional; present, each name must be a clip of the
// manifest, saying where; absent, they stay absent (the fox carries neither; the alert dances of D3 carry variants).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readManifest } from './manifestV2.ts';

const DIR = new URL('../fixtures/ground-quadruped/', import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the tests bend the raw JSON on purpose
const fox = (): Record<string, any> => JSON.parse(readFileSync(new URL('darkfox/companion.json', DIR), 'utf8'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const clipOf = (m: Record<string, any>, name: string) => m.clips.find((c: { name: string }) => c.name === name);

describe('clips[].variants and cycle.think (optional)', () => {
  it('absent: the shipped fox reads with neither', () => {
    const r = readManifest(fox());
    expect(r.reasons).toEqual([]);
    expect(r.value!.clips.some((c) => 'variants' in c)).toBe(false);
    expect(r.value!.cycle).not.toHaveProperty('think');
  });
  it('present: kept as written', () => {
    const m = fox();
    clipOf(m, 'shake').variants = ['shake', 'tail_wag', 'head_tilt'];
    m.cycle.think = ['head_tilt', 'look'];
    const r = readManifest(m);
    expect(r.reasons).toEqual([]);
    expect(r.value!.clips.find((c) => c.name === 'shake')!.variants).toEqual(['shake', 'tail_wag', 'head_tilt']);
    expect(r.value!.cycle.think).toEqual(['head_tilt', 'look']);
  });
  it('a name that is no clip is refused, saying where; a wrong shape is refused', () => {
    const m = fox();
    clipOf(m, 'shake').variants = ['shake', 'moonwalk'];
    m.cycle.think = ['ponder'];
    const r = readManifest(m);
    expect(r.value).toBeNull();
    expect(r.reasons.join('\n')).toMatch(/clip 'shake'\.variants.*moonwalk/);
    expect(r.reasons.join('\n')).toMatch(/cycle\.think.*ponder/);
    const bad = fox();
    clipOf(bad, 'shake').variants = 'tail_wag';
    expect(readManifest(bad).value).toBeNull();
    const bad2 = fox();
    bad2.cycle.think = [3];
    expect(readManifest(bad2).value).toBeNull();
  });
});

// The old ruling ("the shipped manifests stay without variants") is superseded by the alert dances (manifest-moods,
// Several dances per alert kind, picked from the kind's `variants`; D3 1.1.3 "each clip's
// variants is its kind's list"). What holds for every installed manifest now: it reads clean (the reader refuses a
// variants or cycle.think name that is no clip), and an alert reaction's variants list holds that reaction itself.
const COMPANIONS = new URL('../../../../../../library/companions/', import.meta.url);
/** Every installed v2 companion on disk (`<class>/<id>/companion.json`), so a future import is checked too. */
const INSTALLED = readdirSync(COMPANIONS, { withFileTypes: true }).filter((c) => c.isDirectory())
  .flatMap((c) => readdirSync(new URL(`${c.name}/`, COMPANIONS), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${c.name}/${d.name}`))
  .filter((dir) => existsSync(new URL(`${dir}/companion.json`, COMPANIONS)));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const installed = (dir: string): Record<string, any> => JSON.parse(readFileSync(new URL(`${dir}/companion.json`, COMPANIONS), 'utf8'));
const names = (v: unknown): string[] => (v == null ? [] : Array.isArray(v) ? v : [v as string]);
/** The alert reactions (ground and air) that carry a `variants` list, with that list. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const reactionVariants = (m: Record<string, any>): Array<[string, string[]]> => {
  const reacts = new Set([...Object.values(m.alerts.reactions ?? {}), ...Object.values(m.alerts.air ?? {})].flatMap(names));
  return m.clips.filter((c: { name: string; variants?: string[] }) => reacts.has(c.name) && c.variants).map((c: { name: string; variants: string[] }) => [c.name, c.variants]);
};

describe('the installed manifests: each reads clean, and an alert reaction\'s variants hold the reaction itself', () => {
  it('the list is the folders on disk, and holds the two V1 companions, the dragon and the fox', () => {
    expect(INSTALLED).toEqual(expect.arrayContaining(['ground-quadruped/fox', 'winged-quadruped/dragon']));
  });
  it.each(INSTALLED)('%s in library/', (dir) => {
    const raw = installed(dir), r = readManifest(raw);
    expect(r.reasons).toEqual([]);
    for (const [name, list] of reactionVariants(raw)) expect(list, name).toContain(name);
  });
  it('the dancing bodies use the road: both carry reaction variants, each holding itself', () => {
    for (const dir of ['ground-quadruped/fox', 'winged-quadruped/dragon']) {
      const rows = reactionVariants(installed(dir));
      expect(rows.length, dir).toBeGreaterThan(0);
      for (const [name, list] of rows) expect(list, `${dir} ${name}`).toContain(name);
    }
  });
  it('absent stays absent: the shipped Fox with its variants and its cycle.think taken out reads with neither', () => {
    // Package 1.1.0 carries both, so the absent case is the shipped manifest with them removed (swap part 2).
    const full = installed('ground-quadruped/fox');
    const { think: _think, ...cycle } = full.cycle;
    const raw = { ...full, cycle, clips: full.clips.map(({ variants: _v, ...c }: Record<string, unknown>) => c) }, r = readManifest(raw);
    expect(r.reasons).toEqual([]);
    expect(r.value!.clips.some((c) => 'variants' in c)).toBe(false);
    expect(r.value!.cycle).not.toHaveProperty('think');
  });
});
