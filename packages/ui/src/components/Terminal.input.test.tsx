import { afterEach, expect, it, vi } from 'vitest';
const harness = vi.hoisted(() => ({ effects: [] as Array<() => any>, onData: (_data: string) => {}, sent: [] as string[] }));
vi.mock('react', () => ({
  forwardRef: (fn: any) => fn, useImperativeHandle: () => {},
  useRef: (value: any) => ({ current: value === null ? {} : value }),
  useEffect: (fn: () => any) => harness.effects.push(fn),
}));
vi.mock('@xterm/xterm', () => ({ Terminal: class {
  cols = 80; rows = 24;
  loadAddon() {} open() {} write() {} writeln() {} dispose() {}
  onData(fn: typeof harness.onData) { harness.onData = fn; return { dispose() {} }; }
} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
import { Terminal } from './Terminal.tsx';
const cleanups: Array<() => void> = [];
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); harness.effects = []; harness.sent = []; vi.unstubAllGlobals(); });
it.each([true, false])('xterm forwards arrow keys and Enter only when human input is enabled (%s)', interactive => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('WebSocket', class {
    static OPEN = 1; readyState = 1;
    addEventListener() {} close() {}
    send(data: string) { harness.sent.push(data); }
  });
  (Terminal as any)({ wsUrl: 'ws://fixture', interactive }, null);
  for (const effect of harness.effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); }
  expect(harness.sent).toEqual([]);
  const keys = ['\x1b[A', '\x1b[B', '\r'];
  keys.forEach(harness.onData);
  expect(harness.sent.map(frame => JSON.parse(frame))).toEqual(interactive ? keys.map(data => ({ type: 'input', data })) : []);
});
