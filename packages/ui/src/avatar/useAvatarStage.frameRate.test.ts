// The FPS counter, stage 1 (2026-12-10): the stage hook hands the page the companion's frame rate, read through the
// renderer's own readout (`renderReadout()`), never a second meter. Null before the renderer exists and after it is
// gone. No DOM: React's hooks are a one-render stand-in (effects collected, then run as the mount would), as in
// useAvatarStage.test.ts; the renderer and the socket are fakes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Fake = Record<string, ReturnType<typeof vi.fn>>;
const h = vi.hoisted(() => ({ effects: [] as Array<() => unknown>, renderers: [] as Fake[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => undefined],
  useRef: (init: unknown) => ({ current: init }),
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('./renderer/renderer.ts', () => ({
  AvatarRenderer: vi.fn(function () {
    const r: Fake = {};
    for (const k of ['resize', 'setVisible', 'dispose', 'handleCommand', 'setFrameCap']) r[k] = vi.fn();
    for (const k of ['onReadout', 'onReaction', 'onLoadProgress']) r[k] = vi.fn(() => () => undefined);
    r.onEngineState = vi.fn(() => () => undefined);
    // The readout as the renderer gives it: every field, the rate and the low among them.
    r.renderReadout = vi.fn(() => ({
      draws: 2, triangles: 10, textures: 1, geometries: 1, canvas: '300x300', canvasPixels: 90000, pixelRatio: 1,
      meanMs: 0.4, worstMs: 1.2, samples: 120, msaa: true, lowPower: false, fps: 58, lowFps: 29,
    }));
    h.renderers.push(r);
    return r;
  }),
}));
vi.mock('../api/avatar.ts', async (original) => ({ ...await original<typeof import('../api/avatar.ts')>(), avatarWsUrl: (src: string) => `ws://test/avatar?source=${src}` }));
import { useAvatarStage } from './useAvatarStage.ts';

class FakeSocket {
  readyState = 0;
  addEventListener() {}
  send() {}
  close() {}
}
class FakeObserver { observe() {} disconnect() {} }

beforeEach(() => {
  h.effects = []; h.renderers = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('ResizeObserver', FakeObserver);
  vi.stubGlobal('window', { location: { search: '' }, screen: { width: 1920, height: 1080, availHeight: 1040 } });
});
afterEach(() => { vi.unstubAllGlobals(); });

function stage() {
  const s = useAvatarStage({ source: 'overlay', canvasRef: { current: {} as HTMLCanvasElement }, personaId: undefined, framing: 'full', helpers: false });
  return { s, mount: () => {
    const cleanups = h.effects.map(e => e()).filter((f): f is () => void => typeof f === 'function');
    return { r: h.renderers[0]!, dispose: () => cleanups.forEach(f => f()) };
  } };
}

describe('useAvatarStage().frameRate (the FPS counter, stage 1)', () => {
  it('null before a renderer exists', () => {
    const { s } = stage();
    expect(s.frameRate()).toBeNull();
  });

  it('the rate and the low from the renderer\'s own readout, and only those two', () => {
    const { s, mount } = stage();
    const { r } = mount();
    expect(s.frameRate()).toEqual({ fps: 58, lowFps: 29 });
    expect(r.renderReadout).toHaveBeenCalledTimes(1);
  });

  it('null again once the renderer is disposed', () => {
    const { s, mount } = stage();
    const { r, dispose } = mount();
    dispose();
    expect(r.dispose).toHaveBeenCalled();
    expect(s.frameRate()).toBeNull();
  });
});
