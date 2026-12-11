// The talk box: a click on the companion is a poke, a drag is not. A press counts
// only when it lands on the body; it is a click when released within POKE_SLOP_PX of the press and inside POKE_MAX_MS.
import { describe, expect, it } from 'vitest';
import { POKE_MAX_MS, POKE_SLOP_PX, PokeGesture, isPoke } from './pokeGesture.ts';

describe('the poke recogniser (pure)', () => {
  it('names its numbers: 6 px and 400 ms', () => {
    expect(POKE_SLOP_PX).toBe(6);
    expect(POKE_MAX_MS).toBe(400);
  });

  it('a press on the body released in place, quickly, is a poke', () => {
    expect(isPoke({ x: 100, y: 100, t: 0 }, { x: 100, y: 100, t: 120 })).toBe(true);
  });

  it('within the slop and the time, at their edges, is still a poke', () => {
    expect(isPoke({ x: 100, y: 100, t: 0 }, { x: 106, y: 100, t: 400 })).toBe(true);
    expect(isPoke({ x: 100, y: 100, t: 0 }, { x: 100 - 3, y: 100 + 5, t: 10 })).toBe(true); // 5.83 px
  });

  it('a release past the slop is a drag, never a poke', () => {
    expect(isPoke({ x: 100, y: 100, t: 0 }, { x: 107, y: 100, t: 50 })).toBe(false);
    expect(isPoke({ x: 100, y: 100, t: 0 }, { x: 105, y: 105, t: 50 })).toBe(false); // 7.07 px
  });

  it('a release after the time is a hold, never a poke', () => {
    expect(isPoke({ x: 100, y: 100, t: 0 }, { x: 100, y: 100, t: 401 })).toBe(false);
  });

  it('a release before its press (a clock that went back) is no poke', () => {
    expect(isPoke({ x: 100, y: 100, t: 500 }, { x: 100, y: 100, t: 499 })).toBe(false);
  });
});

describe('PokeGesture: press, then release', () => {
  it('a press that hits the body and a quick release in place is one poke', () => {
    const g = new PokeGesture();
    g.down(10, 20, 1000, true);
    expect(g.up(12, 21, 1200)).toBe(true);
  });

  it('a press off the body is never a poke, wherever it is released', () => {
    const g = new PokeGesture();
    g.down(10, 20, 1000, false);
    expect(g.up(10, 20, 1050)).toBe(false);
  });

  it('a release with no press, or a second release, is no poke', () => {
    const g = new PokeGesture();
    expect(g.up(10, 20, 1000)).toBe(false);
    g.down(10, 20, 1000, true);
    expect(g.up(10, 20, 1100)).toBe(true);
    expect(g.up(10, 20, 1150)).toBe(false);
  });

  it('a drag off a press on the body is no poke', () => {
    const g = new PokeGesture();
    g.down(10, 20, 1000, true);
    expect(g.up(40, 20, 1100)).toBe(false);
  });

  it('a cancelled press (the pointer left, or was taken) is no poke', () => {
    const g = new PokeGesture();
    g.down(10, 20, 1000, true);
    g.cancel();
    expect(g.up(10, 20, 1100)).toBe(false);
  });

  it('a new press replaces the old one: only the last press counts', () => {
    const g = new PokeGesture();
    g.down(10, 20, 1000, true);
    g.down(300, 300, 2000, false);
    expect(g.up(10, 20, 2050)).toBe(false);
  });
});
