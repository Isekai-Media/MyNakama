// The stage hook, the seam every page reaches the engine through. No DOM here: React's hooks are a one-render stand-in
// (effects collected, then run as the mount would), the renderer and the socket are fakes.
// - The environment calls (the amended contract on the shadow and face-cam cards, 2026-11-03): `setStageShadow` and
//   `setFacecamRect` pass straight through, and a call made before the renderer exists is applied when it is built.
// - One dragon source (its frozen contract): the socket names its kind (1); the OBS source's page takes
//   the studio's ops (`onStudioOp`, the control hooks, `setWorld`) (3); and it sends its engine state, reactions and
//   load reports only while a studio watches (4).
// - The local apply (the studio model load card, § 3): `apply` drives THIS page's renderer with no daemon post (no
//   `fetch`), `move` to the move lane as the channel routes it, and calls made before the renderer exists are held in order.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Fake = Record<string, ReturnType<typeof vi.fn>> & { state?: { cb: (s: unknown) => void; wanted: () => boolean } };
const h = vi.hoisted(() => ({
  effects: [] as Array<() => unknown>, renderers: [] as Fake[], sockets: [] as unknown[],
  worldCmd: vi.fn(async (_w: string): Promise<unknown> => null),
  post: vi.fn(async (_cmd: unknown) => ({ ok: true, renderers: 1 })),
  ready: [] as Array<(info: { model: string; expressions: string[]; bones: string[] }) => void>,
}));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => undefined],
  useRef: (init: unknown) => ({ current: init }),
  useCallback: (fn: unknown) => fn,
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('./renderer/renderer.ts', () => ({
  AvatarRenderer: vi.fn(function (_canvas, opts) {
    h.ready.push(opts.callbacks.onReady);
    const r: Fake = {};
    for (const k of ['setStageShadow', 'setFacecamRect', 'setMarkedSources', 'setFrameCap', 'resize', 'setVisible', 'dispose', 'handleCommand', 'move', 'clearStageWorld', 'playClip', 'showcase', 'goToSpot', 'flyTo', 'cameraMove', 'cameraReset', 'setPreviewHour']) r[k] = vi.fn();
    for (const k of ['onReadout', 'onReaction', 'onLoadProgress']) r[k] = vi.fn(() => () => undefined);
    r.onEngineState = vi.fn((cb: (s: unknown) => void, wanted: () => boolean) => { r.state = { cb, wanted }; return () => undefined; });
    h.renderers.push(r);
    return r;
  }),
}));
vi.mock('../api/avatar.ts', async (original) => ({ ...await original<typeof import('../api/avatar.ts')>(), avatarWsUrl: (s: string) => `ws://test/avatar?source=${s}`, postAvatarCommand: h.post }));
vi.mock('./stageWorld.ts', () => ({ stageWorldCommand: h.worldCmd }));
import { useAvatarStage } from './useAvatarStage.ts';

class FakeSocket {
  static OPEN = 1;
  readyState = 0;
  readonly sent: unknown[] = [];
  private readonly on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(readonly url: string) { h.sockets.push(this); }
  addEventListener(type: string, fn: (e: unknown) => void) { (this.on[type] ??= []).push(fn); }
  send(msg: string) { this.sent.push(JSON.parse(msg)); }
  close() {}
  disconnect() { this.readyState = 3; for (const fn of this.on.close ?? []) fn({}); }
  open() { this.readyState = 1; for (const fn of this.on.open ?? []) fn({}); }
  message(data: unknown) { for (const fn of this.on.message ?? []) fn({ data: JSON.stringify(data) }); }
}
class FakeObserver { observe() {} disconnect() {} }

beforeEach(() => {
  h.effects = []; h.renderers = []; h.sockets = []; h.worldCmd.mockReset().mockResolvedValue(null);
  h.ready = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('ResizeObserver', FakeObserver);
});
afterEach(() => { vi.useRealTimers(); });

/** One render of the hook on a page at `search` (an overlay page unless `source` says the Studio), then its mount. */
function stage(search = '', source: 'studio' | 'overlay' = 'studio') {
  vi.stubGlobal('window', { location: { search }, screen: { width: 1920, height: 1080, availHeight: 1040 } });
  const s = useAvatarStage({ source, canvasRef: { current: {} as HTMLCanvasElement }, personaId: undefined, framing: 'full', helpers: false });
  return { s, mount: () => {
    const cleanups = h.effects.map(e => e()).filter((f): f is () => void => typeof f === 'function');
    return { r: h.renderers[0]!, ws: h.sockets[0] as FakeSocket, dispose: () => cleanups.forEach(f => f()) };
  } };
}
const RECT = { x: 200, y: 700, w: 480, h: 270 }, CANVAS = { w: 2560, h: 1440 };

