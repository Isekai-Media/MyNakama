/**
 * A view of a terminal that something else owns (Open CLI on a Codex persona shows the conversation
 * session's own terminal). The page draws it at the terminal's own size and only looks: it never sends a frame
 * on the socket, so it can neither type into the session nor resize it.
 */
import { afterEach, expect, it, vi } from 'vitest';
const harness = vi.hoisted(() => ({
  effects: [] as Array<() => any>, sent: [] as string[], resized: [] as Array<[number, number]>, fits: 0, written: [] as string[],
  onData: (_data: string) => {}, socket: {} as Record<string, (event?: unknown) => void>, observed: () => {}, windowResize: () => {},
  handle: undefined as undefined | { sendInput(data: string): void; requestRedraw(): void; pressQuestionKey(key: string): void },
}));
vi.mock('react', () => ({
  forwardRef: (fn: any) => fn, useImperativeHandle: (_ref: unknown, make: () => typeof harness.handle) => { harness.handle = make(); },
  useRef: (value: any) => ({ current: value === null ? {} : value }),
  useEffect: (fn: () => any) => harness.effects.push(fn),
}));
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  cols = 80; rows = 30;
  loadAddon() {} open() {} writeln() {} dispose() {}
  write(data: string) { harness.written.push(data); }
  resize(cols: number, rows: number) { this.cols = cols; this.rows = rows; harness.resized.push([cols, rows]); }
  onData(fn: typeof harness.onData) { harness.onData = fn; return { dispose() {} }; }
} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() { harness.fits++; } } }));
import { Terminal } from './Terminal.tsx';

const cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.splice(0).forEach(fn => fn());
  Object.assign(harness, { effects: [], sent: [], resized: [], fits: 0, written: [], socket: {}, handle: undefined });
  vi.unstubAllGlobals(); vi.useRealTimers();
});

function mount(props: Record<string, unknown>) {
  vi.useFakeTimers();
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
}

/** Everything the page can do to a terminal socket, all at once. */
function everything() {
  harness.socket.open?.();
  harness.observed(); harness.windowResize();
  ['\x1b[A', '\r', '\x1b[?1;2c', 'typed'].forEach(harness.onData); // keys, and xterm's own answers to the CLI's queries
  harness.handle?.sendInput('\r');
  harness.handle?.requestRedraw();
  vi.advanceTimersByTime(500);
}

it('RED: a view is drawn at the terminal\'s own size and never sends a frame: no resize, no key, no redraw', () => {
  mount({ viewOf: { cols: 120, rows: 24 }, interactive: true }); // even if a caller asks for input
  everything();
  expect(harness.sent).toEqual([]);
  expect(harness.resized.at(-1)).toEqual([120, 24]);
  expect(harness.fits).toBe(0); // never fitted to the page: the session's size is the size
});

it('a view still shows what the terminal writes', () => {
  mount({ viewOf: { cols: 120, rows: 24 } });
  harness.socket.message?.({ data: '\x1b[2J› Ask Codex to do anything' });
  expect(harness.written).toEqual(['\x1b[2J› Ask Codex to do anything']);
  expect(harness.sent).toEqual([]);
});

it('a viewer fits the page and never sends a frame: no resize on open, on a window resize or on a pane resize, no key, no redraw', () => {
  mount({ viewer: true, interactive: true }); // even if a caller asks for input
  everything();
  expect(harness.sent).toEqual([]);
  expect(harness.fits).toBeGreaterThan(0); // drawn to the pane, locally only
  expect(harness.resized).toEqual([]);
});

it('a terminal the page owns is unchanged: it fits the page and tells the CLI its size', () => {
  mount({ interactive: true });
  everything();
  const frames = harness.sent.map(frame => JSON.parse(frame));
  expect(frames.filter(f => f.type === 'resize').length).toBeGreaterThan(0);
  expect(frames.filter(f => f.type === 'input').map(f => f.data)).toEqual(['\x1b[A', '\r', '\x1b[?1;2c', 'typed', '\r']);
  expect(harness.fits).toBeGreaterThan(0);
  expect(harness.resized).toEqual([]);
});

// The question buttons (ruling, 2026-12-01): the one input a viewer may send is one of the three keys,
// by name, for a question its CLI asks at start. The daemon gates it again.
it('RED: a viewer sends one of the three question keys by name, and nothing else: no typed key, no raw input', () => {
  mount({ viewer: true, tellsSize: true });
  harness.socket.open?.();
  ['typed', '\r', '\x1b[A'].forEach(harness.onData); // the user's own keys in the terminal: never sent
  harness.handle?.sendInput('y\r');
  harness.handle?.pressQuestionKey('up');
  harness.handle?.pressQuestionKey('down');
  harness.handle?.pressQuestionKey('enter');
  harness.handle?.pressQuestionKey('\r'); // not a key's name
  harness.handle?.pressQuestionKey('toString');
  const inputs = harness.sent.map((f) => JSON.parse(f)).filter((f) => f.type === 'input');
  expect(inputs).toEqual([{ type: 'input', data: '\x1b[A' }, { type: 'input', data: '\x1b[B' }, { type: 'input', data: '\r' }]);
});

it('RED: a fixed view sends no question key either', () => {
  mount({ viewOf: { cols: 120, rows: 24 } });
  harness.socket.open?.();
  harness.handle?.pressQuestionKey('enter');
  expect(harness.sent).toEqual([]);
});
