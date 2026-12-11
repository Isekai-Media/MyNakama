// The renderer's side of the governor: a governed stage companion is drawn at the set rate, still or
// moving (it was drawn on demand, an idle wait between frames); dormant it draws nothing until woken; the size
// arrives as a command on the avatar channel; the desktop window's hit test answers on the companion.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() {}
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

let frame: FrameRequestCallback;
let rafs = 0;
let now = 1000;
let engine: AvatarRenderer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => { frame = cb; rafs++; return rafs; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => CARD })));
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / 60);
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue(model() as never);
  rafs = 0;
  now = 1000;
  const canvas = { clientWidth: 1280, clientHeight: 720, getBoundingClientRect: () => ({ left: 0, top: 0 }) } as unknown as HTMLCanvasElement;
  engine = new AvatarRenderer(canvas, { framing: 'full', ambient: false, stage: obsPresenter() });
  await (engine as unknown as Internals).loadProp({ id: 'pet', url: '/pet.glb', pos: [0, 0, 0], creatureUrl: '/creature.json' });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the governed render loop', () => {
  // Was "is checked after an idle wait, not every display frame; still, it asks for no frame".
  it('a stage companion still past its wake is drawn at the set rate: no cap, the next display frame; no idle wait', () => {
    expect(engine.stageCompanion).not.toBeNull();
    now += 5000; // past the layout's wake
    const before = rafs;
    frame(now);
    expect(rafs).toBe(before + 1); // the next display frame, as when it moves
    expect(vi.getTimerCount()).toBe(0); // no idle wait
  });

  it('still at a 30 cap, its next frame waits out the cap only (33 ms), not an idle wait', () => {
    engine.setFrameCap(30);
    now += 5000;
    frame(now);
    const before = rafs;
    expect(vi.getTimerCount()).toBe(1); // the cap's wait
    vi.advanceTimersByTime(34);
    expect(rafs).toBe(before + 1);
  });

  // Was "the idle wait is cut short and the next display frame is asked for at once": there is no idle wait to cut now.
  it('a command asks for no extra frame: it is already drawn at the set rate, one frame asked at a time', () => {
    now += 5000;
    frame(now);
    const before = rafs;
    engine.handleCommand({ cmd: 'intent', kind: 'follow' } as never);
    expect(rafs).toBe(before);
  });

  it('dormant draws nothing until it wakes', () => {
    engine.setDormant(true);
    now += 5000;
    const before = rafs;
    frame(now);
    vi.advanceTimersByTime(10_000);
    expect(rafs).toBe(before);
    engine.setDormant(false);
    expect(rafs).toBe(before + 1);
  });

  it('the size arrives on the avatar channel as companionPrefs', () => {
    const size = vi.spyOn(engine, 'setCompanionSize');
    engine.handleCommand({ cmd: 'companionPrefs', size: 1.5 });
    expect(size).toHaveBeenCalledWith(1.5);
  });

  it('hitTest answers on the companion and not beside it', () => {
    frame(now);
    const r = engine.stageCompanion!.view.screenRect()!;
    expect(engine.hitTest((r.minX + r.maxX) / 2, (r.minY + r.maxY) / 2)).toBe(true);
    expect(engine.hitTest(2, 2)).toBe(false);
  });
});
