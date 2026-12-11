// The render set-up chosen at start (the rendering review's first batch): C1 smoothing by pixel ratio, C2 the pixel
// ratio cap as a setting, P2 low power available and off by default, L2 the studio light as an atmosphere, L3 a
// sharper colour texture on the companion, and M1's readout written at companion load and on the debug switch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { chooseRenderSetup, PIXEL_RATIO_CAP, READOUT_EVERY_MS } from './renderReadout.ts';
import { ATMOSPHERE_ORDER, BUILTIN_ATMOSPHERES } from '../atmospheres.ts';
import { V2Engine } from '../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../companion/v2/testkit.ts';

const made: Array<{ params: Record<string, unknown>; ratio: number }> = [];
/** What the context says it got (null: a double that cannot say). */
let contextAA: boolean | null = null;
vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    info = { render: { calls: 2, triangles: 29989 }, memory: { textures: 4, geometries: 3 } };
    capabilities = { getMaxAnisotropy: () => 16 };
    private rec: { params: Record<string, unknown>; ratio: number };
    constructor(params: Record<string, unknown>) { this.rec = { params, ratio: 0 }; made.push(this.rec); }
    setClearColor() {} setSize() {} render() {}
    setPixelRatio(r: number) { this.rec.ratio = r; }
    getContext() { return contextAA === null ? undefined : { getContextAttributes: () => ({ antialias: contextAA }) }; }
  },
}));

describe('chooseRenderSetup (C1, C2, P2)', () => {
  it('the pixel ratio is the screen ratio capped at 1.5 by default', () => {
    expect(PIXEL_RATIO_CAP).toBe(1.5);
    expect(chooseRenderSetup(1, {}).pixelRatio).toBe(1);
    expect(chooseRenderSetup(1.25, {}).pixelRatio).toBe(1.25);
    expect(chooseRenderSetup(2, {}).pixelRatio).toBe(1.5);
    expect(chooseRenderSetup(3, {}).pixelRatio).toBe(1.5);
  });

  it('the cap is a setting; a cap that is not a positive number is the default', () => {
    expect(chooseRenderSetup(2, { pixelRatioCap: 2 }).pixelRatio).toBe(2);
    expect(chooseRenderSetup(2, { pixelRatioCap: 1 }).pixelRatio).toBe(1);
    expect(chooseRenderSetup(2, { pixelRatioCap: 0 }).pixelRatio).toBe(1.5);
    expect(chooseRenderSetup(2, { pixelRatioCap: Number.NaN }).pixelRatio).toBe(1.5);
    expect(chooseRenderSetup(Number.NaN, {}).pixelRatio).toBe(1);
  });

  it('MSAA is on under pixel ratio 1.5 and off at 1.5 and above', () => {
    expect(chooseRenderSetup(1, {}).antialias).toBe(true);
    expect(chooseRenderSetup(1.25, {}).antialias).toBe(true);
    expect(chooseRenderSetup(1.5, {}).antialias).toBe(false);
    expect(chooseRenderSetup(2, {}).antialias).toBe(false);
    expect(chooseRenderSetup(2, { pixelRatioCap: 1 }).antialias).toBe(true); // capped to 1: the edge needs it again
  });

  it('low power is off by default (no power preference asked) and on only when asked', () => {
    expect(chooseRenderSetup(1, {}).powerPreference).toBeUndefined();
    expect(chooseRenderSetup(1, { lowPower: false }).powerPreference).toBeUndefined();
    expect(chooseRenderSetup(1, { lowPower: true }).powerPreference).toBe('low-power');
  });
});

describe('L2: the studio light as an atmosphere', () => {
  it('a new preset in data: sky fill 1.2, one key 2.2 from front-left-above, one soft rim, no rim pair', () => {
    const p = BUILTIN_ATMOSPHERES.studioLight!;
    expect(p).toBeDefined();
    expect(p.sky).toBe('transparent');
    expect(p.rimLight).toBe(false); // the pair is not added: the one rim is in the list
    const [fill, key, rim, ...rest] = p.lights!;
    expect(rest).toEqual([]);
    expect(fill).toMatchObject({ type: 'hemi', intensity: 1.2 });
    expect(key).toMatchObject({ type: 'dir', intensity: 2.2 });
    // `dir` is where the light travels: from the left (−x), above (+y), the camera's side (+z), so it travels +x, −y, −z.
    expect(key!.dir![0]).toBeGreaterThan(0);
    expect(key!.dir![1]).toBeLessThan(0);
    expect(key!.dir![2]).toBeLessThan(0);
    expect(rim).toMatchObject({ type: 'dir' });
    expect(rim!.intensity!).toBeLessThan(key!.intensity!);
    expect(rim!.dir![2]).toBeGreaterThan(0); // from behind, toward the camera
  });

  it('is added after the existing ones; the old Studio stays selectable and unchanged', () => {
    expect(ATMOSPHERE_ORDER).toEqual(['studio', 'soft', 'sunset', 'night', 'neon', 'horror', 'studioLight']);
    expect(BUILTIN_ATMOSPHERES.studio).toEqual({
      name: 'Studio', sky: 'transparent', rimLight: true,
      lights: [
        { type: 'hemi', sky: '#ffffff', ground: '#3a3a44', intensity: 0.55 },
        { type: 'dir', color: '#ffffff', intensity: 2.0, dir: [-1, -1.4, -1] },
      ],
    });
  });
});

