// The talk box: a click on the companion is a poke. On the real renderer with the
// Fox placed as the overlay places it (renderer.alertsV2.test.ts's harness), `poke()` cuts in at once with the
// manifest's own `alerts.reactions.poke`, else the mention's reaction, and never the default celebration (a bow, a twirl
// or a dance); it waits for no voice and flashes no alert face. `talkAnchor()` gives the page where the head is, in the
// page's pixels, and whether the body is on stage. The stage hook passes both through for the presenter page. Only the
// GPU (a stub WebGLRenderer) and the network (the library read from disk) are replaced.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { foxModel } from '../companion/v2/testkit.ts';
import { reactionNames } from '../companion/v2/celebrations.ts';
import type { AvatarCommand } from '@nakama/contracts/avatar';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    domElement = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() {} setViewport() {} setScissor() {} setScissorTest() {}
  },
}));
// The stage hook is checked here as a one-render stand-in (useAvatarStage.test.ts's way): the renderer above uses no React.
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => undefined],
  useRef: (init: unknown) => ({ current: init }),
  useCallback: (fn: unknown) => fn,
  useEffect: () => undefined,
}));
import { useAvatarStage } from '../useAvatarStage.ts';
import { plainObsStage } from '../stage/worlds.testkit.ts';

const LIB = new URL('../../../../../library/', import.meta.url);
const AT = 'http://library.test/';
const FOX_REL = 'companions/ground-quadruped/fox/companion.json';
const FPS = 30;
const PAGE = { left: 100, top: 50 }; // where the canvas sits on the page

type FoxAlerts = { reactions: Record<string, string | string[]> };
const FOX = JSON.parse(readFileSync(new URL(FOX_REL, LIB), 'utf8')) as { alerts: FoxAlerts };
const MENTION = reactionNames(FOX.alerts.reactions.mention);
const DEFAULT = reactionNames(FOX.alerts.reactions.follow);

type Internals = {
  loop(): void;
  placedProps: Map<string, { engine: unknown }>;
  loadProps(items: unknown[]): void;
  stageHost: { talkAnchor(): { x: number; y: number; onStage: boolean } | null; engine: { state: { clip: string } } | null };
};

const clipCache = new Map<string, Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>>();
const parseFile = (rel: string) => {
  const b = readFileSync(new URL(rel, LIB));
  return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
};

