// The fox stays in the picture: a headless film
// of the real renderer on the plain OBS stage's presenter (its world manifest, 1920x1080), the fox placed as the overlay
// places it, the renderer's own loop and camera. Every sampled frame projects the fox's skinned box through that camera;
// a frame counts as out when any corner leaves the picture. 60 s on `lively`, then 60 s on `idle`. Only the GPU (a stub
// WebGLRenderer) and the network (the library read from disk) are replaced. Every file it reads is tracked in git.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { foxModel } from '../companion/v2/testkit.ts';
import type { CompanionEnergy } from '@nakama/contracts/avatar';
import { plainObsStage } from '../stage/worlds.testkit.ts';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    domElement = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() {} setViewport() {} setScissor() {} setScissorTest() {}
  },
}));

const LIB = new URL('../../../../../library/', import.meta.url);
const AT = 'http://library.test/';
const FOX_REL = 'companions/ground-quadruped/fox/companion.json';
const W = Number(process.env.FILM_W ?? 1920), H = Number(process.env.FILM_H ?? 1080), FPS = 30, SECONDS = Number(process.env.FILM_SECONDS ?? 60), SAMPLE_EVERY = 2;

type Internals = { loop(): void; camera: THREE.PerspectiveCamera; placedProps: Map<string, { object: THREE.Object3D; engine: unknown }>; loadProps(items: unknown[]): void; stageHost: { setEnergy(e: CompanionEnergy, r: 'everywhere'): void; engine: { state: { clip: string } } | null; leaveStage(edge?: 'left' | 'right'): { ok: boolean }; comeBack(): boolean; v2Presence: { away: string | null } | null; v2Frame: { groundLinePx: number } | null } };

const clipCache = new Map<string, Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>>();
const parseFile = (rel: string) => {
  const b = readFileSync(new URL(rel, LIB));
  return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
};

