// Situated postures: edge_sit and perch are postures as data that need a place (`needs`: an edge to sit
// on, a top to perch on). The life never draws them by itself; the engine enters them where the place allows: by their
// edges from standing, or (a perch-only top, landed on from the air) straight into the rest loop.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion, validateBehaviour, type CompanionData } from './behaviour.ts';
import { CompanionMachine, seededRandom, type Play } from './machine.ts';
import { resolvePostures } from './postures.ts';

const card = JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));
const D3: CompanionData = readCompanion(card).data!;
const HELD = new Map<string, number>(Object.entries({
  stand_idle: 8, curious_tilt: 4, look_around: 8, stretch_yawn: 4, sit_idle: 8, lie_idle: 8, stand_to_sit: 5.5, stand_to_lie: 6.4,
  tail_flick: 4, walk_forward: 0.667, wing_settle: 4, sit_to_lie: 4, lie_to_sit: 4, sit_to_stand: 4, lie_to_sleep: 8, sleep: 12,
  sleep_to_lie: 4, lie_to_stand: 4, react_chirp: 4, react_attention: 4,
  edge_sit: 8, stand_to_edge_sit: 4, edge_sit_to_stand: 4, perch: 8, stand_to_perch: 4, perch_to_stand: 4,
  hover: 4, stand_to_hover: 2, hover_to_stand: 4, hover_to_fly: 3, fly_to_hover: 3, fly_forward: 4,
}));
const run = (m: CompanionMachine, seconds: number, each: (p: Play[]) => void = () => undefined) => { for (let t = 0; t < seconds; t += 1 / 30) each(m.step(1 / 30)); };

describe('edge_sit and perch as postures (D3\'s card)', () => {
  it('both resolve with the place they need, by their four edges', () => {
    const { postures, notes } = resolvePostures(D3, HELD);
    expect(postures!.states.get('edge_sit')).toMatchObject({ loop: 'edge_sit', needs: 'edge-sit' });
    expect(postures!.states.get('perch')).toMatchObject({ loop: 'perch', needs: 'perch' });
    expect(postures!.edges.map((e) => e.clip)).toEqual(expect.arrayContaining(['stand_to_edge_sit', 'edge_sit_to_stand', 'stand_to_perch', 'perch_to_stand']));
    expect(notes.join()).not.toMatch(/edge_sit|perch/);
  });
  it('an edge whose clip is not held is off, with a note (the resolver keeps its rule)', () => {
    const held = new Map(HELD); held.delete('stand_to_perch');
    const { postures, notes } = resolvePostures(D3, held);
    expect(notes.join()).toMatch(/stand_to_perch/);
    expect(postures!.states.has('perch')).toBe(false);
  });
  it('the life never draws them: a long free life stays off the ledge postures', () => {
    const m = new CompanionMachine(D3, HELD, seededRandom(4), { lift: 0.52 });
    m.start();
    const postures = new Set<string>();
    run(m, 3600, () => postures.add(m.state.posture));
    expect(postures.has('sit')).toBe(true);
    expect(postures.has('edge_sit')).toBe(false);
    expect(postures.has('perch')).toBe(false);
  });
  it('directed: stand → edge_sit by its edge, and back up by edge_sit_to_stand when the dwell is up', () => {
    const m = new CompanionMachine(D3, HELD, seededRandom(4), { lift: 0.52 });
    m.start();
    m.direct({ kind: 'posture', to: 'edge_sit' });
    const clips: string[] = [];
    run(m, 200, (p) => clips.push(...p.map((x) => x.clip)));
    expect(clips.indexOf('stand_to_edge_sit')).toBeGreaterThanOrEqual(0);
    expect(clips.indexOf('edge_sit')).toBeGreaterThan(clips.indexOf('stand_to_edge_sit'));
    expect(clips.indexOf('edge_sit_to_stand')).toBeGreaterThan(clips.indexOf('edge_sit'));
  });
  it('settle (a perch-only top, landed on from the air): straight into the perch loop, no stand edge', () => {
    const m = new CompanionMachine(D3, HELD, seededRandom(4), { lift: 0.52 });
    m.setLife(false);
    m.start();
    m.direct({ kind: 'settle', posture: 'perch' });
    const clips: string[] = [];
    run(m, 20, (p) => clips.push(...p.map((x) => x.clip)));
    expect(m.state.posture).toBe('perch');
    expect(clips).toContain('perch');
    expect(clips).not.toContain('stand_to_perch');
  });
});

describe('perched on a top too small to stand on (settled from a landing)', () => {
  const WIDE = { walk: { x: [-4.6, 4.6] as [number, number], z: [-0.25, 0.25] as [number, number] }, flight: { bounds: { x: [-4.5, 4.5] as [number, number], y: [0.3, 1.6] as [number, number], z: [-0.25, 0.25] as [number, number] }, landBounds: { x: [-4.5, 4.5] as [number, number], z: [-0.25, 0.25] as [number, number] } } };
  const perched = () => {
    const m = new CompanionMachine(D3, HELD, seededRandom(4), { lift: 0.52 });
    m.setBounds(WIDE);
    m.setLife(false);
    m.start();
    m.direct({ kind: 'settle', posture: 'perch' });
    run(m, 20);
    m.setLife(true);
    return m;
  };
  it('it stays perched: the life never stands it up there, and an alert does not either', () => {
    const m = perched();
    const clips: string[] = [];
    run(m, 600, (p) => clips.push(...p.map((x) => x.clip)));
    expect(m.state.posture).toBe('perch');
    expect(clips).not.toContain('perch_to_stand');
    expect(m.interrupt('follow').outcome).toBe('ignored');
  });
  it('it leaves by air: a flight takes off straight from the perch, never standing first', () => {
    const m = perched();
    m.direct({ kind: 'flyTo', x: 2, z: 0, cruise: 0.4, land: 0 });
    const clips: string[] = [];
    run(m, 60, (p) => clips.push(...p.map((x) => x.clip)));
    expect(clips[0]).toBe('stand_to_hover');
    expect(clips).not.toContain('perch_to_stand');
  });
});

describe('the data rules', () => {
  const spec = card.behaviour;
  it('needs names a place; a posture that needs one is never in a draw', () => {
    const bad = structuredClone(spec);
    bad.postures.states.perch.needs = 'roof';
    expect(validateBehaviour(bad).join()).toMatch(/needs/);
    const drawn = structuredClone(spec);
    drawn.postures.states.stand.next.perch = 1;
    expect(validateBehaviour(drawn).join()).toMatch(/perch.*needs a place/);
  });
});
