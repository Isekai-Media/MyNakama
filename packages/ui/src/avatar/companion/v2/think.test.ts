// The thinking beat (the body keeps time with the voice, slice A): an additive layer on the fox while the brain
// composes, its delay, its ease in and its ease out at the first sound; the engine's entries the stage calls
// (`setThinking`, `clipSeconds`, `variantsOf`, `underWay`, `cutToBase`). A `cycle.think` clip plays only on a
// body idle on its base, and is handed back to base when the beat ends.
import { describe, expect, it } from 'vitest';
import { V2Engine } from './engine.ts';
import { foxClips, foxSkeleton } from './testkit.ts';
import { THINK_CEILING_S, THINK_DELAY_S, THINK_IN_S, THINK_OUT_S } from './think.ts';
import { seededRandom } from '../machine.ts';
import type { CompanionManifest } from '@nakama/contracts/companion';

const FPS = 60, DT = 1 / FPS;
/** The shipped fox without its own `cycle.think` and idle mix (package 1.1.0 carries both): the beat alone, unless a test
 *  edits a list in. The shipped list itself is pinned once, below. */
const bare = (m: CompanionManifest): CompanionManifest => { const { think: _think, idles: _idles, ...cycle } = m.cycle; return { ...m, cycle }; };
const fox = async (edit?: (m: CompanionManifest) => CompanionManifest, shipped = false) => {
  const { man, clips } = await foxClips();
  const base = shipped ? man : bare(man);
  const e = new V2Engine(edit ? edit(base) : base, clips, await foxSkeleton(), { random: seededRandom(5) });
  e.hold(true); // standing in its base, its life waiting
  return e;
};
const run = (e: V2Engine, s: number, each?: (t: number) => void) => { for (let f = 0; f < Math.round(s * FPS); f++) { e.update(DT); each?.(f * DT); } };
const headQ = (e: V2Engine) => e.pose.bones['Head']!.quaternion.clone();

describe('the thinking beat (an additive layer)', () => {
  it('nothing before the delay; full after the ease in; under 0.1 within THINK_OUT_S of the first sound', async () => {
    const e = await fox();
    e.setThinking(true);
    run(e, THINK_DELAY_S - 2 * DT);
    expect(e.think.weight).toBe(0);
    run(e, 2 * DT + THINK_IN_S + DT);
    expect(e.think.weight).toBe(1);
    e.setThinking(false); // the first sound
    run(e, THINK_OUT_S);
    expect(e.think.weight).toBeLessThan(0.1);
  });

  it('a fast reply (0.3 s in flight) never shows it', async () => {
    const e = await fox();
    let most = 0;
    e.setThinking(true);
    run(e, 0.3, () => { most = Math.max(most, e.think.weight); });
    e.setThinking(false);
    run(e, 0.5, () => { most = Math.max(most, e.think.weight); });
    expect(most).toBe(0);
  });

  it('it turns the head on top of the clip, and leaves the head as the clip put it once it is out', async () => {
    const a = await fox(), b = await fox();
    a.setThinking(true);
    run(a, 1); run(b, 1);
    expect(headQ(a).angleTo(headQ(b))).toBeGreaterThan(0.05); // radians: the tilt and the look up and aside
    a.setThinking(false);
    run(a, 0.3); run(b, 0.3);
    expect(headQ(a).angleTo(headQ(b))).toBeLessThan(1e-3);
  });

  it('setThinking(false) on its own: the beat eases out, thinking reads false, and an off with none on changes nothing', async () => {
    const e = await fox();
    e.setThinking(false);
    run(e, DT);
    expect(e.thinking).toBe(false);
    expect(e.think.weight).toBe(0);
    e.setThinking(true);
    run(e, THINK_DELAY_S + THINK_IN_S + DT);
    expect(e.think.weight).toBe(1);
    e.setThinking(false);
    expect(e.thinking).toBe(false);
    run(e, THINK_OUT_S + DT);
    expect(e.think.weight).toBe(0);
  });

  it('a dead-man stop: an on with no off turns itself off past THINK_CEILING_S', async () => {
    const e = await fox();
    e.setThinking(true);
    run(e, THINK_CEILING_S - 1);
    expect(e.think.weight).toBe(1); // still thinking just under the ceiling
    run(e, 1 + THINK_OUT_S + 2 * DT);
    expect(e.think.weight).toBeLessThan(0.1);
    expect(e.thinking).toBe(false);
  });

  it('the same state twice changes nothing (the delay is not restarted by a repeat on)', async () => {
    const e = await fox();
    e.setThinking(true);
    run(e, THINK_DELAY_S + THINK_IN_S + DT);
    e.setThinking(true);
    run(e, DT);
    expect(e.think.weight).toBe(1);
    expect(e.thinking).toBe(true);
  });
});

