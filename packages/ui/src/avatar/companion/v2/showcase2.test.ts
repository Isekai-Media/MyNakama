// Showcase 2 on a real v2 body (the fox, headless): about a minute of Hyper highlights, an
// alert still cuts in, then back to the energy it left. A new energy or a told move ends it. Each energy's day ends
// into a fresh one, never the same day again. Simulated time: the engine's own update at 30 frames a second.
import { describe, expect, it } from 'vitest';
import { V2Engine, SHOWCASE_MAX_S } from './engine.ts';
import { foxClips, foxSkeleton } from './testkit.ts';
import { seededRandom } from '../machine.ts';
import { BaseSet } from './baseSet.ts';

const DT = 1 / 30;
const fox = async () => { const { man, clips } = await foxClips(); return new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(11), springs: false, patches: false }); };
const names = (e: V2Engine) => e.body.steps.map((s) => s[0]);
const run = (e: V2Engine, seconds: number, until: () => boolean = () => false) => { for (let t = 0; t < seconds && !until(); t += DT) e.update(DT); };

describe('Showcase 2 on the v2 engine', () => {
  it('plays the Hyper set\'s highlights, an alert cuts in, then the energy it left comes back', async () => {
    const e = await fox(), B = new BaseSet(e.man);
    e.setEnergy('lively', 'ground');
    run(e, 3);
    expect(e.showcase()).toBe(true);
    expect(e.showing).toBe(true);
    for (const n of names(e)) expect(n === e.man.base || B.card.get(n)!.set === 'hyper', n).toBe(true);
    run(e, 4);
    const a = e.alert('follow');
    expect(['playing', 'queued']).toContain(a.outcome);
    run(e, 10, () => !e.state.reacting);
    expect(e.showing, 'the show goes on after the alert').toBe(true);
    run(e, SHOWCASE_MAX_S + 5, () => !e.showing);
    expect(e.showing).toBe(false);
    expect(e.energy).toBe('lively');
    expect(names(e).some((n) => B.paceOf(n) !== null), 'a Lively day again: it travels').toBe(true);
    expect(names(e).some((n) => B.card.get(n)!.set === 'lively')).toBe(true);
  });

  it('a new energy ends the show and is the one it goes back to; a told move ends it too', async () => {
    const e = await fox();
    e.setEnergy('hyper', 'everywhere');
    expect(e.showcase()).toBe(true);
    e.setEnergy('calm');
    expect(e.showing).toBe(false);
    expect(e.energy).toBe('calm');
    expect(names(e).some((n) => n === 'walk' || n === 'walk_sniff')).toBe(true);
    expect(e.showcase()).toBe(true);
    expect(e.play('sit').ok).toBe(true);
    expect(e.showing).toBe(false);
    e.hold(false);
    expect(names(e).some((n) => n === 'walk' || n === 'walk_sniff'), 'the life that comes back is Calm\'s').toBe(true);
  });

  it('an energy\'s day ends into a fresh one (never the same day again); the authored day replays', async () => {
    const e = await fox();
    expect(e.body.refill!()).toBeNull(); // no energy set yet: the authored day plays again
    e.setEnergy('hyper', 'ground');
    const first = names(e).join();
    const next = e.body.refill!();
    expect(next?.length).toBeGreaterThan(0);
    expect(next!.map((s) => s[0]).join()).not.toBe(first);
  });

  it('the range reaches the body: under Ground the fox\'s day and the setter agree (no lifted clip on a ground body anyway)', async () => {
    const e = await fox();
    e.setEnergy('lively', 'ground');
    const ground = names(e).join();
    e.setEnergy('lively', 'ground');
    expect(names(e).join(), 'the same energy and range again changes nothing').toBe(ground);
    e.setEnergy('lively', 'everywhere');
    expect(names(e).join(), 'a new range draws a new day').not.toBe(ground);
  });
});
