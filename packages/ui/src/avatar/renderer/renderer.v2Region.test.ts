// The idle canvas (C8), the renderer's side: the real renderer with the fox placed as the desktop window
// places it, on a 3840x2160 stage at 125 % scaling. A v2 companion is drawn on the small canvas and on demand; the click-through
// hit test answers in stage pixels while the canvas is only a region of the stage; the idle rate reaches the stage.
// Only the GPU (a stub WebGLRenderer) and the network (the library read from disk) are replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';
import { desktopPresenter, stubDesktopFeed } from '../stage/presenters/desktopPresenter.ts';
import { foxModel } from '../companion/v2/testkit.ts';

const sizes: Array<[number, number]> = [];
vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    domElement = {};
    setClearColor() {} setPixelRatio() {} render() {} setViewport() {} setScissor() {} setScissorTest() {}
    setSize(w: number, h: number) { sizes.push([w, h]); }
  },
}));

const LIB = new URL('../../../../../library/', import.meta.url);
const AT = 'http://library.test/';
const FOX_REL = 'companions/ground-quadruped/fox/companion.json';
const W = 3840 / 1.25, H = 2160 / 1.25, DPR = 1.25; // a 3840x2160 screen at 125 % scaling: the page's own pixels
const FPS = 60;

type Internals = {
  loop(): void; check(): void;
  placedProps: Map<string, { engine: unknown; object: THREE.Object3D }>;
  loadProps(items: unknown[]): void;
  hitsAnyBox(x: number, y: number): boolean;
  hitBoxes: unknown;
  regionOn: boolean;
  camera: THREE.PerspectiveCamera;
  stageHost: { governs: boolean; v2Pace: { mode: string; restFps: number } | null; region(s: { widthPx: number; heightPx: number }): { x: number; y: number; w: number; h: number } | null; engine: { play(n: string): { ok: boolean }; hold(on: boolean): void; state: { clip: string }; underWay(): unknown } };
};

const clipCache = new Map<string, Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>>();
const parseFile = (rel: string) => {
  const b = readFileSync(new URL(rel, LIB));
  return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
};

let renderer: AvatarRenderer;
let r: Internals;
let now = 1000;
const style: Record<string, string> = {};
let parentSize = { w: W, h: H };

async function place(): Promise<void> {
  const parent = { get clientWidth() { return parentSize.w; }, get clientHeight() { return parentSize.h; }, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  // The canvas fills its container until the region sizes it (its client size follows the style then).
  const canvas = {
    style, parentElement: parent,
    get clientWidth() { return style.width ? parseFloat(style.width) : W; },
    get clientHeight() { return style.height ? parseFloat(style.height) : H; },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement;
  renderer = renderers.keep(new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: desktopPresenter(stubDesktopFeed({ widthPx: W, heightPx: H })) }));
  r = renderer as unknown as Internals;
  renderer.resize();
  r.loadProps([{ id: 'fox', url: `${AT}${FOX_REL}`, creatureUrl: `${AT}${FOX_REL}`, pos: [0, 0, 0], facing: 0 }]);
  await vi.waitFor(() => expect(r.placedProps.get('fox')?.engine).toBeTruthy(), { timeout: 60_000 });
  r.stageHost.engine.hold(true);
  expect(r.stageHost.engine.play('sit').ok).toBe(true);
  for (let f = 0; f < FPS * 8; f++) { now += 1000 / FPS; r.loop(); }
}

beforeEach(async () => {
  now = 1000; sizes.length = 0; parentSize = { w: W, h: H };
  for (const k of Object.keys(style)) delete style[k];
  vi.stubGlobal('window', { devicePixelRatio: DPR, location: { search: '' }, setTimeout, clearTimeout });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    try { const text = readFileSync(new URL(url.slice(AT.length), LIB), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(text) }; }
    catch { return { ok: false, status: 404, json: async () => null }; }
  }));
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / FPS);
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new THREE.Texture());
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async (url: string) => {
    const rel = url.slice(AT.length);
    if (rel.includes('/model/')) return { scene: await foxModel(), animations: [] } as never;
    if (!clipCache.has(rel)) clipCache.set(rel, parseFile(rel));
    const g = await clipCache.get(rel)!;
    return { scene: g.scene, animations: g.animations.map((c) => c.clone()) } as never;
  });
}, 90_000);
const renderers = haltedRenderers();
afterEach(() => { renderers.haltAll(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a v2 companion in the renderer: the small canvas and the governor', () => {
  it('is governed, and drawn on a canvas a small part of the stage, moved under it on whole device pixels', async () => {
    await place();
    expect(r.stageHost.governs).toBe(true);
    expect(r.regionOn).toBe(true);
    const [w, h] = sizes.at(-1)!;
    expect(w * h).toBeLessThan(W * H / 12);
    expect(style.width).toBe(`${w}px`);
    expect(style.height).toBe(`${h}px`);
    const m = /^translate\(([\d.]+)px, ([\d.]+)px\)$/.exec(style.transform ?? '');
    expect(m).not.toBeNull();
    // At 125 % a whole page pixel is 1.25 device pixels: the canvas sits on a whole device pixel, so it is never resampled.
    for (const v of [m![1]!, m![2]!]) expect(Math.abs(parseFloat(v) * DPR - Math.round(parseFloat(v) * DPR))).toBeLessThan(1e-6);
    expect(r.camera.view?.enabled).toBe(true);
    expect(r.camera.view?.fullWidth).toBe(W);
    expect(r.camera.view?.width).toBe(w);
  }, 120_000);

  it('the hit test answers on the body in the page\'s pixels while the canvas is only a region', async () => {
    await place();
    const box = r.stageHost.region({ widthPx: W, heightPx: H })!;
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    expect(renderer.hitTest(cx, cy)).toBe(true);
    expect(renderer.hitTest(30, 30)).toBe(false);
    expect(renderer.hitTest(W - 30, H / 2)).toBe(false);
  }, 120_000);

  it('the placed objects\' boxes are kept in stage pixels while the canvas is only a region (hitsAnyBox)', async () => {
    await place();
    const box = r.stageHost.region({ widthPx: W, heightPx: H })!;
    r.hitBoxes = null;
    expect(r.hitsAnyBox(box.x + box.w / 2, box.y + box.h * 0.7)).toBe(true); // on the body, where it is on the stage
    expect(r.hitsAnyBox(box.w / 2, box.h * 0.7)).toBe(false); // not where it is on the small canvas
  }, 120_000);

  it('a page whose canvas has no box the size of the stage round it keeps the whole canvas (nothing is cut)', async () => {
    parentSize = { w: 0, h: 0 }; // the canvas is the page's direct child: its parent has no size of its own
    await place();
    expect(r.regionOn).toBe(false);
    expect(r.stageHost.governs).toBe(true); // the rate is still governed
  }, 120_000);

  it('the idle rate reaches the stage; a refused one changes nothing', async () => {
    await place();
    expect(renderer.setIdleFps(15)).toBe(true);
    expect(r.stageHost.engine.play('stand').ok).toBe(true);
    for (let f = 0; f < FPS * 8; f++) { now += 1000 / FPS; r.loop(); }
    const seen = new Set<number>();
    for (let f = 0; f < FPS * 10; f++) { now += 1000 / FPS; r.loop(); const p = r.stageHost.v2Pace!; if (r.stageHost.engine.state.clip === 'stand' && p.mode === 'rest') seen.add(p.restFps); }
    expect([...seen].sort()).toContain(15);
    expect(renderer.setIdleFps(0)).toBe(false);
    expect(renderer.setIdleFps(null)).toBe(true);
  }, 120_000);
});
