import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { BLINK_DEFAULTS, BlinkClock, BlinkLayer, readBlinkTuning, type BlinkState } from './blink.ts';
import { seededRandom } from '../companion/machine.ts';

const FRAME = 1 / 60;
const free = { suppressed: false, spokenTo: false };

/** Step a clock at 60 fps for `seconds`, noting every blink start and the states seen within each. */
function run(clock: BlinkClock, seconds: number, opts = free) {
  const starts: number[] = [], seen: BlinkState[][] = [];
  let t = 0, was: BlinkState = 'open', inBlink = false;
  for (let i = 0; i < Math.round(seconds / FRAME); i++) {
    clock.update(FRAME, opts); t += FRAME;
    const now = clock.blinking;
    if (now && !inBlink) { starts.push(t); seen.push([]); }
    if (now) seen.at(-1)!.push(clock.state);
    inBlink = now; was = clock.state;
  }
  void was;
  return { starts, seen };
}

describe('the blink clock (blink-contract.json, the renderer\'s dt)', () => {
  it('the contract\'s numbers are the code defaults', () => {
    expect(BLINK_DEFAULTS.frames).toEqual([{ atMs: 0, state: 'open' }, { atMs: 17, state: 'half' }, { atMs: 50, state: 'closed' }, { atMs: 100, state: 'half' }, { atMs: 167, state: 'open' }]);
    expect(BLINK_DEFAULTS.intervalSeconds).toEqual([2.8, 6.5]);
    expect(BLINK_DEFAULTS.doubleChance).toBe(0.12);
    expect(BLINK_DEFAULTS.doubleGapSeconds).toEqual([0.09, 0.18]);
    expect(BLINK_DEFAULTS.doubleLimit).toBe(2);
    expect(BLINK_DEFAULTS.spokenToScale).toBe(0.75);
  });

  it('a blink plays its frames in order at 60 fps: open, half, closed, half, open, and ends open', () => {
    const { seen } = run(new BlinkClock(BLINK_DEFAULTS, seededRandom(1)), 30);
    expect(seen.length).toBeGreaterThan(3);
    for (const s of seen) {
      const order = s.filter((x, i) => i === 0 || x !== s[i - 1]);
      expect(order.slice(order.indexOf('half'))).toEqual(['half', 'closed', 'half']);
    }
  });

  it('the waits between blinks are uniform in 2.8-6.5 s (0.75 of that when spoken to), a double 90-180 ms after its first, never three in a row, about 12% doubles', () => {
    for (const spokenTo of [false, true]) {
      const k = spokenTo ? 0.75 : 1, clock = new BlinkClock(BLINK_DEFAULTS, seededRandom(7));
      const { starts } = run(clock, 3000, { suppressed: false, spokenTo });
      const gaps = starts.slice(1).map((s, i) => s - starts[i]! - 0.167);
      const doubles = gaps.filter((g) => g < 0.5), waits = gaps.filter((g) => g >= 0.5);
      for (const g of doubles) { expect(g).toBeGreaterThanOrEqual(0.09 - FRAME); expect(g).toBeLessThanOrEqual(0.18 + FRAME); }
      for (const g of waits) { expect(g).toBeGreaterThanOrEqual(2.8 * k - FRAME); expect(g).toBeLessThanOrEqual(6.5 * k + FRAME); }
      for (let i = 1; i < gaps.length; i++) expect(gaps[i]! < 0.5 && gaps[i - 1]! < 0.5, 'three in a row').toBe(false);
      const share = doubles.length / (waits.length + doubles.length);
      expect(share).toBeGreaterThan(0.07);
      expect(share).toBeLessThan(0.17);
      const mean = waits.reduce((a, g) => a + g, 0) / waits.length;
      expect(mean).toBeCloseTo(((2.8 + 6.5) / 2) * k, 0);
    }
  });

  it('suppressed (a take-off, a landing, asleep): open at once, even mid-blink, and a fresh wait after', () => {
    const clock = new BlinkClock(BLINK_DEFAULTS, seededRandom(3));
    let i = 0;
    while (clock.state !== 'closed' && i++ < 60 * 20) clock.update(FRAME, free);
    expect(clock.state).toBe('closed');
    expect(clock.update(FRAME, { suppressed: true, spokenTo: false })).toBe('open');
    expect(clock.blinking).toBe(false);
    for (let j = 0; j < 60 * 10; j++) expect(clock.update(FRAME, { suppressed: true, spokenTo: false })).toBe('open');
    expect(clock.secondsToChange).toBe(Infinity); // nothing to draw while suppressed
    let first = 0;
    for (let j = 0; j < 60 * 10 && !clock.blinking; j++) { clock.update(FRAME, free); first += FRAME; }
    expect(first).toBeGreaterThanOrEqual(2.8 - FRAME); // never the instant it lands
  });

  it('a dropped frame catches up: a long dt from inside a blink ends open, never held closed', () => {
    const clock = new BlinkClock(BLINK_DEFAULTS, seededRandom(4));
    while (clock.state !== 'closed') clock.update(FRAME, free);
    expect(clock.update(0.5, free)).toBe('open');
    // A stall of a minute (a hidden OBS source) is open after it too.
    expect(clock.update(60, free)).toBe('open');
  });

  it('secondsToChange is the time to the next drawn change (the stage asks for a check then)', () => {
    const clock = new BlinkClock(BLINK_DEFAULTS, seededRandom(5));
    clock.update(FRAME, free);
    const ahead = clock.secondsToChange, before = clock.state;
    let t = 0;
    while (clock.state === before && t < 10) { clock.update(0.001, free); t += 0.001; }
    expect(Math.abs(t - ahead)).toBeLessThan(0.002);
  });

  it('reset: open, and a fresh wait', () => {
    const clock = new BlinkClock(BLINK_DEFAULTS, seededRandom(6));
    while (clock.state !== 'half') clock.update(FRAME, free);
    clock.reset();
    expect(clock.state).toBe('open');
    expect(clock.blinking).toBe(false);
    expect(clock.secondsToChange).toBeGreaterThanOrEqual(2.8);
  });
});

