/** The FPS counter (stage 2): beside the companion while Show FPS counter is on, reading the renderer's own frame rate
 *  (stage 1's `frameRate()`) on ONE interval no faster than 250 ms. Off: nothing on screen, no reader call, no timer. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

/** A hook harness: state kept per call slot across renders, effects run at once (re-run when their deps change). */
const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  slot: 0,
  effects: [] as { deps: unknown[] | undefined; cleanup?: (() => void) | void }[],
  effect: 0,
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => {
    const i = h.slot++;
    if (!(i in h.slots)) h.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [h.slots[i], (next: unknown) => { h.slots[i] = typeof next === 'function' ? (next as (v: unknown) => unknown)(h.slots[i]) : next; }];
  },
  useEffect: (fn: () => (() => void) | void, deps?: unknown[]) => {
    const i = h.effect++;
    const was = h.effects[i];
    if (was && deps && was.deps && deps.every((d, k) => Object.is(d, was.deps![k]))) return;
    if (was?.cleanup) was.cleanup();
    h.effects[i] = { deps, cleanup: fn() };
  },
}));
import { FpsCounter } from './FpsCounter.tsx';
import { FPS_COUNTER_EVERY_MS, fpsCounterAt, fpsCounterLabel, runFpsCounter } from './FpsCounter.ts';
import type { CompanionPrefsCommand } from '../avatar/channelMessage.ts';

const STAGE = { w: 1920, h: 1080 };
const Place = ({ children }: { x: number; y: number; children: unknown }) => children as never;

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

describe('the loop (pure, fake clock)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const every = (ms: number, fn: () => void) => { const id = setInterval(fn, ms); return () => clearInterval(id); };

  it('reads at once, then on ONE interval no faster than 250 ms', () => {
    expect(FPS_COUNTER_EVERY_MS).toBeGreaterThanOrEqual(250);
    const read = vi.fn(() => ({ fps: 60, lowFps: 60 }));
    const spy = vi.spyOn(globalThis, 'setInterval');
    const stop = runFpsCounter({ read, anchor: () => ({ x: 500, y: 300 }), stage: () => STAGE, every, show: () => undefined });
    expect(read).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]).toBe(FPS_COUNTER_EVERY_MS);
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS * 4);
    expect(read).toHaveBeenCalledTimes(5);
    stop();
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS * 4);
    expect(read).toHaveBeenCalledTimes(5);
    spy.mockRestore();
  });

  it('shows the rate and its recent low; a dip stays readable, then recovers', () => {
    let rate = { fps: 60, lowFps: 60 };
    const shown: (string | null)[] = [];
    runFpsCounter({ read: () => rate, anchor: () => ({ x: 500, y: 300 }), stage: () => STAGE, every, show: (v) => shown.push(v?.label ?? null) });
    expect(shown.at(-1)).toBe('60 fps · low 60');
    rate = { fps: 59, lowFps: 30 };
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS);
    expect(shown.at(-1)).toBe('59 fps · low 30');
    rate = { fps: 60, lowFps: 30 };
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS);
    expect(shown.at(-1)).toBe('60 fps · low 30');
    rate = { fps: 60, lowFps: 60 };
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS);
    expect(shown.at(-1)).toBe('60 fps · low 60');
  });

  it('tells the page only when what it shows changes', () => {
    const show = vi.fn();
    runFpsCounter({ read: () => ({ fps: 15, lowFps: 15 }), anchor: () => ({ x: 500, y: 300 }), stage: () => STAGE, every, show });
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS * 6);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('shows nothing before a renderer exists (the reader gives null), and a reader that throws is nothing too', () => {
    const show = vi.fn();
    let read: () => { fps: number; lowFps: number } | null = () => null;
    runFpsCounter({ read: () => read(), anchor: () => null, stage: () => STAGE, every, show });
    expect(show).not.toHaveBeenCalled();
    read = () => { throw new Error('gone'); };
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS);
    expect(show).not.toHaveBeenCalled();
    read = () => ({ fps: 30, lowFps: 30 });
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS);
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ label: '30 fps · low 30' }));
    read = () => null;
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS);
    expect(show).toHaveBeenLastCalledWith(null);
  });

  it('follows the companion: beside its head, kept on screen', () => {
    const places: { x: number; y: number }[] = [];
    let head: { x: number; y: number } | null = { x: 500, y: 300 };
    runFpsCounter({ read: () => ({ fps: 60, lowFps: 60 }), anchor: () => head, stage: () => STAGE, every, show: (v) => v && places.push({ x: v.x, y: v.y }) });
    head = { x: 900, y: 400 };
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS);
    expect(places).toEqual([fpsCounterAt({ x: 500, y: 300 }, STAGE), fpsCounterAt({ x: 900, y: 400 }, STAGE)]);
    expect(places[1]!.x).toBeGreaterThan(900);
  });
});

