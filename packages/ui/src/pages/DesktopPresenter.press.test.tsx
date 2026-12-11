import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/**
 * The presenter page's press: a click on the companion plays its poke and toggles the talk
 * box through the shell's own `presenter_talk` with the crown; while open the crown follows through
 * `presenter_talk_anchor`, throttled. No daemon post and no token: the page calls only the shell's presenter commands.
 */
const h = vi.hoisted(() => ({
  effects: [] as Array<() => unknown>, states: 0, shown: true, hit: true,
  invoke: vi.fn(), poke: vi.fn(), anchor: { x: 700, y: 200 } as { x: number; y: number; onStage: boolean } | null,
  handlers: {} as Record<string, (e: Partial<PointerEvent>) => void>,
  refs: [] as Array<{ current: unknown }>, gateDeps: null as Record<string, unknown> | null,
}));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  // personaId, scene, owed, shown, personaRead, placed
  useState: () => { const i = h.states++; return [['fixture', undefined, Promise.resolve(false), h.shown, true, true][i], vi.fn()]; },
  useRef: (v: unknown) => { const r = { current: v ?? null }; h.refs.push(r); return r; }, useMemo: () => ({ update: vi.fn() }), useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: '/presenter/desktop', search: '' }), Navigate: () => null }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: h.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../lib/daemon.ts', () => ({ isTauri: () => true, daemonHttpUrl: (path: string) => path }));
vi.mock('../avatar/useAvatarStage.ts', () => ({ useAvatarStage: () => ({ status: 'Ready', connected: true, fire: vi.fn(), apply: vi.fn(async () => undefined), poke: h.poke, talkAnchor: () => h.anchor, onCompanionPrefs: () => () => undefined }) }));
vi.mock('../presenter/stageHooks.ts', () => ({ stageHooksOf: () => ({ hitTest: () => h.hit, setDormant: vi.fn() }) }));
vi.mock('../presenter/clickThrough.ts', () => ({ ClickThroughGate: class { constructor(deps: Record<string, unknown>) { h.gateDeps = deps; } start() {} stop() {} rest() {} } }));
vi.mock('../presenter/walkIn.ts', () => ({ walkIn: vi.fn(async () => 'played') }));
vi.mock('./overlayFrameCap.ts', () => ({ useOverlayFrameCap: () => undefined }));
vi.mock('../api/personas.ts', () => ({ listPersonas: vi.fn(async () => []), getPersona: vi.fn() }));
vi.mock('../api/onboarding.ts', () => ({ getOnboarding: vi.fn(async () => ({ arrival: null })) }));
import { DesktopPresenter } from './DesktopPresenter.tsx';

const talkCalls = () => h.invoke.mock.calls.filter((c) => c[0] === 'presenter_talk');
const anchorCalls = () => h.invoke.mock.calls.filter((c) => c[0] === 'presenter_talk_anchor');

/** Renders the page, runs its effects, and returns the press handlers it put on the window. */
function mount() {
  DesktopPresenter();
  const cleanups = h.effects.map((fn) => fn()).filter((c): c is () => void => typeof c === 'function');
  return () => cleanups.forEach((c) => c());
}
async function press(x: number, y: number, upX = x, upY = y, heldMs = 100) {
  h.handlers.pointerdown!({ clientX: x, clientY: y, button: 0, isPrimary: true });
  vi.advanceTimersByTime(heldMs);
  h.handlers.pointerup!({ clientX: upX, clientY: upY, button: 0, isPrimary: true });
  await vi.advanceTimersByTimeAsync(0);
}

let open = false;
let unmount: () => void = () => undefined;
beforeEach(() => {
  vi.useFakeTimers();
  h.effects = []; h.states = 0; h.shown = true; h.hit = true; h.handlers = {}; h.anchor = { x: 700, y: 200, onStage: true };
  h.refs = []; h.gateDeps = null;
  open = false;
  h.poke.mockReset();
  h.invoke.mockReset().mockImplementation(async (cmd: string) => {
    if (cmd === 'presenter_talk') { open = !open; return open; }
    if (cmd === 'presenter_snapshot') return [null, false];
    return undefined;
  });
  const doc = { documentElement: { style: { background: '' } }, body: { style: { background: '' } } };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', {
    innerWidth: 1920, innerHeight: 1080, location: { search: '' },
    addEventListener: (type: string, fn: (e: Partial<PointerEvent>) => void) => { h.handlers[type] = fn; },
    removeEventListener: (type: string, fn: unknown) => { if (h.handlers[type] === fn) delete h.handlers[type]; },
  });
  unmount = mount();
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('a click on the body plays the poke and opens the box at the crown; a second click closes it', async () => {
  await press(700, 400);
  expect(h.poke).toHaveBeenCalledTimes(1);
  expect(talkCalls()).toEqual([['presenter_talk', { x: 700, y: 200 }]]);
  await press(700, 400);
  expect(h.poke).toHaveBeenCalledTimes(2);
  expect(talkCalls()).toHaveLength(2);
  expect(open).toBe(false);
});

