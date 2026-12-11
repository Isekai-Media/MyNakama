// The idle mix (`cycle.idles`) plays only "while the body stands in its idle loop with nothing asked of it" (body.ts).
// So it yields: a clip played by name, a told walk and a thinking clip cut an idle-mix clip at once, never waiting up to
// its whole length (the fox's idle_doze_nod is 5.5 s). The tour's own steps still wait for it, as the authoring pipeline's do.
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../machine.ts';
import { V2Engine } from './engine.ts';
import { foxClips, foxSkeleton } from './testkit.ts';

const DT = 1 / 60;
const fox = async () => {
  const { man, clips } = await foxClips();
  const e = new V2Engine(man, clips, await foxSkeleton(), { random: seededRandom(5) });
  e.hold(true); // standing in its base, its life waiting: the idle mix is what plays
  return { e, idles: new Set(man.cycle.idles ?? []) };
};
/** Runs until an idle-mix clip is playing, a little way in (so most of it is still ahead). */
const intoIdle = (e: V2Engine, idles: Set<string>) => {
  for (let f = 0; f < 60 * 12 && !idles.has(e.state.clip); f++) e.update(DT);
  expect(idles.has(e.state.clip), 'an idle-mix clip plays on a held body').toBe(true);
  for (let f = 0; f < 15; f++) e.update(DT);
  expect(idles.has(e.state.clip)).toBe(true);
};
/** What the body is doing: its clip, or under the stride lock the lock's own state (it turns and walks on the stand clip). */
const doing = (e: V2Engine) => (e.travel?.active && e.travel.tag() !== 'idle' ? e.travel.tag() : e.state.clip);
const clipsFor = (e: V2Engine, seconds: number, read: (e: V2Engine) => string = (x) => x.state.clip) => { const out = [read(e)]; for (let f = 0; f < seconds * 60; f++) { e.update(DT); if (read(e) !== out[out.length - 1]) out.push(read(e)); } return out; };

describe('an idle-mix clip yields to anything asked of the body', () => {
  it('the shipped fox carries an idle mix', async () => {
    const { idles } = await fox();
    expect(idles.size).toBeGreaterThan(0);
  });

  it('a clip played by name starts at once', async () => {
    const { e, idles } = await fox();
    intoIdle(e, idles);
    expect(e.play('backflip')).toEqual({ ok: true });
    expect(clipsFor(e, 0.1)).toContain('backflip');
  });

  it('a told walk turns or walks at once', async () => {
    const { e, idles } = await fox();
    intoIdle(e, idles);
    e.goTo({ x: -1.5, z: 1.5 });
    const seen = clipsFor(e, 0.2, doing);
    expect(seen.some((c) => !idles.has(c) && c !== 'stand'), seen.join(' > ')).toBe(true);
  });
});

// Fix round 1 (review finding 1): the yield cuts only for an ask. With nothing asked the idle-mix clip plays to its
// own end; an alert mid-clip is the reaction once, then the body's own return.
describe('an idle-mix clip with nothing asked, or cut by an alert', () => {
  it('nothing asked: the idle-mix clip plays to its own end, never cut early', async () => {
    const { e, idles } = await fox();
    intoIdle(e, idles);
    const { clips } = await foxClips(), pick = e.state.clip, left = clips.get(pick)!.duration - 15 * DT;
    expect(left, `${pick} has most of its length still ahead`).toBeGreaterThan(0.5);
    const seen = clipsFor(e, left - 0.1);
    expect(seen, seen.join(' > ')).toEqual([pick]);
  });

  it('an alert mid-clip: the reaction, once, then the body\'s own return', async () => {
    const { e, idles } = await fox();
    intoIdle(e, idles);
    const pick = e.state.clip, r = e.alert('follow');
    expect(r.outcome).toBe('playing');
    const reaction = (r as { clip: string }).clip, { clips } = await foxClips();
    const seen = clipsFor(e, clips.get(reaction)!.duration + 3);
    expect(seen[0], seen.join(' > ')).toBe(reaction);
    expect(seen.filter((c) => c === reaction).length, seen.join(' > ')).toBe(1); // played once, never restarted
    expect(seen[1], seen.join(' > ')).not.toBe(pick); // the return, not the idle clip it cut
    expect(seen.slice(1, 3).some((c) => c === 'stand'), seen.join(' > ')).toBe(true);
  });
});