describe('eyes closed while asleep (2026-10-29: "eyes should be closed when sleeping")', () => {
  const sleeping = { suppressed: false, spokenTo: false, asleep: true };
  it('falling asleep closes the eyes with the closing half of a blink (open, half, closed), then holds closed: no blink, nothing to draw', () => {
    const clock = new BlinkClock(BLINK_DEFAULTS, seededRandom(11));
    for (let i = 0; i < 30; i++) clock.update(FRAME, free); // awake a moment, open
    const seen: BlinkState[] = [];
    for (let i = 0; i < 6; i++) seen.push(clock.update(FRAME, sleeping));
    expect(seen).toContain('half'); // a blink's closing half, never a cut
    expect(seen.indexOf('closed')).toBeLessThanOrEqual(3); // closed within 50 ms (and a frame)
    expect(seen.at(-1)).toBe('closed');
    for (let i = 0; i < 60 * 120; i++) expect(clock.update(FRAME, sleeping)).toBe('closed'); // two minutes asleep
    expect(clock.secondsToChange).toBe(Infinity); // the closed hold is drawn once
  });

  it('waking opens them with the opening half (closed, half, open) inside one blink step, then the waits resume', () => {
    const clock = new BlinkClock(BLINK_DEFAULTS, seededRandom(12));
    for (let i = 0; i < 60 * 5; i++) clock.update(FRAME, sleeping);
    const seen: BlinkState[] = [];
    let t = 0;
    while (clock.update(FRAME, free) !== 'open') { seen.push(clock.state); t += FRAME; }
    expect(t).toBeLessThanOrEqual(0.167);
    expect(seen.includes('half')).toBe(true);
    let wait = 0;
    while (!clock.blinking && wait < 10) { clock.update(FRAME, free); wait += FRAME; }
    expect(wait).toBeGreaterThanOrEqual(2.8 - FRAME); // a fresh wait, never an instant blink after waking
  });

  it('already asleep when it starts (the face-cam spawn): closed from the first frame', () => {
    const clock = new BlinkClock(BLINK_DEFAULTS, seededRandom(13));
    expect(clock.update(FRAME, sleeping)).toBe('closed');
  });

  it('asleep is the card\'s own sleep clips: its sleep posture\'s loop and every edge into it (never by name in code); the edge out wakes', () => {
    const postures = (loop: string, into: string, out: string) => ({ id: 'x', behaviour: { postures: { states: { sleep: { loop }, lie: { loop: 'lie_idle' } }, edges: [{ from: 'lie', to: 'sleep', clip: into }, { from: 'sleep', to: 'lie', clip: out }] } } });
    const d3 = postures('sleep', 'lie_to_sleep', 'sleep_to_lie'), other = postures('doze_loop', 'curl_up', 'uncurl');
    expect(BlinkLayer.asleep(d3 as never, { clip: 'sleep', posture: 'sleep' })).toBe(true);
    expect(BlinkLayer.asleep(d3 as never, { clip: 'lie_to_sleep', posture: 'lie' })).toBe(true);
    expect(BlinkLayer.asleep(d3 as never, { clip: 'sleep_to_lie', posture: 'sleep' })).toBe(false);
    expect(BlinkLayer.asleep(d3 as never, { clip: 'lie_idle', posture: 'lie' })).toBe(false);
    expect(BlinkLayer.asleep(other as never, { clip: 'doze_loop', posture: 'sleep' })).toBe(true);
    expect(BlinkLayer.asleep(other as never, { clip: 'curl_up', posture: 'lie' })).toBe(true);
    expect(BlinkLayer.asleep(other as never, { clip: 'sleep', posture: 'lie' })).toBe(false);
    // No postures on the card: the engine's own word for the sleep posture.
    expect(BlinkLayer.asleep({ id: 'y', behaviour: {} } as never, { clip: 'anything', posture: 'sleep' })).toBe(true);
  });
});