it('a drag does nothing', async () => {
  await press(700, 400, 760, 420);
  expect(h.poke).not.toHaveBeenCalled();
  expect(talkCalls()).toHaveLength(0);
});

it('a press off the body does nothing', async () => {
  h.hit = false;
  await press(100, 100);
  expect(h.poke).not.toHaveBeenCalled();
  expect(talkCalls()).toHaveLength(0);
});

it('a press during the walk-in (the companion not shown yet) does nothing', async () => {
  unmount();
  h.effects = []; h.states = 0; h.shown = false; h.handlers = {};
  unmount = mount();
  await press(700, 400);
  expect(h.poke).not.toHaveBeenCalled();
  expect(talkCalls()).toHaveLength(0);
});

it('a secondary button is no poke', async () => {
  h.handlers.pointerdown!({ clientX: 700, clientY: 400, button: 2, isPrimary: true });
  h.handlers.pointerup!({ clientX: 700, clientY: 400, button: 2, isPrimary: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(h.poke).not.toHaveBeenCalled();
});

it('while open the crown follows at most ten times a second, eased, never per frame, and settles when the crown is still', async () => {
  await press(700, 400);
  for (let i = 1; i <= 60; i += 1) {
    h.anchor = { x: 700 + i * 2, y: 200, onStage: true };
    await vi.advanceTimersByTimeAsync(16);
  }
  // A second of frames (60 crown moves of 2 px): at most ten sends, never one per frame.
  const sent = anchorCalls().length;
  expect(sent).toBeGreaterThan(0);
  expect(sent).toBeLessThanOrEqual(10);
  // The box eases in to the crown's last spot over a few ticks, then a still crown sends nothing.
  await vi.advanceTimersByTimeAsync(2000);
  const before = anchorCalls().length;
  expect(anchorCalls().at(-1)?.[1]).toEqual({ x: 820, y: 200 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(anchorCalls()).toHaveLength(before);
  await press(820, 400);
  h.anchor = { x: 1200, y: 200, onStage: true };
  await vi.advanceTimersByTimeAsync(1000);
  expect(anchorCalls()).toHaveLength(before);
});

it('the page calls only the shell presenter commands for the box: no daemon post, no token', async () => {
  await press(700, 400);
  const cmds = new Set(h.invoke.mock.calls.map((c) => c[0]));
  for (const c of cmds) expect(['presenter_snapshot', 'presenter_talk', 'presenter_talk_anchor', 'presenter_cursor', 'presenter_click_through']).toContain(c);
});

it('the press listeners go with the page', () => {
  expect(h.handlers.pointerdown).toBeTypeOf('function');
  unmount();
  unmount = () => undefined;
  expect(h.handlers.pointerdown).toBeUndefined();
  expect(h.handlers.pointerup).toBeUndefined();
});

/** The hand cursor: the pointer is the system hand exactly when a click would reach the companion. */
it('the page\'s own gate turns the canvas cursor into the hand on the companion and back off it, from the one hit answer', async () => {
  const { ClickThroughGate } = await vi.importActual<typeof import('../presenter/clickThrough.ts')>('../presenter/clickThrough.ts');
  // The canvas is the page's first ref.
  const canvas = { style: { cursor: '' } };
  h.refs[0]!.current = canvas;
  let move: (c: [number, number] | null) => void = () => undefined;
  const setThrough = vi.fn(async () => undefined);
  const page = h.gateDeps as unknown as ConstructorParameters<typeof ClickThroughGate>[0];
  const gate = new ClickThroughGate({ ...page, cursor: async () => null, onCursor: (cb) => { move = cb; return () => undefined; }, setThrough });
  gate.start();
  await vi.advanceTimersByTimeAsync(0);
  h.hit = true;
  move([700, 400]);
  expect(setThrough).toHaveBeenLastCalledWith(false);
  expect(canvas.style.cursor).toBe('pointer');
  h.hit = false;
  move([100, 100]);
  expect(setThrough).toHaveBeenLastCalledWith(true);
  expect(canvas.style.cursor).not.toBe('pointer');
  gate.stop();
});
