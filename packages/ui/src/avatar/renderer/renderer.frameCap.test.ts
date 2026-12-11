// The renderer's frame cap (contract C1): `setFrameCap(fps)` takes a number (the app owns the
// 30/60 choice) and the governor clamps every mode to it, awake and full rate included; a still companion still asks
// for no frame at all; a renderer with no governed companion (the moments before the companion loads) keeps the
// cap too. A display that runs a frame every millisecond shows the cap plainly.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() { draws++; }
  },
}));

type Internals = { loadProp: (item: { id: string; url: string; pos?: [number, number, number]; creatureUrl?: string }) => Promise<void> };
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

let pending: FrameRequestCallback | null = null;
let rafs = 0;
let draws = 0;
let now = 1000;

const canvas = () => ({ clientWidth: 1280, clientHeight: 720, getBoundingClientRect: () => ({ left: 0, top: 0 }) } as unknown as HTMLCanvasElement);
const make = () => new AvatarRenderer(canvas(), { framing: 'full', ambient: false, stage: obsPresenter() });
const placed = async (engine: AvatarRenderer) => { await (engine as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' }); };

/** A display with a frame every `vsyncMs` (1: every millisecond): run `ms` of it (timers each ms, animation frames on the display's beat). */
function run(ms: number, vsyncMs = 1): void {
  for (let i = 0; i < ms; i++) {
    now += 1;
    vi.advanceTimersByTime(1);
    if (now % vsyncMs) continue;
    const cb = pending; pending = null;
    cb?.(now);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { pending = cb; rafs++; return rafs; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => CARD })));
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / 60);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(model() as never);
  pending = null; rafs = 0; draws = 0; now = 1000;
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('setFrameCap', () => {
  it('uncapped, awake draws every display frame (the baseline the cap clamps)', async () => {
    const engine = make();
    await placed(engine);
    expect(engine.setFrameCap(Infinity)).toBe(true);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never); // a wake: full rate
    draws = 0;
    run(1000);
    expect(draws).toBeGreaterThan(900);
  });

  it('at 30, awake draws about 30 frames a second, never two closer than the cap', async () => {
    const engine = make();
    await placed(engine);
    expect(engine.setFrameCap(30)).toBe(true);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    draws = 0;
    run(1000);
    expect(draws).toBeGreaterThanOrEqual(28);
    expect(draws).toBeLessThanOrEqual(31);
  });

  it('at 60, about 60', async () => {
    const engine = make();
    await placed(engine);
    engine.setFrameCap(60);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    draws = 0;
    run(1000);
    expect(draws).toBeGreaterThanOrEqual(56);
    expect(draws).toBeLessThanOrEqual(61);
  });

  // The display's own frame interval is measured from animation frames asked back to back, never from frames the cap
  // spaced out: a 60 cap once read its own 16 ms beat as a 60 Hz display and drew every display frame (240 on a 240 Hz screen).
  it.each([
    ['240 Hz', 4],
    ['120 Hz', 8],
    ['60 Hz', 16],
  ])('at 60 on a %s display, about 60 and never more', async (_name, vsyncMs) => {
    const engine = make();
    await placed(engine);
    engine.setFrameCap(60);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    run(1000, vsyncMs); // the beat is learned
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    draws = 0;
    run(1000, vsyncMs);
    expect(draws).toBeGreaterThanOrEqual(50);
    expect(draws).toBeLessThanOrEqual(61);
  });

  it.each([
    ['120 Hz', 8],
    ['60 Hz', 16],
  ])('a 60 cap on a %s display learns the display\'s beat, not its own', async (_name, vsyncMs) => {
    const engine = make();
    await placed(engine);
    engine.setFrameCap(60);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    run(500, vsyncMs);
    expect((engine as unknown as { vsyncMs: number }).vsyncMs).toBeCloseTo(vsyncMs, 0);
  });

  it('uncapped on a 120 Hz display, awake draws every display frame', async () => {
    const engine = make();
    await placed(engine);
    engine.setFrameCap(Infinity);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    draws = 0;
    run(1000, 8);
    expect(draws).toBeGreaterThan(115);
  });

  // Was "asks for no frame and draws nothing". Always the set rate: a
  // still companion draws at the cap like a moving one, and never faster.
  it('a still companion at a 30 cap draws 30 a second, never faster', async () => {
    const engine = make();
    await placed(engine);
    engine.setFrameCap(30);
    run(5000); // past every wake: still
    const d = draws;
    run(5000);
    expect(draws - d).toBeGreaterThanOrEqual(148);
    expect(draws - d).toBeLessThanOrEqual(151);
  });

  it('set before the companion loads, it holds once it does; with no governed companion it caps the loop too', async () => {
    const engine = make();
    expect(engine.setFrameCap(30)).toBe(true);
    draws = 0;
    run(1000); // no companion yet: the ungoverned loop, capped
    expect(draws).toBeLessThanOrEqual(31);
    expect(draws).toBeGreaterThanOrEqual(28);
    await placed(engine);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    draws = 0;
    run(1000);
    expect(draws).toBeLessThanOrEqual(31);
  });

  it('refuses a cap that is not a positive number, keeping the one it has', async () => {
    const engine = make();
    await placed(engine);
    engine.setFrameCap(30);
    expect(engine.setFrameCap(0)).toBe(false);
    expect(engine.setFrameCap(Number.NaN)).toBe(false);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    draws = 0;
    run(1000);
    expect(draws).toBeLessThanOrEqual(31);
  });
});