describe('the label and the place', () => {
  it('reads "<fps> fps · low <low>", whole numbers', () => {
    expect(fpsCounterLabel({ fps: 60, lowFps: 30 })).toBe('60 fps · low 30');
    expect(fpsCounterLabel({ fps: 0, lowFps: 0 })).toBe('0 fps · low 0');
    expect(fpsCounterLabel({ fps: 59.6, lowFps: 14.2 })).toBe('60 fps · low 14');
  });

  it('sits beside the head and stays inside the stage; no head (or one off stage) is the top-left corner', () => {
    const at = fpsCounterAt({ x: 500, y: 300 }, STAGE);
    expect(at.x).toBeGreaterThan(500);
    expect(Math.abs(at.y - 300)).toBeLessThan(40);
    const edge = fpsCounterAt({ x: STAGE.w - 2, y: 1 }, STAGE);
    expect(edge.x).toBeLessThan(STAGE.w - 100);
    expect(edge.y).toBeGreaterThanOrEqual(0);
    expect(fpsCounterAt(null, STAGE)).toEqual(fpsCounterAt({ x: Number.NaN, y: 3 }, STAGE));
    expect(fpsCounterAt(null, STAGE).x).toBeLessThan(40);
    expect(fpsCounterAt(null, STAGE).y).toBeLessThan(40);
  });
});

describe('the component', () => {
  let feed: ((cmd: CompanionPrefsCommand) => void) | null;
  let read: ReturnType<typeof vi.fn>;
  let anchor: ReturnType<typeof vi.fn>;
  const prefs = (cb: (cmd: CompanionPrefsCommand) => void) => { feed = cb; return () => { feed = null; }; };
  const props = () => ({ prefs, read: read as never, anchor: anchor as never, place: Place as never });
  const render = () => { h.slot = 0; h.effect = 0; return FpsCounter(props()); };
  const cmd = (extra: Partial<CompanionPrefsCommand>): CompanionPrefsCommand => ({ v: 1, cmd: 'companionPrefs', size: 1, ...extra });

  beforeEach(() => {
    h.slots = []; h.effects = [];
    feed = null;
    read = vi.fn(() => ({ fps: 60, lowFps: 30 }));
    anchor = vi.fn(() => ({ x: 500, y: 300 }));
    vi.useFakeTimers();
    vi.stubGlobal('window', { innerWidth: STAGE.w, innerHeight: STAGE.h });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('off (the default, and before the daemon has said anything): renders nothing, never reads, never starts a timer', () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    expect(render()).toBeNull();
    feed!(cmd({ showFps: false }));
    expect(render()).toBeNull();
    feed!(cmd({})); // an old daemon: absent is off
    expect(render()).toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(read).not.toHaveBeenCalled();
    expect(anchor).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('on: shows the rate and the low in a pill that takes no clicks, and goes on reading', () => {
    render();
    feed!(cmd({ showFps: true }));
    render();
    const out = render();
    expect(out).not.toBeNull();
    const pill = elements(out).find((n) => typeof n.type === 'function' && n.props?.label);
    expect(pill!.props.label).toBe('60 fps · low 30');
    expect(out!.type).toBe(Place);
    expect(out!.props).toMatchObject(fpsCounterAt({ x: 500, y: 300 }, STAGE));
    expect(String(elements(out).find((n) => n.props?.['data-fps-counter'] !== undefined)!.props.className)).toContain('pointer-events-none');
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS * 2);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('turned off again: the timer stops and nothing shows', () => {
    render();
    feed!(cmd({ showFps: true }));
    render();
    feed!(cmd({ showFps: false }));
    expect(render()).toBeNull();
    const calls = read.mock.calls.length;
    vi.advanceTimersByTime(FPS_COUNTER_EVERY_MS * 4);
    expect(read).toHaveBeenCalledTimes(calls);
  });
});