describe('the blink tuning (code defaults behind an optional `behaviour.blink`)', () => {
  it('no data: the defaults', () => {
    const r = readBlinkTuning(undefined);
    expect(r.errors).toEqual([]);
    expect(r.tuning).toEqual(BLINK_DEFAULTS);
  });
  it('a valid key overrides; a bad key keeps its default and says why', () => {
    const r = readBlinkTuning({ intervalSeconds: [2, 4], doubleChance: 2, material: 'Body' });
    expect(r.tuning.intervalSeconds).toEqual([2, 4]);
    expect(r.tuning.doubleChance).toBe(BLINK_DEFAULTS.doubleChance);
    expect(r.tuning.material).toBe('Body');
    expect(r.errors).toHaveLength(1);
  });
});

/** A mesh with one standard material, its map and metal/roughness atlas set, as D3's Material_0. */
function rigged() {
  const map = new THREE.Texture(); map.name = 'Image_0'; map.flipY = false; map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping; map.anisotropy = 4; map.minFilter = THREE.LinearMipmapLinearFilter;
  const mr = new THREE.Texture(); mr.name = 'Image_1';
  const material = new THREE.MeshStandardMaterial({ map, metalnessMap: mr, roughnessMap: mr, metalness: 0.2, roughness: 0.7, color: 0xffeeee });
  material.name = 'Material_0';
  const object = new THREE.Group();
  object.add(new THREE.Mesh(new THREE.BufferGeometry(), material));
  return { object, material, map, mr };
}
const card = (blink?: unknown) => ({ id: 'd3', behaviour: { ...(blink ? { blink } : {}), flight: { clips: { takeOff: 'stand_to_hover', land: 'hover_to_stand' } } } });
const loads = (fail: string[] = []) => vi.fn(async (url: string) => { if (fail.some((f) => url.includes(f))) throw new Error('404'); const t = new THREE.Texture(); t.name = url; return t; });
const resolve = (file: string) => `asset?rel=props/d3/${file}`;

