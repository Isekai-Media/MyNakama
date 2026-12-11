/**
 * The Brain view fills its panel (2026-11-21: "when I expand Nakama the CLI doesn't actually expand … it's
 * fixed"). A view of a terminal the daemon owns keeps that terminal's own grid and is scaled to the panel: the font
 * follows the panel, debounced, and the socket never carries a frame, so a resize of the page can never become input.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

/** The cell of a monospace font, per pixel of font size: what the fake renderer lays the grid out with. */
const CELL = { w: 0.6, h: 1.2 };
const harness = vi.hoisted(() => ({
  effects: [] as Array<() => any>, sent: [] as string[], resized: [] as Array<[number, number]>, fits: 0, refs: 0,
  /** The grid the fit addon finds for the panel; undefined: the addon proposes nothing (the older tests). */
  propose: undefined as undefined | { cols: number; rows: number },
  container: { clientWidth: 0, clientHeight: 0 } as { clientWidth: number; clientHeight: number },
  term: undefined as undefined | { cols: number; rows: number; options: { fontSize: number } },
  onData: (_data: string) => {}, socket: {} as Record<string, (event?: unknown) => void>, observed: () => {}, windowResize: () => {},
}));
vi.mock('react', () => ({
  forwardRef: (fn: any) => fn, useImperativeHandle: () => {},
  // The first ref the component makes is its container: the panel the test sizes.
  useRef: (value: any) => ({ current: value === null ? (harness.refs++ === 0 ? harness.container : {}) : value }),
  useEffect: (fn: () => any) => harness.effects.push(fn),
}));
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  cols = 80; rows = 30; options: { fontSize: number };
  constructor(opts: { fontSize: number }) { this.options = { fontSize: opts.fontSize }; harness.term = this; }
  get element() {
    const t = this;
    return { querySelector: () => ({ get offsetWidth() { return t.cols * t.options.fontSize * 0.6; },
      get offsetHeight() { return t.rows * t.options.fontSize * 1.2; } }) };
  }
  loadAddon() {} open() {} writeln() {} dispose() {} write() {}
  resize(cols: number, rows: number) { this.cols = cols; this.rows = rows; harness.resized.push([cols, rows]); }
  onData(fn: typeof harness.onData) { harness.onData = fn; return { dispose() {} }; }
} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {
  fit() { harness.fits++; if (harness.propose && harness.term) Object.assign(harness.term, harness.propose); }
  proposeDimensions() { return harness.propose; }
} }));
import { Terminal, scaledFontSize, flooredGrid, TERMINAL_FONT, TERMINAL_FLOOR } from './Terminal.tsx';

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach(fn => fn());
  Object.assign(harness, { effects: [], sent: [], resized: [], fits: 0, refs: 0, socket: {}, term: undefined, propose: undefined,
    container: { clientWidth: 0, clientHeight: 0 } });
  vi.unstubAllGlobals(); vi.useRealTimers();
});

function mount(props: Record<string, unknown>, panel: { width: number; height: number }) {
  vi.useFakeTimers();
  harness.container.clientWidth = panel.width; harness.container.clientHeight = panel.height;
  vi.stubGlobal('window', { addEventListener(_: string, fn: () => void) { harness.windowResize = fn; }, removeEventListener() {} });
  vi.stubGlobal('ResizeObserver', class { constructor(fn: () => void) { harness.observed = fn; } observe() {} disconnect() {} });
  vi.stubGlobal('WebSocket', class {
    static OPEN = 1; readyState = 1;
    addEventListener(name: string, fn: (event?: unknown) => void) { harness.socket[name] = fn; }
    close() {}
    send(data: string) { harness.sent.push(data); }
  });
  (Terminal as any)({ wsUrl: 'ws://fixture', ...props }, null);
  for (const effect of harness.effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); }
  harness.socket.open?.();
  vi.advanceTimersByTime(500);
}

/** The panel changes size, as maximising the window does: the observer and the window event both fire, then settle. */
function resizePanel(width: number, height: number) {
  harness.container.clientWidth = width; harness.container.clientHeight = height;
  harness.observed(); harness.windowResize(); harness.observed();
  vi.advanceTimersByTime(500);
}

