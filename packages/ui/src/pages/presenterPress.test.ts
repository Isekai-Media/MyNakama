import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANCHOR_DEAD_PX, ANCHOR_EASE, ANCHOR_EVERY_MS, ANCHOR_SETTLE_PX, AnchorFollower, PresenterPress, type PressDeps } from './presenterPress.ts';

/**
 * The presenter's press: a click on the body plays the poke and toggles the talk box through
 * the shell's `presenter_talk` with the crown; a drag, a press off the body or one during the walk-in does nothing; while
 * the box is open the crown is sent on a 100 ms tick, and only when it moved more than 4 px.
 */
function rig(over: Partial<PressDeps> = {}) {
  const s = {
    t: 0, shown: true, hit: true, anchor: { x: 500, y: 300 } as { x: number; y: number } | null, open: false,
    ticks: [] as Array<() => void>, stops: 0,
  };
  const deps: PressDeps = {
    hitTest: vi.fn(() => s.hit),
    shown: () => s.shown,
    poke: vi.fn(),
    anchor: () => s.anchor,
    talk: vi.fn(async () => { s.open = !s.open; return s.open; }),
    follow: vi.fn(async () => undefined),
    every: vi.fn((ms: number, fn: () => void) => { expect(ms).toBe(ANCHOR_EVERY_MS); s.ticks.push(fn); return () => { s.stops += 1; s.ticks = s.ticks.filter((f) => f !== fn); }; }),
    now: () => s.t,
    ...over,
  };
  return { s, deps, press: new PresenterPress(deps) };
}

async function click(p: PresenterPress, s: { t: number }, x = 500, y = 400) {
  p.down(x, y);
  s.t += 120;
  return p.up(x + 1, y + 1);
}

describe('PresenterPress', () => {
  let r: ReturnType<typeof rig>;
  beforeEach(() => { r = rig(); });

  it('a click on the body plays the poke and opens the box at the crown; a second click pokes and closes it', async () => {
    await click(r.press, r.s);
    expect(r.deps.poke).toHaveBeenCalledTimes(1);
    expect(r.deps.talk).toHaveBeenLastCalledWith(500, 300);
    expect(r.press.isOpen()).toBe(true);
    await click(r.press, r.s);
    expect(r.deps.poke).toHaveBeenCalledTimes(2);
    expect(r.deps.talk).toHaveBeenCalledTimes(2);
    expect(r.press.isOpen()).toBe(false);
  });

  it('a drag is no click: nothing plays and the box is not asked', async () => {
    r.press.down(500, 400);
    r.s.t += 120;
    await r.press.up(540, 400);
    r.press.down(500, 400);
    r.s.t += 900;
    await r.press.up(500, 400);
    expect(r.deps.poke).not.toHaveBeenCalled();
    expect(r.deps.talk).not.toHaveBeenCalled();
  });

  it('a press off the body does nothing', async () => {
    r.s.hit = false;
    await click(r.press, r.s);
    expect(r.deps.hitTest).toHaveBeenCalledWith(500, 400);
    expect(r.deps.poke).not.toHaveBeenCalled();
    expect(r.deps.talk).not.toHaveBeenCalled();
  });

  it('a press during the walk-in (the companion not shown yet) does nothing, and is not asked of the hit test', async () => {
    r.s.shown = false;
    await click(r.press, r.s);
    expect(r.deps.hitTest).not.toHaveBeenCalled();
    expect(r.deps.poke).not.toHaveBeenCalled();
    expect(r.deps.talk).not.toHaveBeenCalled();
  });

  it('a press cancelled by the pointer leaving is no click', async () => {
    r.press.down(500, 400);
    r.press.cancel();
    r.s.t += 100;
    await r.press.up(500, 400);
    expect(r.deps.poke).not.toHaveBeenCalled();
  });

  it('with no crown to anchor to, the poke still plays and the box is not asked', async () => {
    r.s.anchor = null;
    await click(r.press, r.s);
    expect(r.deps.poke).toHaveBeenCalledTimes(1);
    expect(r.deps.talk).not.toHaveBeenCalled();
  });

  it('while open, a small head move is nothing; a real move is followed, eased, until it settles; closing stops the tick', async () => {
    await click(r.press, r.s);
    expect(r.deps.every).toHaveBeenCalledTimes(1);
    const tick = () => r.s.ticks.forEach((f) => f());
    // Head bobs inside the dead zone: the box never moves.
    for (const [x, y] of [[520, 310], [480, 290], [500 + ANCHOR_DEAD_PX, 300], [500, 300 - ANCHOR_DEAD_PX]]) {
      r.s.anchor = { x: x!, y: y! };
      tick();
    }
    expect(r.deps.follow).not.toHaveBeenCalled();
    // A real move: the box eases after the crown, a step at a time, never past it, and never in one jump.
    r.s.anchor = { x: 700, y: 300 };
    const xs: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      tick();
      const last = vi.mocked(r.deps.follow).mock.lastCall as [number, number] | undefined;
      if (last && last[0] !== xs[xs.length - 1]) xs.push(last[0]);
    }
    expect(xs[0]).toBe(500 + Math.round(200 * ANCHOR_EASE));
    expect(xs.length).toBeGreaterThan(3);
    for (let i = 1; i < xs.length; i += 1) expect(xs[i]!).toBeGreaterThan(xs[i - 1]!);
    expect(xs[xs.length - 1]).toBe(700);
    // Settled: a still crown sends nothing more.
    const settled = vi.mocked(r.deps.follow).mock.calls.length;
    tick(); tick();
    expect(r.deps.follow).toHaveBeenCalledTimes(settled);
    await click(r.press, r.s);
    expect(r.s.stops).toBe(1);
    expect(r.s.ticks).toHaveLength(0);
  });

  it('the follower: no crown is nothing, and a follow only starts past the dead zone', () => {
    const f = new AnchorFollower({ x: 0, y: 0 });
    expect(f.step(null)).toBeNull();
    expect(f.step({ x: ANCHOR_DEAD_PX, y: 0 })).toBeNull();
    const first = f.step({ x: 100, y: 0 });
    expect(first).toEqual({ x: Math.round(100 * ANCHOR_EASE), y: 0 });
    // Once following, it keeps going even for moves inside the dead zone, until it settles on the crown.
    let at = first!;
    for (let i = 0; i < 20; i += 1) at = f.step({ x: 100, y: 0 }) ?? at;
    expect(Math.abs(at.x - 100)).toBeLessThanOrEqual(ANCHOR_SETTLE_PX);
  });

  it('a second click while the shell is still answering the first is not sent twice', async () => {
    let answer!: (open: boolean) => void;
    const slow = rig({ talk: vi.fn(() => new Promise<boolean>((res) => { answer = res; })) });
    const first = click(slow.press, slow.s);
    await Promise.resolve();
    await click(slow.press, slow.s);
    answer(true);
    await first;
    expect(slow.deps.talk).toHaveBeenCalledTimes(1);
    expect(slow.press.isOpen()).toBe(true);
  });

  it('a shell that refuses the box leaves it closed with no tick, and stop() ends a running tick', async () => {
    const refused = rig({ talk: vi.fn(async () => { throw new Error('no'); }) });
    await click(refused.press, refused.s);
    expect(refused.press.isOpen()).toBe(false);
    expect(refused.deps.every).not.toHaveBeenCalled();
    await click(r.press, r.s);
    r.press.stop();
    expect(r.s.ticks).toHaveLength(0);
  });
});
