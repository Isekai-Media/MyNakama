// Out of bounds is a state (STAGE contract): onstage → leaving → offstage → returning → onstage, a turn back from
// leaving, and a resize that strands it (onstage → offstage, returning at once). The return script is drawn from data.
import { describe, it, expect } from 'vitest';
import { canMoveOffstage, type OffstageState } from '../../contracts/stage.ts';
import { seededRandom } from '../../companion/machine.ts';
import { OffstageTracker, type OffstageSpec } from './offstage.ts';

const SPEC: OffstageSpec = { offstageSeconds: [2, 6], returns: { ground: ['walk-in', 'peek-in'], air: ['fly-in'], resize: ['walk-in'] } };
const OPEN = { left: 'open', right: 'open', top: 'open' } as const;
const CLOSED = { left: 'closed', right: 'closed', top: 'closed' } as const;
const RIGHT = { edge: 'right', airborne: false } as const;
const track = (edges: typeof OPEN | typeof CLOSED = OPEN, seed = 1) => {
  const t = new OffstageTracker(SPEC, edges, seededRandom(seed));
  const seen: OffstageState[] = [t.state];
  const step = (dt: number, where: 'inside' | 'crossing' | 'outside', exit = RIGHT as { edge: 'left' | 'right' | 'top'; airborne: boolean }) => {
    const before = t.state;
    const script = t.update(dt, where, where === 'inside' ? null : exit);
    if (t.state !== before) { expect(canMoveOffstage(before, t.state), `${before} → ${t.state}`).toBe(true); seen.push(t.state); }
    return script;
  };
  return { t, seen, step };
};

describe('OffstageTracker', () => {
  it('walks the whole cycle: onstage → leaving → offstage → returning → onstage', () => {
    const { t, seen, step } = track();
    expect(step(0.1, 'inside')).toBeNull();
    step(0.1, 'crossing');
    expect(t.state).toBe('leaving');
    step(0.1, 'outside');
    expect(t.state).toBe('offstage');
    expect(t.exit).toEqual(RIGHT);
    // It stays out for a dwell drawn from offstageSeconds, then the return script starts.
    let script = null, waited = 0;
    while (!script && waited < 10) { script = step(0.1, 'outside'); waited += 0.1; }
    expect(waited).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(waited).toBeLessThanOrEqual(6 + 0.1);
    expect(t.state).toBe('returning');
    expect(script).toMatchObject({ edge: 'right' });
    expect(['walk-in', 'peek-in']).toContain(script!.via);
    step(0.1, 'crossing');
    expect(t.state).toBe('returning');
    step(0.1, 'inside');
    expect(seen).toEqual(['onstage', 'leaving', 'offstage', 'returning', 'onstage']);
  });

  it('a companion that turns back while leaving is onstage again, and never offstage', () => {
    const { seen, step } = track();
    step(0.1, 'crossing');
    step(0.1, 'inside');
    expect(seen).toEqual(['onstage', 'leaving', 'onstage']);
  });

  it('leaving through the air comes back flying; along the ground, walking or peeking', () => {
    const vias = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const { step } = track(OPEN, seed);
      step(0.1, 'outside', { edge: 'top', airborne: true });
      let s = null;
      for (let i = 0; i < 100 && !s; i++) s = step(0.1, 'outside', { edge: 'top', airborne: true });
      expect(s).toMatchObject({ edge: 'top', via: 'fly-in' });
      const g = track(OPEN, seed);
      g.step(0.1, 'outside', { edge: 'left', airborne: false });
      let gs = null;
      for (let i = 0; i < 100 && !gs; i++) gs = g.step(0.1, 'outside', { edge: 'left', airborne: false });
      vias.add(gs!.via);
    }
    expect([...vias].sort()).toEqual(['peek-in', 'walk-in']);
  });

  it('a resize that strands it: onstage → offstage at once, then returning at once, by the resize list', () => {
    const { t } = track();
    const script = t.resized('crossing', RIGHT);
    expect(t.reason).toBe('resize');
    expect(t.state).toBe('returning');
    expect(script).toEqual({ edge: 'right', via: 'walk-in', offstageSeconds: [0, 0] });
    t.update(0.1, 'inside', null);
    expect(t.state).toBe('onstage');
  });

  it('a resize that leaves it inside changes nothing', () => {
    const { t } = track();
    expect(t.resized('inside', null)).toBeNull();
    expect(t.state).toBe('onstage');
  });

  it('never leaves through a closed edge (the engine clamps there); only a resize can strand it', () => {
    const { t, step } = track(CLOSED);
    step(0.1, 'crossing');
    step(0.1, 'outside');
    expect(t.state).toBe('onstage');
    expect(t.resized('outside', RIGHT)).toMatchObject({ via: 'walk-in' });
  });
});