const drawn = () => ({ width: harness.term!.cols * harness.term!.options.fontSize * CELL.w,
  height: harness.term!.rows * harness.term!.options.fontSize * CELL.h });

describe('scaledFontSize: the font that lays a fixed grid across its panel', () => {
  it('fills the axis that binds first and never overflows the other', () => {
    const font = 13, screen = { width: 120 * 13 * CELL.w, height: 24 * 13 * CELL.h };
    const wide = scaledFontSize({ width: 2000, height: 400 }, screen, font); // height binds
    expect(24 * wide * CELL.h).toBeLessThanOrEqual(400);
    expect(24 * wide * CELL.h).toBeGreaterThan(400 - 24 * CELL.h);
    const tall = scaledFontSize({ width: 900, height: 2000 }, screen, font); // width binds
    expect(120 * tall * CELL.w).toBeLessThanOrEqual(900);
    expect(120 * tall * CELL.w).toBeGreaterThan(900 - 120 * CELL.w);
  });

  it('stays inside its bounds and keeps the font when there is nothing to measure', () => {
    const screen = { width: 936, height: 374 };
    expect(scaledFontSize({ width: 100, height: 40 }, screen, 13)).toBe(TERMINAL_FONT.min);
    expect(scaledFontSize({ width: 99999, height: 99999 }, screen, 13)).toBe(TERMINAL_FONT.max);
    expect(scaledFontSize({ width: 0, height: 0 }, screen, 13)).toBe(13); // a hidden tab: 0×0
    expect(scaledFontSize({ width: 800, height: 600 }, { width: 0, height: 0 }, 13)).toBe(13); // not painted yet
  });
});

describe('the Brain view fills its panel and follows its resizes', () => {
  it('a view of the 120×24 session is scaled to fill its panel at every width, the grid unchanged', () => {
    mount({ viewOf: { cols: 120, rows: 24 } }, { width: 1100, height: 700 });
    for (const [width, height] of [[1100, 700], [700, 560], [380, 600], [1100, 300]] as const) {
      if (width !== 1100 || height !== 700) resizePanel(width, height);
      const d = drawn();
      // inside the panel and one axis filled (within one step of the font), unless the font hit a bound (the
      // smallest readable font scrolls inside its panel instead)
      const font = harness.term!.options.fontSize;
      if (font > TERMINAL_FONT.min && font < TERMINAL_FONT.max) {
        expect(d.width).toBeLessThanOrEqual(width + 0.01);
        expect(d.height).toBeLessThanOrEqual(height + 0.01);
        expect(Math.max(d.width / width, d.height / height)).toBeGreaterThan(0.93);
      }
      expect([harness.term!.cols, harness.term!.rows]).toEqual([120, 24]);
    }
    expect(harness.fits).toBe(0); // the grid is the session's: never fitted, never re-laid out
  });

  it('a resize is debounced: a burst of panel events settles into one rescale', () => {
    mount({ viewOf: { cols: 120, rows: 24 } }, { width: 1100, height: 700 });
    const before = harness.term!.options.fontSize;
    harness.container.clientWidth = 600;
    harness.observed(); harness.observed(); harness.windowResize();
    vi.advanceTimersByTime(10);
    expect(harness.term!.options.fontSize).toBe(before); // not yet: still settling
    vi.advanceTimersByTime(500);
    expect(harness.term!.options.fontSize).toBeLessThan(before);
  });

  it('RED: a resize from the view can never carry input: no frame of any kind reaches the socket', () => {
    mount({ viewOf: { cols: 120, rows: 24 }, interactive: true }, { width: 1100, height: 700 }); // even if asked for input
    for (const [w, h] of [[1440, 900], [1024, 700], [420, 800], [0, 0], [1920, 1080]] as const) resizePanel(w, h);
    ['\r', 'typed', '\x1b[A'].forEach(harness.onData); // keys, as if the view were focused while it resized
    vi.advanceTimersByTime(1000);
    expect(harness.sent).toEqual([]);
    expect(harness.resized).toEqual([[120, 24]]); // drawn once at the session's size, never resized again
  });

  it('a fitted terminal the page owns tells the CLI its new size once per settled resize, and only when it changed', () => {
    mount({ interactive: true }, { width: 1100, height: 700 });
    const resizes = () => harness.sent.map(f => JSON.parse(f)).filter(f => f.type === 'resize').length;
    const settled = resizes();
    expect(settled).toBeGreaterThan(0);
    harness.observed(); harness.observed(); harness.windowResize(); // a burst, no size change
    vi.advanceTimersByTime(500);
    expect(resizes()).toBe(settled); // same cols×rows: nothing to tell
    harness.term!.cols = 140; // the fit found a new size
    harness.observed(); harness.observed(); harness.windowResize();
    vi.advanceTimersByTime(500);
    expect(resizes()).toBe(settled + 1);
    expect(harness.sent.map(f => JSON.parse(f)).every(f => f.type === 'resize')).toBe(true); // a resize is never input
  });
});