describe('cycle.think: a thinking clip on a body idle on its base', () => {
  const withThink = (m: CompanionManifest): CompanionManifest => ({ ...m, cycle: { ...m.cycle, think: ['head_tilt', 'look'] } });

  it('plays once the beat shows, and is handed back to base at the first sound', async () => {
    const e = await fox(withThink);
    e.setThinking(true);
    const seen = new Set<string>();
    run(e, THINK_DELAY_S + 0.3, () => seen.add(e.state.clip));
    expect(seen.has('head_tilt')).toBe(true);
    e.setThinking(false);
    run(e, 0.1);
    expect(e.state.queue).toEqual([]);
    expect(e.state.place).toBe('stand');
  });

  it('the dead-man stop hands the clip back too (a thinking clip that loops, no off)', async () => {
    const e = await fox((m) => ({ ...m, cycle: { ...m.cycle, think: ['dance'] } }));
    e.setThinking(true);
    run(e, THINK_DELAY_S + 1);
    expect(e.state.clip).toBe('dance');
    run(e, THINK_CEILING_S);
    expect(e.thinking).toBe(false);
    run(e, 1);
    expect(e.state.clip).toBe('stand');
  });

  it('never on a body that is walking', async () => {
    const e = await fox(withThink);
    e.goTo({ x: 3, z: 0 });
    run(e, 0.2);
    e.setThinking(true);
    const seen = new Set<string>();
    run(e, 1.5, () => seen.add(e.state.clip));
    expect(seen.has('head_tilt')).toBe(false);
  });

  it('the shipped fox`s own list (package 1.1.0): a body idle on its base plays one of its thinking clips', async () => {
    const { man } = await foxClips();
    expect(man.cycle.think?.length).toBeGreaterThan(0);
    const e = await fox(undefined, true);
    e.setThinking(true);
    const seen = new Set<string>();
    run(e, THINK_DELAY_S + 0.3, () => seen.add(e.state.clip));
    expect([...seen].some((c) => man.cycle.think!.includes(c))).toBe(true);
  });

  it('without the list no clip plays: the layer alone', async () => {
    const e = await fox();
    e.setThinking(true);
    const seen = new Set<string>();
    run(e, 2, () => seen.add(e.state.clip));
    expect([...seen]).toEqual(['stand']);
  });
});

describe('the window\'s reads', () => {
  it('clipSeconds is one play of the clip; variantsOf is the list or the clip alone', async () => {
    const { clips } = await foxClips();
    const e = await fox((m) => ({ ...m, clips: m.clips.map((c) => (c.name === 'shake' ? { ...c, variants: ['shake', 'tail_wag'] } : c)) }));
    const flip = clips.get('backflip')!.duration;
    expect(e.clipSeconds('backflip')).toBeCloseTo(flip, 2);
    expect(e.clipSeconds('nope')).toBeNull();
    expect(e.variantsOf('shake')).toEqual(['shake', 'tail_wag']);
    expect(e.variantsOf('backflip')).toEqual(['backflip']);
    expect(e.variantsOf('nope')).toEqual([]);
  });

  it('underWay: null on a loop; the one-shot name and what is left, shrinking as it plays; grounded on the ground', async () => {
    const e = await fox();
    expect(e.underWay()).toBeNull(); // a loop
    expect(e.play('shake').ok).toBe(true);
    run(e, 0.5);
    const w = e.underWay()!;
    expect(w.name).toBe('shake');
    expect(w.left).toBeGreaterThan(0.2);
    expect(w.left).toBeLessThan(0.6);
    expect(w.airborne).toBe(false);
    run(e, 0.1);
    expect(e.underWay()!.left).toBeCloseTo(w.left - 0.1, 2);
  });

  it('cutToBase: gives way to the base now and empties the queue; false with nothing under way', async () => {
    const e = await fox();
    expect(e.cutToBase()).toBe(false); // standing in its loop
    expect(e.play('shake').ok).toBe(true);
    run(e, 0.3);
    expect(e.cutToBase()).toBe(true);
    expect(e.state.clip).toBe('stand');
    expect(e.state.queue).toEqual([]);
    expect(e.underWay()).toBeNull();
    expect(e.cutToBase()).toBe(false);
  });

  it('underWay sees a flip off the ground', async () => {
    const e = await fox();
    e.play('backflip');
    let air = false;
    run(e, 1, () => { air ||= !!e.underWay()?.airborne; });
    expect(air).toBe(true);
  });
});