/** The fox on the OBS stage; `reactions` replaces its manifest's reactions (a companion with its own poke). */
async function boot(reactions?: Record<string, string | string[]>) {
  vi.stubGlobal('window', { devicePixelRatio: 1, location: { search: '' }, setTimeout, clearTimeout });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    try {
      const rel = url.slice(AT.length), text = readFileSync(new URL(rel, LIB), 'utf8');
      const body = JSON.parse(text);
      if (reactions && rel === FOX_REL) body.alerts.reactions = reactions;
      return { ok: true, status: 200, json: async () => body };
    } catch { return { ok: false, status: 404, json: async () => null }; }
  }));
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  const thinking = vi.spyOn(AvatarRenderer.prototype as never as { setThinking(on: boolean): void }, 'setThinking').mockImplementation(() => {});
  const face = vi.spyOn(AvatarRenderer.prototype as never as { flashAlertMood(...a: unknown[]): void }, 'flashAlertMood');
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / FPS);
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new THREE.Texture());
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async (url: string) => {
    const rel = url.slice(AT.length);
    if (rel.includes('/model/')) return { scene: await foxModel(), animations: [] } as never;
    if (!clipCache.has(rel)) clipCache.set(rel, parseFile(rel));
    const g = await clipCache.get(rel)!;
    return { scene: g.scene, animations: g.animations.map((c) => c.clone()) } as never;
  });
  const world = plainObsStage();
  const canvas = { clientWidth: 1920, clientHeight: 1080, getBoundingClientRect: () => ({ ...PAGE, right: PAGE.left + 1920, bottom: PAGE.top + 1080, width: 1920, height: 1080 }) };
  const renderer = renderers.keep(new AvatarRenderer(canvas as unknown as HTMLCanvasElement, { framing: 'full', ambient: false, stage: obsPresenter(world) }));
  const r = renderer as unknown as Internals;
  renderer.resize();
  r.loadProps([{ id: 'fox', url: `${AT}${FOX_REL}`, creatureUrl: `${AT}${FOX_REL}`, pos: [0, 0, 0], facing: 0 }]);
  await vi.waitFor(() => expect(r.placedProps.get('fox')?.engine).toBeTruthy(), { timeout: 60_000 });
  for (let f = 0; f < FPS; f++) r.loop();
  /** The clips the engine plays over the next `seconds`. */
  const film = (seconds: number) => { const out: string[] = []; for (let f = 0; f < seconds * FPS; f++) { r.loop(); out.push(r.stageHost.engine!.state.clip); } return out; };
  return { renderer, r, film, thinking, face };
}
const renderers = haltedRenderers();
afterEach(() => { renderers.haltAll(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a poke on the on-screen v2 companion', () => {
  it('RED: poke() plays one of the mention\'s reactions at once, and never the default celebration', async () => {
    const { renderer, film } = await boot();
    expect(FOX.alerts.reactions).not.toHaveProperty('poke');
    renderer.poke();
    const clips = film(1);
    expect(clips.slice(0, 3).some((c) => MENTION.includes(c))).toBe(true); // it cuts in: within the first frames
    expect(clips.some((c) => DEFAULT.includes(c))).toBe(false);
  }, 90_000);

  it('RED: a poke waits for no voice and flashes no alert face, even when a line is said to follow', async () => {
    const { renderer, film, thinking, face } = await boot();
    renderer.handleCommand({ v: 1, cmd: 'intent', id: 't_poke', kind: 'poke', speak: true } as AvatarCommand);
    expect(film(0.2).some((c) => MENTION.includes(c))).toBe(true);
    expect(thinking).not.toHaveBeenCalledWith(true);
    expect(face).not.toHaveBeenCalled();
  }, 90_000);

  it('RED: a companion with its own poke plays it, not the mention\'s', async () => {
    const own = 'event_cheer';
    const { renderer, film } = await boot({ ...FOX.alerts.reactions, poke: own });
    renderer.poke();
    const clips = film(1);
    expect(clips).toContain(own);
    expect(clips.some((c) => MENTION.includes(c))).toBe(false);
  }, 90_000);
});

describe('talkAnchor: where the head is, for the page', () => {
  it('RED: the stage\'s crown moved by where the canvas sits on the page, and on stage', async () => {
    const { renderer, r } = await boot();
    const stage = r.stageHost.talkAnchor()!, page = renderer.talkAnchor()!;
    expect(stage).not.toBeNull();
    expect(page.x).toBeCloseTo(stage.x + PAGE.left, 6);
    expect(page.y).toBeCloseTo(stage.y + PAGE.top, 6);
    expect(page.onStage).toBe(true);
    expect(page.y).toBeGreaterThan(PAGE.top);
    expect(page.y).toBeLessThan(PAGE.top + 1080);
  }, 90_000);
});

describe('the stage hook passes both through (the presenter page\'s seam)', () => {
  it('RED: useAvatarStage exposes poke() and talkAnchor(); before a renderer exists they do nothing and read null', () => {
    vi.stubGlobal('window', { location: { search: '' }, screen: { width: 1920, height: 1080, availHeight: 1040 } });
    const s = useAvatarStage({ source: 'overlay', canvasRef: { current: {} as HTMLCanvasElement }, personaId: undefined, framing: 'full', helpers: false });
    expect(typeof s.poke).toBe('function');
    expect(typeof s.talkAnchor).toBe('function');
    expect(() => s.poke()).not.toThrow();
    expect(s.talkAnchor()).toBeNull();
  });
});