describe('renderer readiness belongs to each live socket', () => {
  const ready = (ws: FakeSocket) => ws.sent.filter(m => (m as { evt?: string }).evt === 'ready');
  const loaded = { model: 'dragon.glb', expressions: ['happy'], bones: [] };
  it('a companion is ready after construction and announces again on reconnect', () => {
    vi.useFakeTimers();
    const { ws, dispose } = stage('', 'overlay').mount();
    expect(ready(ws)).toEqual([]);
    ws.open();
    expect(ready(ws)).toEqual([expect.objectContaining({ evt: 'ready', model: 'companion' })]);
    ws.disconnect(); vi.advanceTimersByTime(1500);
    const next = h.sockets[1] as FakeSocket; next.open();
    expect(ready(next)).toEqual(ready(ws));
    dispose();
  });
  it('a Studio stage never claims readiness just because the socket opened; the renderer says when', () => {
    const { ws, dispose } = stage('', 'studio').mount();
    ws.open(); expect(ready(ws)).toEqual([]);
    h.ready[0]!(loaded);
    expect(ready(ws)).toEqual([{ v: 1, evt: 'ready', model: loaded.model, clipsLoaded: loaded.expressions }]);
    dispose();
  });
  it('keeps a callback before open and reannounces the latest one after reconnect', () => {
    vi.useFakeTimers();
    const { ws, dispose } = stage('', 'overlay').mount();
    h.ready[0]!(loaded); ws.open();
    expect(ready(ws)).toHaveLength(1);
    ws.disconnect(); h.ready[0]!({ ...loaded, model: 'clips' });
    vi.advanceTimersByTime(1500);
    const next = h.sockets[1] as FakeSocket; next.open();
    expect(ready(next)).toEqual([expect.objectContaining({ model: 'clips' })]);
    dispose();
  });
  it('disposal prevents late opens/callbacks and reconnects from publishing readiness', () => {
    vi.useFakeTimers();
    const { ws, dispose } = stage('', 'overlay').mount();
    dispose(); ws.open(); h.ready[0]!(loaded); ws.disconnect(); vi.advanceTimersByTime(3000);
    expect(ready(ws)).toEqual([]);
    expect(h.sockets).toHaveLength(1);
  });
});

describe('useAvatarStage passes the environment calls through', () => {
  it('once the renderer exists, each call reaches it with the same arguments', () => {
    const { s, mount } = stage();
    const { r } = mount();
    s.setStageShadow(false);
    s.setFacecamRect(RECT, CANVAS);
    s.setFacecamRect(null, CANVAS);
    expect(r.setStageShadow!.mock.calls).toEqual([[false]]);
    expect(r.setFacecamRect!.mock.calls).toEqual([[RECT, CANVAS], [null, CANVAS]]);
  });

  it('a call before the renderer exists is not lost: the last of each is applied when it is built', () => {
    const { s, mount } = stage();
    s.setStageShadow(true);
    s.setStageShadow(false);
    s.setFacecamRect({ x: 1, y: 2, w: 300, h: 300 }, CANVAS);
    s.setFacecamRect(RECT, CANVAS);
    const { r } = mount();
    expect(r.setStageShadow!.mock.calls).toEqual([[false]]);
    expect(r.setFacecamRect!.mock.calls).toEqual([[RECT, CANVAS]]);
  });

  const MARKED = { scene: 'Gaming', canvas: { w: 1920, h: 1080 }, marked: [{ name: 'Face Cam', mark: 'perch' as const, rect: { x: 1408, y: 778, w: 480, h: 270 } }] };
  const NONE = { scene: '', canvas: { w: 0, h: 0 }, marked: [] };
  it('the marked OBS sources told before the renderer exists: the last one is applied when it is built', () => {
    const { s, mount } = stage();
    s.setMarkedSources(NONE);
    s.setMarkedSources(MARKED);
    expect(mount().r.setMarkedSources!.mock.calls).toEqual([[MARKED]]);
  });

  it('the marked OBS sources pass straight through once the renderer exists', () => {
    const { s, mount } = stage();
    const { r } = mount();
    s.setMarkedSources(MARKED);
    s.setMarkedSources(NONE);
    expect(r.setMarkedSources!.mock.calls).toEqual([[MARKED], [NONE]]);
  });

  it('never told, the renderer is never called: it keeps its own defaults (shadow on, the authored box)', () => {
    const { r } = stage().mount();
    expect(r.setStageShadow).not.toHaveBeenCalled();
    expect(r.setFacecamRect).not.toHaveBeenCalled();
    expect(r.setMarkedSources).not.toHaveBeenCalled();
  });
});