let engine: AvatarRenderer;
let r: Internals;
beforeEach(() => {
  vi.stubGlobal('window', { devicePixelRatio: 1, location: { search: '' }, setTimeout, clearTimeout });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    try { const text = readFileSync(new URL(url.slice(AT.length), LIB), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(text) }; }
    catch { return { ok: false, status: 404, json: async () => null }; }
  }));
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
  const world = plainObsStage();
  engine = renderers.keep(new AvatarRenderer({ clientWidth: W, clientHeight: H } as HTMLCanvasElement, { framing: 'full', ambient: false, stage: obsPresenter(world) }));
  r = engine as unknown as Internals;
  engine.resize();
});
const renderers = haltedRenderers();
afterEach(() => { renderers.haltAll(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The fox's skinned box projected through the renderer's camera: the picture fractions it covers. */
function onScreen(object: THREE.Object3D, camera: THREE.PerspectiveCamera): { out: boolean; minX: number; maxX: number; minY: number; maxY: number } {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object, true);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, behind = false;
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const p = new THREE.Vector3(x, y, z).project(camera);
    if (p.z > 1 || p.z < -1) behind = true;
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return { out: behind || minX < -1 || maxX > 1 || minY < -1 || maxY > 1, minX, maxX, minY, maxY };
}

interface Film { frames: number; out: number; firstOutS: number | null; heightFrac: number; clips: Set<string>; margin: number }
function film(object: THREE.Object3D, seconds: number): Film {
  const res: Film = { frames: 0, out: 0, firstOutS: null, heightFrac: 0, clips: new Set(), margin: Infinity };
  for (let f = 0; f < seconds * FPS; f++) {
    r.loop();
    res.clips.add(r.stageHost.engine?.state.clip ?? '?');
    if (f % SAMPLE_EVERY) continue;
    const s = onScreen(object, r.camera);
    res.frames++;
    res.margin = Math.min(res.margin, 1 - s.maxX, s.minX + 1, 1 - s.maxY, s.minY + 1);
    if (s.out) { res.out++; res.firstOutS ??= f / FPS; }
    if (f === 0) res.heightFrac = (s.maxY - s.minY) / 2;
  }
  return res;
}

describe('the fox on the plain OBS stage stays in the picture', { timeout: 600_000 }, () => {
  it('60 s on lively, then 60 s on idle: every sampled frame keeps its whole box in the frame', async () => {
    r.loadProps([{ id: 'fox', url: `${AT}${FOX_REL}`, creatureUrl: `${AT}${FOX_REL}`, pos: [0, 0, 0], facing: 0 }]);
    await vi.waitFor(() => expect(r.placedProps.get('fox')?.engine).toBeTruthy(), { timeout: 60_000 });
    const fox = r.placedProps.get('fox')!.object;
    r.stageHost.setEnergy('lively', 'everywhere');
    const lively = film(fox, SECONDS);
    r.stageHost.setEnergy('idle', 'everywhere');
    const idle = film(fox, SECONDS);
    for (const [name, f] of [['lively', lively], ['idle', idle]] as const) {
      console.log(`FILM ${name}: ${f.frames} sampled frames, ${f.out} out of frame, first out at ${f.firstOutS === null ? 'never' : `${f.firstOutS.toFixed(2)} s`}; standing height ${(f.heightFrac * 100).toFixed(1)}% of the frame (${Math.round(f.heightFrac * H)} px of ${H}); ${f.clips.size} clips played; closest to an edge ${(f.margin * 50).toFixed(1)}% of the frame`);
    }
    expect(lively.out).toBe(0);
    expect(idle.out).toBe(0);
  });

  // The streamer's design (2026-11-14): "hide" takes it out of the picture on purpose and it stays out until called back; then
  // it walks home and the leash keeps it in again. The floor is the scene's: the bottom 5% of the canvas.
  it('"hide" and back: every sampled frame wholly out while it is away, wholly in once it is home', async () => {
    r.loadProps([{ id: 'fox', url: `${AT}${FOX_REL}`, creatureUrl: `${AT}${FOX_REL}`, pos: [0, 0, 0], facing: 0 }]);
    await vi.waitFor(() => expect(r.placedProps.get('fox')?.engine).toBeTruthy(), { timeout: 60_000 });
    const fox = r.placedProps.get('fox')!.object;
    r.stageHost.setEnergy('lively', 'everywhere');
    expect(r.stageHost.v2Frame!.groundLinePx).toBe(Math.round(0.05 * H));
    film(fox, 10);
    expect(r.stageHost.leaveStage('left').ok).toBe(true);
    let f = 0;
    while (r.stageHost.v2Presence?.away !== 'out' && f++ < 30 * FPS) r.loop();
    expect(r.stageHost.v2Presence?.away).toBe('out');
    const away = film(fox, 30);
    expect(r.stageHost.comeBack()).toBe(true);
    f = 0;
    while (r.stageHost.v2Presence?.away !== null && f++ < 30 * FPS) r.loop();
    expect(r.stageHost.v2Presence?.away).toBeNull();
    const back = film(fox, 30);
    console.log(`FILM hide: ${away.frames} sampled frames away, ${away.frames - away.out} of them in the picture; back home: ${back.frames} sampled, ${back.out} out`);
    expect(away.out).toBe(away.frames);
    expect(back.out).toBe(0);
  });

  // Port S6a: the renderer's raw play / action / locomote reach the v2 engine through the stage's one adapter, never a v1 path.
  it('raw play, action and locomote go to the v2 engine; the v1 paths are never called', async () => {
    r.loadProps([{ id: 'fox', url: `${AT}${FOX_REL}`, creatureUrl: `${AT}${FOX_REL}`, pos: [0, 0, 0], facing: 0 }]);
    await vi.waitFor(() => expect(r.placedProps.get('fox')?.engine).toBeTruthy(), { timeout: 60_000 });
    const v1Play = vi.spyOn(AvatarRenderer.prototype as never as { triggerAction(n: string): void }, 'triggerAction');
    const v1Action = vi.spyOn(AvatarRenderer.prototype, 'playAction');
    const v1Walk = vi.spyOn(AvatarRenderer.prototype, 'walkTo');
    const e = r.stageHost.engine as never as { state: { clip: string; x: number }; going: boolean };
    const until = (done: () => boolean) => { for (let f = 0; f < 20 * FPS && !done(); f++) r.loop(); return done(); };
    engine.handleCommand({ v: 1, cmd: 'play', clip: 'dance' });
    expect(until(() => e.state.clip === 'dance')).toBe(true);
    engine.handleCommand({ v: 1, cmd: 'action', group: 'sit' });
    expect(until(() => e.state.clip === 'sit')).toBe(true);
    engine.handleCommand({ v: 1, cmd: 'locomote', to: [0.4, 0] });
    expect(e.going).toBe(true);
    expect(until(() => !e.going)).toBe(true);
    expect(e.state.x).toBeCloseTo(0.4, 1);
    engine.handleCommand({ v: 1, cmd: 'play', clip: 'nope' }); // refused by the adapter, still never the v1 path
    expect(v1Play).not.toHaveBeenCalled();
    expect(v1Action).not.toHaveBeenCalled();
    expect(v1Walk).not.toHaveBeenCalled();
  });

  // The renderer's own sprite, through
  // its camera, sits over the fox's head and follows it; before the card it stayed where it was made (the scene's foot).
  it('the speech bubble rides over the fox\'s head and follows it as it walks', async () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) }); // the cloud's drawing needs a DOM
    r.loadProps([{ id: 'fox', url: `${AT}${FOX_REL}`, creatureUrl: `${AT}${FOX_REL}`, pos: [0, 0, 0], facing: 0 }]);
    await vi.waitFor(() => expect(r.placedProps.get('fox')?.engine).toBeTruthy(), { timeout: 60_000 });
    const fox = r.placedProps.get('fox')!.object, sprite = () => (engine as never as { thinkBubble: THREE.Sprite | null }).thinkBubble!;
    const e = r.stageHost.engine as never as { crownAt(v: THREE.Vector3): THREE.Vector3; going: boolean };
    const check = () => {
      const s = sprite().position.clone().project(r.camera), crown = e.crownAt(new THREE.Vector3()).project(r.camera), box = onScreen(fox, r.camera);
      expect(sprite().visible).toBe(true);
      expect(s.y).toBeGreaterThan(crown.y); // above the head (NDC y up)
      expect(s.y).toBeGreaterThan(box.maxY - 0.05); // over the body, not at the scene's foot
      expect(Math.abs(s.x - crown.x)).toBeLessThan(0.05); // centred over it (words)
      return s.x;
    };
    engine.setThinking(true, 'hello there');
    for (let f = 0; f < 10; f++) r.loop();
    const x0 = check();
    engine.handleCommand({ v: 1, cmd: 'locomote', to: [0.4, 0] });
    for (let f = 0; f < 20 * FPS && e.going; f++) r.loop();
    engine.setThinking(true, 'hello there'); // re-asserted: the safety timeout is the CLI's, not this walk's
    r.loop();
    expect(check() - x0).toBeGreaterThan(0.1); // it walked right, and the bubble came with it
  });
});
