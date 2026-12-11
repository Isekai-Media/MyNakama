// A disposed renderer never asks for a frame: dispose drops the pacing timer and the
// pending animation frame, and nothing the renderer still runs (a check already under way, a late command) arms either
// again. Fake timers: every timer the renderer arms is counted here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() {} dispose() {}
  },
}));

type Internals = {
  loadProp: (item: { id: string; url: string; pos?: [number, number, number]; creatureUrl?: string }) => Promise<void>;
  stageHost: { needsDraw(now: number): boolean };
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

let frame: FrameRequestCallback;
let rafs = 0;
let now = 1000;
let engine: AvatarRenderer;
const raf = vi.fn((cb: FrameRequestCallback) => { frame = cb; rafs++; return rafs; });
const cancelRaf = vi.fn();

/** A companion between frames at a 30 cap: its next frame waits on the pacing timer. (Was "idle past its wake": now
 *  a still companion is paced by the cap like a moving one, so the cap arms the timer.) */
function idleOnTheTimer(): void {
  engine.setFrameCap(30);
  now += 5000;
  frame(now);
  expect(vi.getTimerCount()).toBe(1);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { devicePixelRatio: 1, removeEventListener: () => {} });
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('cancelAnimationFrame', cancelRaf);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => CARD })));
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / 60);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(model() as never);
  raf.mockClear();
  cancelRaf.mockClear();
  rafs = 0;
  now = 1000;
  const canvas = {
    clientWidth: 1280, clientHeight: 720, getBoundingClientRect: () => ({ left: 0, top: 0 }), removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;
  engine = new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: obsPresenter() });
  await (engine as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('a disposed renderer asks for no frame', () => {
  it('dispose drops the armed pacing timer: no check runs and no frame is asked, however long the page lives', () => {
    idleOnTheTimer();
    const before = rafs;
    engine.dispose();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(rafs).toBe(before);
  });

  it('dispose cancels the pending animation frame, and that frame, if it still runs, asks for none', () => {
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never); // a wake: a display frame is asked for at once
    const pending = rafs;
    expect(pending).toBeGreaterThan(0);
    engine.dispose();
    expect(cancelRaf).toHaveBeenCalledWith(pending);
    frame(now + 16);
    expect(rafs).toBe(pending);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('disposed during a check (something its update runs ends the renderer), the check asks for no frame after', () => {
    idleOnTheTimer();
    // The check finds a change to draw, and its update ends the renderer (an unmount the update set off, in the app).
    vi.spyOn((engine as unknown as Internals).stageHost, 'needsDraw').mockReturnValue(true);
    const host = (engine as unknown as Internals).stageHost as unknown as { update(dt: number): void };
    const update = host.update.bind(host);
    vi.spyOn(host, 'update').mockImplementation((dt: number) => { update(dt); engine.dispose(); });
    const before = rafs;
    vi.advanceTimersByTime(1000);
    expect(rafs).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a command after dispose wakes nothing', () => {
    idleOnTheTimer();
    engine.dispose();
    const before = rafs;
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    expect(rafs).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  });
});
