// The OBS live swap, Part A: a scene re-applied
// with props replaces the stage's props, so after a companion switch exactly ONE companion body is on the stage. It holds
// when the scene is re-applied while the old companion is still loading: the load that lost the race is thrown away.
// The renderer's real loaders run; only the network (fetch, the GLB and texture loads) reads the library from disk. The
// Fox is tracked in git; the old D3 package's cases left with its prop.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { foxModel } from '../companion/v2/testkit.ts';
import { V2Engine } from '../companion/v2/engine.ts';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() {}
  },
}));

const LIB = new URL('../../../../../library/', import.meta.url);
/** Each companion item is served from its own host (the same library behind each), so a test can hold one item's load. */
const at = (host: string) => `http://${host}.test/`;
const relOf = (url: string) => url.replace(/^http:\/\/[^/]+\//, '');
const FOX_REL = 'companions/ground-quadruped/fox/companion.json';

type Item = { id: string; url: string; creatureUrl?: string; pos?: [number, number, number] };
const fox = (id: string): Item => ({ id, url: `${at(id)}${FOX_REL}`, creatureUrl: `${at(id)}${FOX_REL}`, pos: [0, 0, 0] });

type Placed = { id: string; object: THREE.Object3D; companion: unknown; engine: { object: THREE.Object3D } | null };
type Internals = {
  loadProps(items: Item[]): void;
  placedProps: Map<string, Placed>;
  propGroup: THREE.Group;
  stageHost: { engine: unknown; companion: { actor: unknown } | null };
};

const clipCache = new Map<string, Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>>();
const parseFile = (rel: string) => {
  const b = readFileSync(new URL(rel, LIB));
  return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
};
/** One item's request held until the test lets it go: the first fetch or GLB load whose URL starts with `prefix` and ends
 *  with `suffix`; `reached` resolves once that request is waiting. */
type Hold = { prefix: string; suffix: string; gate: Promise<void>; arrive: () => void };
let holds: Hold[] = [];
const hold = (id: string, suffix: string): { release: () => void; reached: Promise<void> } => {
  let release!: () => void, arrive!: () => void;
  const reached = new Promise<void>((res) => { arrive = res; });
  holds.push({ prefix: at(id), suffix, gate: new Promise<void>((res) => { release = res; }), arrive });
  return { release, reached };
};
async function waitIfHeld(url: string): Promise<void> {
  const h = holds.findIndex((x) => url.startsWith(x.prefix) && url.endsWith(x.suffix));
  if (h < 0) return;
  const { gate, arrive } = holds.splice(h, 1)[0]!;
  arrive();
  await gate;
}

let engine: AvatarRenderer;
let r: Internals;
let loads: Promise<unknown>[];

beforeEach(() => {
  holds = [];
  loads = [];
  vi.stubGlobal('window', { devicePixelRatio: 1, location: { search: '' }, setTimeout, clearTimeout });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    await waitIfHeld(url);
    try {
      const text = readFileSync(new URL(relOf(url), LIB), 'utf8');
      return { ok: true, status: 200, json: async () => JSON.parse(text) };
    } catch { return { ok: false, status: 404, json: async () => null }; }
  }));
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new THREE.Texture());
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async (url: string) => {
    await waitIfHeld(url);
    const rel = relOf(url);
    if (rel.includes('/model/')) return { scene: await foxModel(), animations: [] } as never;
    if (!clipCache.has(rel)) clipCache.set(rel, parseFile(rel));
    const g = await clipCache.get(rel)!;
    return { scene: g.scene, animations: g.animations.map((c) => c.clone()) } as never;
  });
  const loadProp = (AvatarRenderer.prototype as unknown as { loadProp: (...a: unknown[]) => Promise<void> }).loadProp;
  vi.spyOn(AvatarRenderer.prototype as unknown as { loadProp: (...a: unknown[]) => Promise<void> }, 'loadProp').mockImplementation(function (this: unknown, ...a: unknown[]) {
    const p = loadProp.apply(this, a);
    loads.push(p);
    return p;
  });
  engine = renderers.keep(new AvatarRenderer({ clientWidth: 1920, clientHeight: 1080 } as HTMLCanvasElement, { framing: 'full', ambient: false, stage: obsPresenter() }));
  r = engine as unknown as Internals;
});
const renderers = haltedRenderers();
afterEach(() => { renderers.haltAll(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Every prop load started so far has finished (a load started by another load's end is waited for too). */
async function settled(): Promise<void> {
  for (let n = 0; n < loads.length; n = loads.length) await Promise.all(loads.slice(n));
  await Promise.all(loads);
}
/** The companion bodies on the stage: the placed props that carry one, and what the stage drives. */
function bodies(): { ids: string[]; children: number; stage: 'engine' | 'actor' | null } {
  const ids = [...r.placedProps.values()].filter((p) => p.engine || p.companion).map((p) => p.id);
  return { ids, children: r.propGroup.children.length, stage: r.stageHost.engine ? 'engine' : r.stageHost.companion ? 'actor' : null };
}
const apply = async (...items: Item[]) => { r.loadProps(items); await settled(); };

describe('a re-applied scene leaves exactly one companion on the stage', { timeout: 30_000 }, () => {
  it('v2 to v2: the second companion replaces the first, and the stage drives the second', async () => {
    await apply(fox('fox-a'));
    expect(bodies()).toEqual({ ids: ['fox-a'], children: 1, stage: 'engine' });
    const first = r.placedProps.get('fox-a')!.engine;
    await apply(fox('fox-b'));
    expect(bodies()).toEqual({ ids: ['fox-b'], children: 1, stage: 'engine' });
    expect(r.stageHost.engine).toBe(r.placedProps.get('fox-b')!.engine);
    expect(r.stageHost.engine).not.toBe(first);
  });

  it('v2 to v2 while the first is reading its manifest: the late first load stops there, never placed', async () => {
    const a = hold('fox-a', FOX_REL);
    r.loadProps([fox('fox-a')]);
    await a.reached;
    r.loadProps([fox('fox-b')]); // the switch lands before fox-a's manifest has come in
    await vi.waitFor(() => expect(r.placedProps.has('fox-b')).toBe(true), { timeout: 20_000 });
    a.release();
    await settled();
    expect(bodies()).toEqual({ ids: ['fox-b'], children: 1, stage: 'engine' });
    expect(r.stageHost.engine).toBe(r.placedProps.get('fox-b')!.engine);
  });

  it('v2 to v2 while the first is loading its model: its built engine is let go, never placed', async () => {
    const a = hold('fox-a', '.glb'); // the model or a clip, whichever fox-a asks for first: its engine is not built yet
    r.loadProps([fox('fox-a')]);
    await a.reached;
    r.loadProps([fox('fox-b')]);
    await vi.waitFor(() => expect(r.placedProps.has('fox-b')).toBe(true), { timeout: 20_000 });
    const dispose = vi.spyOn(V2Engine.prototype, 'dispose');
    a.release();
    await settled();
    expect(bodies()).toEqual({ ids: ['fox-b'], children: 1, stage: 'engine' });
    expect(r.stageHost.engine).toBe(r.placedProps.get('fox-b')!.engine);
    expect(dispose).toHaveBeenCalledTimes(1); // fox-a's, built after the switch and let go at once
  });
});