describe('one dragon source: the socket names its kind (contract 1)', () => {
  it.each([
    ['?persona=d3&preview=1', 'overlay', 'preview'],
    ['?persona=d3', 'overlay', 'overlay'],
    ['', 'overlay', 'overlay'],
    ['?stage=desktop', 'overlay', 'presenter'],
    ['', 'studio', 'studio'],
  ] as const)('a %s page built as %s connects as %s', (search, source, kind) => {
    const { ws } = stage(search, source).mount();
    expect(ws.url).toBe(`ws://test/avatar?source=${kind}`);
  });
});

describe('one dragon source: the OBS source takes the studio\'s ops (contract 3)', () => {
  it('onStudioOp hears each studio op on the channel as sent, never the renderer; its unsubscribe stops it', () => {
    const { s, mount } = stage('?persona=d3', 'overlay');
    const { r, ws } = mount();
    const got: unknown[] = [];
    const off = s.onStudioOp((op) => got.push(op));
    ws.message({ v: 1, cmd: 'studio', op: { op: 'play', clip: 'tail_flick' } });
    ws.message({ v: 1, cmd: 'studio', op: { op: 'world', world: 'obs_stage_facecam' } });
    off();
    ws.message({ v: 1, cmd: 'studio', op: { op: 'hour', hour: 22 } });
    expect(got).toEqual([{ op: 'play', clip: 'tail_flick' }, { op: 'world', world: 'obs_stage_facecam' }]);
    expect(r.handleCommand).not.toHaveBeenCalled();
  });

  it('a subscriber added before the socket opens still hears the ops (the page subscribes on its first render)', () => {
    const { s, mount } = stage('?persona=d3', 'overlay');
    const got: unknown[] = [];
    s.onStudioOp((op) => got.push(op));
    const { ws } = mount();
    ws.message({ v: 1, cmd: 'studio', op: { op: 'camera', reset: true } });
    expect(got).toEqual([{ op: 'camera', reset: true }]);
  });

  it('the control hooks the mapping calls exist on the OBS source\'s page and reach its renderer', () => {
    const { s, mount } = stage('?persona=d3', 'overlay');
    const { r } = mount();
    for (const k of ['playClip', 'setPreviewHour', 'showcase', 'goToSpot', 'flyTo', 'cameraMove', 'cameraReset'] as const) expect(typeof (s as unknown as Record<string, unknown>)[k], k).toBe('function');
    s.playClip!('tail_flick');
    (s as unknown as { flyTo(x: number, h: number): void }).flyTo(0.5, 1.2);
    s.cameraReset!();
    expect(r.playClip).toHaveBeenCalledWith('tail_flick');
    expect(r.flyTo).toHaveBeenCalledWith(0.5, 1.2);
    expect(r.cameraReset).toHaveBeenCalledTimes(1);
    // The listen hooks stay the preview's: on the OBS source the studio watch relays them (contract 4).
    expect(s.onEngineState).toBeUndefined();
    expect(s.onLoadProgress).toBeUndefined();
  });

  it('setWorld swaps the stage world live on THIS renderer by the load path\'s scene command; null is the page\'s own stage', async () => {
    const cmd = { cmd: 'scene', world: 'http://d/asset?rel=', scene: { manifestVersion: 2, stage: 'obs' }, camera: 'birdseye' };
    h.worldCmd.mockResolvedValue(cmd);
    const { s, mount } = stage('?persona=d3', 'overlay');
    const { r } = mount();
    await s.setWorld!('obs_stage_facecam');
    expect(h.worldCmd).toHaveBeenCalledWith('obs_stage_facecam');
    expect(r.handleCommand).toHaveBeenCalledWith(cmd);
    await s.setWorld!(null);
    expect(r.clearStageWorld).toHaveBeenCalledTimes(1);
  });

  it('setWorld: the last call wins when two resolve out of order; an unknown world changes nothing', async () => {
    let first!: (v: unknown) => void;
    h.worldCmd.mockImplementationOnce(() => new Promise((res) => { first = res; })).mockResolvedValueOnce({ cmd: 'scene', world: 'b' });
    const { s, mount } = stage('?persona=d3', 'overlay');
    const { r } = mount();
    const a = s.setWorld!('a'), b = s.setWorld!('b');
    await b;
    first({ cmd: 'scene', world: 'a' });
    await a;
    expect(r.handleCommand!.mock.calls).toEqual([[{ cmd: 'scene', world: 'b' }]]);
    h.worldCmd.mockResolvedValueOnce(null);
    await s.setWorld!('nowhere');
    expect(r.handleCommand).toHaveBeenCalledTimes(1);
  });

  it('the Studio canvas and the desktop presenter take no studio ops: no hooks, no setWorld', () => {
    for (const [search, source] of [['', 'studio'], ['?stage=desktop', 'overlay']] as const) {
      const { s } = stage(search, source);
      expect(s.playClip).toBeUndefined();
      expect(s.setWorld).toBeUndefined();
    }
  });
});