/** The test round of 2026-11-22, ruling 1: the Brain's real terminal takes the panel's grid (a real resize, told to
 *  the daemon, which applies it between turns), and font scaling is only the floor for a panel too small. */
describe('a viewer that tells its size fills its panel with a real grid', () => {
  const frames = () => harness.sent.map(f => JSON.parse(f));

  it('RED: the Brain view is fitted and tells the daemon the panel grid, debounced, resize frames only', () => {
    harness.propose = { cols: 106, rows: 39 };
    mount({ viewer: true, tellsSize: true, interactive: true }, { width: 824, height: 714 });
    expect(frames()).toEqual([{ type: 'resize', cols: 106, rows: 39 }]);
    harness.propose = { cols: 106, rows: 96 }; // a tall window
    harness.observed(); harness.windowResize(); harness.observed();
    vi.advanceTimersByTime(10);
    expect(frames().length).toBe(1); // still settling
    vi.advanceTimersByTime(500);
    expect(frames()).toEqual([{ type: 'resize', cols: 106, rows: 39 }, { type: 'resize', cols: 106, rows: 96 }]);
    ['\r', 'typed', '\x1b[A'].forEach(harness.onData); // keys reach nothing
    vi.advanceTimersByTime(500);
    expect(frames().every(f => f.type === 'resize')).toBe(true);
  });

  it('a hidden 0×0 tab tells nothing', () => {
    harness.propose = { cols: 106, rows: 39 };
    mount({ viewer: true, tellsSize: true }, { width: 824, height: 714 });
    const before = harness.sent.length;
    harness.propose = { cols: 1, rows: 1 };
    resizePanel(0, 0);
    expect(harness.sent.length).toBe(before);
  });

  it('a plain viewer (a CLI read off its screen mid-turn) is fitted for reading and tells nothing', () => {
    harness.propose = { cols: 106, rows: 39 };
    mount({ viewer: true }, { width: 824, height: 714 });
    resizePanel(500, 900);
    expect(harness.sent).toEqual([]);
    expect(harness.fits).toBeGreaterThan(0);
  });

  it('below the floor the grid stays at the floor and the font shrinks to fit the panel', () => {
    expect(flooredGrid({ cols: 106, rows: 39 })).toEqual({ cols: 106, rows: 39, floored: false });
    expect(flooredGrid({ cols: 30, rows: 8 })).toEqual({ cols: TERMINAL_FLOOR.cols, rows: TERMINAL_FLOOR.rows, floored: true });
    harness.propose = { cols: 30, rows: 8 };
    mount({ viewer: true, tellsSize: true }, { width: 300, height: 140 });
    expect([harness.term!.cols, harness.term!.rows]).toEqual([TERMINAL_FLOOR.cols, TERMINAL_FLOOR.rows]);
    expect(harness.term!.options.fontSize).toBeLessThan(TERMINAL_FONT.base);
    expect(frames().at(-1)).toEqual({ type: 'resize', cols: TERMINAL_FLOOR.cols, rows: TERMINAL_FLOOR.rows });
  });
});
