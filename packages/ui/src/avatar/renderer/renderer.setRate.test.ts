// Always the set rate: the frame rate stays at the one the user set, even while the companion rests. A companion
// standing still draws at the user's frame cap, the same
// as when it moves, so a dip on the FPS counter is a real dip. The cap still holds (never faster), dormant still draws
// nothing, and the governor still sees only the draws it asked for (its budget does not shed the breath or the gaze).
// A simulated 240 Hz display: every display frame advances the clock, fires the due timers and runs the asked frame.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';

const g = vi.hoisted(() => ({ draws: 0 }));
vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() { g.draws++; } dispose() {}
  },
}));

type Internals = {
  loadProp: (item: { id: string; url: string; pos?: [number, number, number]; creatureUrl?: string }) => Promise<void>;
  stageHost: { needsDraw(now: number): boolean; shed: string[]; governs: boolean };
};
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

const DISPLAY_HZ = 240;
let pending: FrameRequestCallback | null = null;
let now = 1000;
let engine: AvatarRenderer;
const renderers = haltedRenderers();

/** `ms` of a 240 Hz display: the clock moves a display frame, the due timers fire, then the asked frame runs. */
function run(ms: number): void {
  const step = 1000 / DISPLAY_HZ;
  const end = now + ms;
  while (now < end - 1e-9) {
    now += step;
    vi.advanceTimersByTime(step);
    if (pending) { const cb = pending; pending = null; cb(now); }
  }
}
/** Frames drawn over the next `ms`. */
function drawsOver(ms: number): number {
  const before = g.draws;
  run(ms);
  return g.draws - before;
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { pending = cb; return 1; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn(() => { pending = null; }));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => CARD })));
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(model() as never);
  pending = null;
  now = 1000;
  g.draws = 0;
  const canvas = { clientWidth: 1280, clientHeight: 720, getBoundingClientRect: () => ({ left: 0, top: 0 }) } as unknown as HTMLCanvasElement;
  engine = renderers.keep(new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: obsPresenter() }));
  await (engine as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' });
});
afterEach(() => { renderers.haltAll(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a still companion draws at the frame rate the user set', () => {
  it('standing still at a 60 cap: 60 frames a second, not the idle rate', () => {
    const host = (engine as unknown as Internals).stageHost;
    expect(host.governs).toBe(true);
    engine.setFrameCap(60);
    run(5000); // well past the wake: the governor would rest it now
    expect(host.needsDraw(now)).toBe(false); // the governor sees nothing to draw: it stands still
    const drawn = drawsOver(1000);
    expect(drawn).toBeGreaterThanOrEqual(58);
    expect(drawn).toBeLessThanOrEqual(61);
  });

  it('the cap still holds: at 30, a still companion draws 30 a second, never faster', () => {
    engine.setFrameCap(30);
    run(5000);
    const drawn = drawsOver(2000);
    expect(drawn).toBeGreaterThanOrEqual(58);
    expect(drawn).toBeLessThanOrEqual(61);
  });

  it('woken by a command, it holds the same rate as standing still', () => {
    engine.setFrameCap(60);
    run(5000);
    const still = drawsOver(1000);
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    const awake = drawsOver(1000);
    expect(Math.abs(awake - still)).toBeLessThanOrEqual(1);
  });

  it('dormant (a fullscreen app has the screen) still draws nothing, and waking draws at the rate again', () => {
    engine.setFrameCap(60);
    run(2000);
    engine.setDormant(true);
    run(100); // a frame already asked for may run
    expect(drawsOver(3000)).toBe(0);
    engine.setDormant(false);
    expect(drawsOver(1000)).toBeGreaterThanOrEqual(58);
  });

  it('the governor sees only its own draws: a minute still at 60 sheds nothing (the breath and the gaze stay)', () => {
    engine.setFrameCap(60);
    run(60_000);
    expect((engine as unknown as Internals).stageHost.shed).toEqual([]);
  });
});