describe('one dragon source: the OBS source streams its state only while a studio watches (contract 4)', () => {
  const STATE = { energy: 'calm', clip: 'walk', idlePhase: null, reactions: { playing: null, pending: [], cooldownLeft: {}, dropped: 0, expired: 0 }, lastManeuver: null };
  const studioMsgs = (ws: FakeSocket) => ws.sent.filter((m) => /^studio/.test((m as { evt?: string }).evt ?? ''));

  it('unwatched the renderer builds no state and nothing is sent; watched it is sent as studioState; off stops it', () => {
    const { mount } = stage('?persona=d3', 'overlay');
    const { r, ws } = mount();
    ws.open();
    expect(r.state!.wanted()).toBe(false); // the "OBS source never builds it" rule, while unwatched
    ws.message({ v: 1, cmd: 'studioWatch', on: true });
    expect(r.state!.wanted()).toBe(true);
    r.state!.cb(STATE);
    expect(studioMsgs(ws)).toEqual([{ v: 1, evt: 'studioState', ...STATE }]);
    ws.message({ v: 1, cmd: 'studioWatch', on: false });
    expect(r.state!.wanted()).toBe(false);
    r.state!.cb({ ...STATE, clip: 'fly' });
    expect(studioMsgs(ws)).toHaveLength(1);
  });

  it('the preview keeps its own bridge: a studioWatch there sends nothing (it is never an overlay renderer)', () => {
    const { mount } = stage('?persona=d3&preview=1', 'overlay');
    const { r, ws } = mount();
    ws.open();
    ws.message({ v: 1, cmd: 'studioWatch', on: true });
    r.state!.cb(STATE);
    expect(studioMsgs(ws)).toEqual([]);
  });
});

describe('the local apply: a page puts its own scene on its own stage, never through the daemon', () => {
  const SCENE_WORLD = { cmd: 'scene', world: 'cozy-room' } as const;
  const SCENE_PROPS = { cmd: 'scene', props: [] } as const;
  const MOVE = { cmd: 'move', place: 'beside' } as const;
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => { h.post.mockClear(); fetchSpy = vi.fn(async () => { throw new Error('no daemon post on a local apply'); }); vi.stubGlobal('fetch', fetchSpy); });

  it('applies a command to this renderer, as the channel would deliver it, with no fetch', async () => {
    const { s, mount } = stage('?preview=1', 'overlay');
    const { r } = mount();
    await s.apply(SCENE_WORLD as never);
    expect(r.handleCommand!.mock.calls).toEqual([[{ v: 1, ...SCENE_WORLD }]]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.post).not.toHaveBeenCalled();
  });

  it('routes move to the move lane only, the way channelMessage routes it', async () => {
    const { s, mount } = stage('', 'overlay');
    const { r } = mount();
    await s.apply(MOVE as never);
    expect(r.move!.mock.calls).toEqual([[{ v: 1, ...MOVE }]]);
    expect(r.handleCommand).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.post).not.toHaveBeenCalled();
  });

  it('holds calls made before the renderer is built and applies them in order when it is', async () => {
    const { s, mount } = stage('', 'overlay');
    const held = [s.apply(SCENE_WORLD as never), s.apply(SCENE_PROPS as never), s.apply(MOVE as never)];
    const { r } = mount();
    await Promise.all(held);
    expect(r.handleCommand!.mock.calls).toEqual([[{ v: 1, ...SCENE_WORLD }], [{ v: 1, ...SCENE_PROPS }]]);
    expect(r.move!.mock.calls).toEqual([[{ v: 1, ...MOVE }]]);
    expect(r.handleCommand!.mock.invocationCallOrder[1]!).toBeLessThan(r.move!.mock.invocationCallOrder[0]!);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.post).not.toHaveBeenCalled();
  });

  it('a held call is applied once: a remount does not replay it', () => {
    const { s, mount } = stage('', 'overlay');
    void s.apply(SCENE_WORLD as never);
    const first = mount();
    first.dispose();
    h.effects.map(e => e()); // the remount builds a second renderer
    expect(first.r.handleCommand).toHaveBeenCalledTimes(1);
    expect(h.renderers[1]!.handleCommand).not.toHaveBeenCalled();
  });

  it('a renderer that throws on the command does not reject the call (the renderer logs its own failures)', async () => {
    const { s, mount } = stage('', 'overlay');
    const { r } = mount();
    r.handleCommand!.mockImplementation(() => { throw new Error('bad'); });
    await expect(s.apply(SCENE_WORLD as never)).resolves.toBeUndefined();
  });

  it('fire still posts to the daemon', async () => {
    const { s, mount } = stage('', 'overlay');
    mount();
    await s.fire(SCENE_WORLD as never);
    expect(h.post.mock.calls).toEqual([[SCENE_WORLD]]);
  });
});