describe('the blink layer: only Material_0\'s base map changes', () => {
  afterEach(() => vi.restoreAllMocks());

  it('preloads the half and closed atlases (the open state is the embedded map), each with the source\'s sampler', async () => {
    const { object, map } = rigged(), loader = loads();
    const layer = BlinkLayer.for(card(), object, seededRandom(1))!;
    expect(layer).not.toBeNull();
    await layer.load(loader, resolve);
    expect(loader.mock.calls.map((c) => c[0])).toEqual(['asset?rel=props/d3/face/d3-blink-half-basecolor.png', 'asset?rel=props/d3/face/d3-blink-closed-basecolor.png']);
    expect(layer.ready).toBe(true);
    for (const t of layer.textures) {
      expect(t.flipY).toBe(false);
      expect(t.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(t.wrapS).toBe(map.wrapS);
      expect(t.anisotropy).toBe(map.anisotropy);
      expect(t.minFilter).toBe(map.minFilter);
      expect(t.channel).toBe(map.channel);
    }
  });

  it('through a whole blink only `map` changes: the metal/roughness atlas, every factor and the program are untouched', async () => {
    const { object, material, map, mr } = rigged();
    const layer = BlinkLayer.for(card(), object, seededRandom(2))!;
    await layer.load(loads(), resolve);
    const snapshot = () => { const { map: _m, uuid: _u, ...rest } = material.toJSON() as unknown as Record<string, unknown>; return rest; };
    const before = snapshot(), version = material.version;
    const maps = new Set<THREE.Texture | null>();
    for (let i = 0; i < 60 * 15; i++) { layer.update(FRAME, free); maps.add(material.map); }
    expect(maps.size).toBe(3); // open (the embedded), half and closed
    expect(maps.has(map)).toBe(true);
    expect(material.metalnessMap).toBe(mr);
    expect(material.roughnessMap).toBe(mr);
    expect(material.version).toBe(version); // never a recompile: map to map keeps the program
    expect(snapshot()).toEqual(before);
  });

  it('a texture that fails to load: it stays open on the embedded map, never a blink, and says so once', async () => {
    const { object, material, map } = rigged(), logs: string[] = [];
    const layer = BlinkLayer.for(card(), object, seededRandom(3), (_l, m) => logs.push(m))!;
    await layer.load(loads(['closed']), resolve);
    expect(layer.ready).toBe(false);
    for (let i = 0; i < 60 * 15; i++) { layer.update(FRAME, free); expect(material.map).toBe(map); }
    expect(layer.secondsToChange).toBe(Infinity);
    expect(logs.filter((l) => /blink/.test(l))).toHaveLength(1);
    expect(logs[0]).toMatch(/d3-blink-closed-basecolor\.png/);
  });

  it('L1: settled says the atlases are no longer loading (loaded or failed), so a load report never waits for ever', async () => {
    const ok = BlinkLayer.for(card(), rigged().object, seededRandom(4))!;
    expect(ok.settled).toBe(false); // not asked yet
    const pending: Array<() => void> = [];
    const slow = vi.fn((_url: string) => new Promise<THREE.Texture>((res) => { pending.push(() => res(new THREE.Texture())); }));
    const loading = ok.load(slow, resolve);
    expect(ok.settled).toBe(false); // loading
    for (const go of pending) go();
    await loading;
    expect(ok.settled).toBe(true);
    const bad = BlinkLayer.for(card(), rigged().object, seededRandom(5))!;
    await bad.load(loads(['half']), resolve);
    expect([bad.ready, bad.settled]).toEqual([false, true]); // failed: no blink, but settled
  });

  it('unload: the embedded map is put back, and the preloaded atlases are freed', async () => {
    const { object, material, map } = rigged();
    const layer = BlinkLayer.for(card(), object, seededRandom(4))!;
    await layer.load(loads(), resolve);
    const disposed = layer.textures.map((t) => vi.spyOn(t, 'dispose'));
    while (layer.state !== 'closed') layer.update(FRAME, free);
    expect(material.map).not.toBe(map);
    layer.dispose();
    expect(material.map).toBe(map);
    for (const d of disposed) expect(d).toHaveBeenCalled();
  });

  it('no material by that name, or one with no base map: no blink, said once', () => {
    const logs: string[] = [];
    expect(BlinkLayer.for(card({ material: 'Nope' }), rigged().object, seededRandom(1), (_l, m) => logs.push(m))).toBeNull();
    const bare = new THREE.Group(), m = new THREE.MeshStandardMaterial(); m.name = 'Material_0'; bare.add(new THREE.Mesh(new THREE.BufferGeometry(), m));
    expect(BlinkLayer.for(card(), bare, seededRandom(1), (_l, msg) => logs.push(msg))).toBeNull();
    expect(logs).toHaveLength(2);
  });

  it('suppressed (eyes open) during the take-off and the landing clips (the card\'s own flight clips); asleep is no longer a suppression (eyes are closed when sleeping)', () => {
    expect(BlinkLayer.suppresses(card() as never, { clip: 'stand_to_hover', posture: 'stand' })).toBe(true);
    expect(BlinkLayer.suppresses(card() as never, { clip: 'hover_to_stand', posture: 'stand' })).toBe(true);
    expect(BlinkLayer.suppresses(card() as never, { clip: 'sleep', posture: 'sleep' })).toBe(false);
    expect(BlinkLayer.suppresses(card() as never, { clip: 'stand_idle', posture: 'stand' })).toBe(false);
  });
});

describe('the 2048 atlases on the 4096 open map (ruled 2026-11-19: the dragon light while the streamer plays)', () => {
  const img = (n: number) => ({ width: n, height: n }) as unknown as HTMLImageElement;
  /** A loader that hands back a 2048 image, as the shipped files are. */
  const loads2048 = () => vi.fn(async (url: string) => { const t = new THREE.Texture(img(2048)); t.name = url; return t; });

  it('a smaller atlas swaps onto the same material: same UV mapping (wrap, transform), the mip filter kept, no size asked for', async () => {
    const { object, material, map } = rigged();
    map.image = img(4096);
    // A glTF texture transform on the source (KHR_texture_transform): the blink must land on the same texels.
    map.offset.set(0.01, 0.02); map.repeat.set(0.98, 0.97); map.rotation = 0.05; map.center.set(0.5, 0.5);
    map.magFilter = THREE.LinearFilter; map.generateMipmaps = true;
    const layer = BlinkLayer.for(card(), object, seededRandom(8))!;
    await layer.load(loads2048(), resolve);
    expect(layer.ready).toBe(true);
    for (const t of layer.textures) {
      expect((t.image as { width: number }).width).toBe(2048);
      expect(t.minFilter).toBe(THREE.LinearMipmapLinearFilter);
      expect(t.magFilter).toBe(map.magFilter);
      expect(t.generateMipmaps).toBe(true);
      expect([t.wrapS, t.wrapT]).toEqual([map.wrapS, map.wrapT]);
      expect(t.offset.toArray()).toEqual(map.offset.toArray());
      expect(t.repeat.toArray()).toEqual(map.repeat.toArray());
      expect(t.center.toArray()).toEqual(map.center.toArray());
      expect(t.rotation).toBe(map.rotation);
      expect(t.matrixAutoUpdate).toBe(map.matrixAutoUpdate);
    }
    const seen = new Set<THREE.Texture | null>();
    for (let i = 0; i < 60 * 15; i++) { layer.update(FRAME, free); seen.add(material.map); }
    expect(seen.size).toBe(3);
  });
});
