// A still companion draws nothing, live : a measurement found the desktop window presenting
// about 12 fps with D3 held still, the governor's check cadence, while the headless draw count was 0. The cause: each
// check was scheduled as an animation frame (a timer, then requestAnimationFrame), and on the WebView2 layered window
// every animation frame presents. The cure: a check runs on the timer alone (a cheap update), and asks for an
// animation frame only when it will draw. Awake or in a full-rate behaviour, the animation-frame loop is as before.
// SUPERSEDED (always the set rate: the frame rate stays at the one the user set, even while the companion rests):
// a still companion is drawn at the set rate like a moving one, so the FPS counter
// shows real dips. These tests now pin that: still, near the cursor or far from it, the rate is the same.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';

let renders = 0;
vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} setSize() {}
    render() { renders++; }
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
// A companion that does not move at all (its base loop holds still).
const model = () => {
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.7, 1), new THREE.MeshBasicMaterial()));
  return { scene, animations: [new THREE.AnimationClip('idle', 4, [new THREE.NumberKeyframeTrack('.position[x]', [0, 4], [0, 0])])] };
};

let pending: FrameRequestCallback[] = [];
let rafs = 0;
let now = 1000;
let engine: AvatarRenderer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { pending.push(cb); rafs++; return rafs; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => CARD })));
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  // The clock follows the simulated time (a check after an idle wait advances the companion by the time that passed).
  let last = now;
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockImplementation(() => { const d = (now - last) / 1000; last = now; return d; });
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(model() as never);
  rafs = 0; renders = 0; now = 1000; pending = [];
  const canvas = { clientWidth: 1280, clientHeight: 720, getBoundingClientRect: () => ({ left: 0, top: 0 }) } as unknown as HTMLCanvasElement;
  engine = new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: obsPresenter() });
  await (engine as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Run the loop for `seconds`: display frames every 16 ms (only when one was asked for), the timers as they fall due. */
function run(seconds: number): void {
  for (let t = 0; t < seconds * 1000; t += 16) {
    now += 16;
    vi.advanceTimersByTime(16);
    const due = pending; pending = [];
    for (const cb of due) cb(now); // every renderer's frame (none dropped)
  }
}

describe('a still companion, live', () => {
  // Was "it asks for no animation frame and draws nothing, however long it is still" (0 asked, 0 drawn over 60 s).
  it('past its wake, it is drawn at the set rate however long it is still (no cap: every display frame)', () => {
    run(5); // past the layout's wake
    const rendersBefore = renders;
    run(60);
    expect(renders - rendersBefore).toBeGreaterThanOrEqual(3740); // a 16 ms display: 3750 frames in 60 s
    expect(renders - rendersBefore).toBeLessThanOrEqual(3750);
  });

  it('a command wakes it: animation frames again at once (full rate for the wake)', () => {
    run(5);
    const before = rafs;
    engine.handleCommand({ cmd: 'express', name: 'happy' } as never);
    run(1);
    expect(rafs - before).toBeGreaterThan(30);
  });
});

describe('the user at the PC (idle cost round 2: where the full rate comes from)', () => {
  /** The desktop window's hit-test poll (20 a second) with the cursor at a point, for `seconds`; animation frames per second. */
  const poll = (x: number, y: number, seconds: number) => {
    const before = rafs;
    for (let t = 0; t < seconds * 1000; t += 50) { engine.hitTest(x, y); run(0.05); }
    return (rafs - before) / seconds;
  };
  // Was "near: full rate (> 40/s); far from it, nothing (< 1/s)". Now the cursor does not change the rate.
  it('a cursor moving near the companion or far from it: the same set rate', () => {
    run(5);
    const r = engine.stageCompanion!.view.screenRect()!;
    let x = r.maxX + 40;
    const before = rafs;
    for (let t = 0; t < 5000; t += 50) { engine.hitTest(x++, (r.minY + r.maxY) / 2); run(0.05); }
    const near = (rafs - before) / 5;
    run(3); // the near cursor's last wake runs out (wakeSeconds)
    const far = poll(5, 5, 5);
    expect(near).toBeGreaterThan(40);
    expect(far).toBeGreaterThan(40);
    expect(Math.abs(near - far)).toBeLessThanOrEqual(1);
  });
});

describe('a cursor parked near the companion (idle cost round 2)', () => {
  // Was "resting, it does not keep them awake" (< 1/s parked). Now parked or not, the companion is drawn at the set rate.
  it('parked near it (the poll repeating one point), the companion is still drawn at the set rate', () => {
    run(5);
    const r = engine.stageCompanion!.view.screenRect()!;
    const x = r.maxX + 60, y = (r.minY + r.maxY) / 2;
    engine.hitTest(x, y); // it arrives: a wake
    for (let t = 0; t < 3000; t += 50) { engine.hitTest(x, y); run(0.05); } // parked: the wake runs out
    const before = rafs;
    for (let t = 0; t < 5000; t += 50) { engine.hitTest(x, y); run(0.05); }
    const parked = (rafs - before) / 5;
    expect(parked).toBeGreaterThan(40);
  });
});

