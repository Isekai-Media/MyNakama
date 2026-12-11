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

/**
 * RED PIN (2026-10-16, idle A/B 2): a presence report wakes a still companion to full rate for two seconds.
 *
 * Live (the desktop presenter at 4K, D3 frozen: no clip motion, breath and gaze off): the page asks for 242 animation frames
 * in the second or two after every presence report (the app reports once a minute while the user is active), 3.8 a second
 * on average, though nothing on the companion moves: presents never fall below 4.0/s with the user at the PC. A presence
 * sample is not a thing that moves the companion (the director keeps its life on); it needs no frames.
 *
 * What this pin says: after a presence report, a companion that does not move asks for (almost) no animation frame.
 * SUPERSEDED (always the set rate): a still companion is drawn at the set rate anyway, so a
 * presence report has no frames to add; the pin now says the report changes nothing about the rate.
 * Cure shape: handleCommand's blanket wake (renderer.ts: 'a command may move it') should skip the commands that cannot move
 * the companion on screen (presence), or the director's reaction should wake only when it directs something.
 */
describe('a presence report on a still companion', () => {
  // Was "RED: asks for no animation frames (nothing on screen can change)": fewer than 10 frames in the 5 s after it.
  it('changes nothing about the rate: the same frames in the 5 s after it as in the 5 s before', () => {
    run(5);
    const a = rafs;
    run(5);
    const unreported = rafs - a;
    const before = rafs;
    engine.handleCommand({ v: 1, cmd: 'presence', active: true } as never);
    run(5);
    expect(Math.abs((rafs - before) - unreported)).toBeLessThanOrEqual(2);
  });

  it('green guard: a command that may move it still wakes it at once', () => {
    run(5);
    const before = rafs;
    engine.handleCommand({ cmd: 'express', name: 'happy' } as never);
    run(1);
    expect(rafs - before).toBeGreaterThan(30);
  });
});