describe('L3: anisotropy on the companion colour texture', () => {
  const withSkin = async () => {
    const { man, clips } = await foxClips();
    const object = await foxSkeleton();
    const map = new THREE.Texture();
    const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map }));
    object.add(mesh);
    return { man, clips, object, map };
  };

  it('dress sets the colour map to the anisotropy it was given', async () => {
    const { man, clips, object, map } = await withSkin();
    const e = new V2Engine(man, clips, object, { anisotropy: 4 });
    e.dress(null);
    expect(map.anisotropy).toBe(4);
  });

  it('no anisotropy given: the texture is left as loaded', async () => {
    const { man, clips, object, map } = await withSkin();
    new V2Engine(man, clips, object).dress(null);
    expect(map.anisotropy).toBe(1);
  });
});

describe('the renderer at start', () => {
  const canvas = () => ({ clientWidth: 1280, clientHeight: 720, width: 0, height: 0, getBoundingClientRect: () => ({ left: 0, top: 0 }) }) as unknown as HTMLCanvasElement;
  beforeEach(() => {
    made.length = 0;
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('a 1x screen: MSAA on, ratio 1, no power preference', () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    new AvatarRenderer(canvas(), { ambient: false });
    expect(made[0]!.params.antialias).toBe(true);
    expect('powerPreference' in made[0]!.params).toBe(false);
    expect(made[0]!.ratio).toBe(1);
  });

  it('the readout says MSAA as the context got it, and the choice when the context cannot say', () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    contextAA = true; // a browser that smooths whatever was asked
    expect(new AvatarRenderer(canvas(), { ambient: false }).renderReadout().msaa).toBe(true);
    contextAA = null;
    expect(new AvatarRenderer(canvas(), { ambient: false }).renderReadout().msaa).toBe(false);
  });

  it('a 2x screen: MSAA off, ratio capped at 1.5; the cap and low power are RendererOptions', () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    new AvatarRenderer(canvas(), { ambient: false });
    expect(made[0]!.params.antialias).toBe(false);
    expect(made[0]!.ratio).toBe(1.5);
    new AvatarRenderer(canvas(), { ambient: false, pixelRatioCap: 2, lowPower: true });
    expect(made[1]!.ratio).toBe(2);
    expect(made[1]!.params.powerPreference).toBe('low-power');
  });
});

describe('M1: the readout in the log', () => {
  const CARD = {
    id: 'fixture', baseLoop: 'idle',
    behaviour: {
      version: 1, fidgets: [], gapSeconds: [30, 60], fades: { fidget: 0.3, return: 0.3, interrupt: 0.25, interruptReturn: 0.4 },
      interrupts: { follow: 'idle' }, interruptQueue: 1,
      stage: { heightPx: 240, offstageSeconds: [2, 6], returns: { ground: ['walk-in'], air: ['fly-in'], resize: ['walk-in'] } },
    },
    clips: [{ name: 'idle', owns: [] }],
  };
  const model = () => {
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.7, 1), new THREE.MeshBasicMaterial()));
    return { scene, animations: [new THREE.AnimationClip('idle', 4, [new THREE.NumberKeyframeTrack('.position[x]', [0, 4], [0, 0])])] };
  };
  type Internals = { loadProp: (item: { id: string; url: string; pos?: [number, number, number]; creatureUrl?: string }) => Promise<void> };
  let frame: FrameRequestCallback;
  let now = 1000;
  let lines: string[];
  const wake = (r: AvatarRenderer) => (r as unknown as { wakeFrames: () => void }).wakeFrames();

  const start = async (opts: { renderReadout?: boolean } = {}) => {
    lines = [];
    const canvas = { clientWidth: 1280, clientHeight: 720, width: 0, height: 0, getBoundingClientRect: () => ({ left: 0, top: 0 }) } as unknown as HTMLCanvasElement;
    const r = new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: obsPresenter(), ...opts, callbacks: { onLog: (_l, msg) => { if (msg.startsWith('render readout')) lines.push(msg); } } });
    await (r as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' });
    return r;
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { frame = cb; return 1; }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => CARD })));
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
    vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / 60);
    vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(model() as never);
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('written once at companion load, on the first frame drawn with it; not again with the switch off', async () => {
    const r = await start();
    frame(now);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^render readout \(companion load\): draws 2, triangles 29989, textures 4, geometries 3, canvas \d+x\d+ \(\d+ px\), pixel ratio 1, draw mean [\d.]+ ms worst [\d.]+ ms over 10 s \(\d+ draws\), msaa on, power default$/);
    for (let i = 0; i < 5; i++) { now += READOUT_EVERY_MS; wake(r); frame(now); }
    expect(lines).toHaveLength(1);
    expect(r.renderReadout().draws).toBe(2); // the record is always readable
  });

  it('the debug switch writes it every 10 s while frames are drawn', async () => {
    const r = await start({ renderReadout: true });
    // The renderer's first frame (drawn as it starts, before the companion) writes the switch's first line.
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^render readout \(debug\)/);
    frame(now);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^render readout \(companion load\)/);
    now += READOUT_EVERY_MS / 2; wake(r); frame(now);
    expect(lines).toHaveLength(2);
    now += READOUT_EVERY_MS / 2; wake(r); frame(now);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatch(/^render readout \(debug\)/);
    r.setRenderReadout(false);
    now += READOUT_EVERY_MS; wake(r); frame(now);
    expect(lines).toHaveLength(3);
  });
});
