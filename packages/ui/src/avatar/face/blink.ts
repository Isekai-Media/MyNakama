/**
 * The blink (the face card, step 3b): a texture blink, no rig change. The companion's base-colour atlas is swapped between
 * three full-atlas states (open, half, closed) on a random clock driven by the renderer's dt. The spec is the asset seat's
 * `blink-contract.json` (proofs/face-blink):
 * - Only `Material_0`'s base `map` changes. The metal/roughness atlas and every factor stay; map to map keeps the program,
 *   so nothing recompiles.
 * - The open state is the model's own embedded map (it is also the fallback). Half and closed are preloaded, each with the
 *   source map's sampler. A texture that fails to load leaves it open, said once.
 * - The frames: open 0, half 17, closed 50, half 100, open 167 ms. The wait between blinks is uniform in 2.8-6.5 s (0.75
 *   of that when spoken to). A double comes 90-180 ms after its first (12%), never three in a row.
 * - Suppressed during the take-off and the landing clips (the card's own flight clips) and asleep (the governor's rest is
 *   near zero there). Suppression, a reset and an unload put it back open.
 * The numbers are code defaults behind the optional `behaviour.blink` block; the textures resolve next to the card
 * (`face/<id>-blink-<state>-basecolor.png`).
 */
import * as THREE from 'three';
import { finite, isObj } from '../contracts/check.ts';

export type BlinkState = 'open' | 'half' | 'closed';
/** The posture the engine sleeps in (the card's `postures.states` key; the governor and the director use the same word). */
const SLEEP_POSTURE = 'sleep';
const STATES: readonly BlinkState[] = ['open', 'half', 'closed'];

interface BlinkTuning {
  /** The blink's frames, from its start (the last is its end, open). */
  frames: Array<{ atMs: number; state: BlinkState }>;
  /** The wait from one blink's end to the next start, seconds, uniform. */
  intervalSeconds: [number, number];
  /** The chance a blink is followed by a quick second one, and that gap, seconds. */
  doubleChance: number;
  doubleGapSeconds: [number, number];
  /** The most blinks in one run (2: a double, never a triple). */
  doubleLimit: number;
  /** Spoken to (a conversation turn): the wait is this much of the drawn one. */
  spokenToScale: number;
  /** The material blinked (its base `map`), by name. */
  material: string;
  /** The half and closed atlases, relative to the creature card; `{id}` is the companion's id. */
  textures: { half: string; closed: string };
}

export const BLINK_DEFAULTS: Readonly<BlinkTuning> = Object.freeze({
  frames: [{ atMs: 0, state: 'open' }, { atMs: 17, state: 'half' }, { atMs: 50, state: 'closed' }, { atMs: 100, state: 'half' }, { atMs: 167, state: 'open' }],
  intervalSeconds: [2.8, 6.5],
  doubleChance: 0.12,
  doubleGapSeconds: [0.09, 0.18],
  doubleLimit: 2,
  spokenToScale: 0.75,
  material: 'Material_0',
  textures: { half: 'face/{id}-blink-half-basecolor.png', closed: 'face/{id}-blink-closed-basecolor.png' },
}) as Readonly<BlinkTuning>;

const range = (v: unknown, lo: number, hi: number): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]) && v[0] >= lo && v[0] <= v[1] && v[1] <= hi;

/** The optional `behaviour.blink` block: each valid key overrides its default; a bad key keeps it and says why. */
export function readBlinkTuning(raw: unknown): { tuning: BlinkTuning; errors: string[] } {
  const tuning: BlinkTuning = { ...BLINK_DEFAULTS, frames: BLINK_DEFAULTS.frames.map((f) => ({ ...f })), textures: { ...BLINK_DEFAULTS.textures } };
  if (raw === undefined) return { tuning, errors: [] };
  if (!isObj(raw)) return { tuning, errors: ['blink must be an object'] };
  const errors: string[] = [];
  const take = <K extends keyof BlinkTuning>(key: K, ok: (v: unknown) => boolean, why: string): void => {
    const v = raw[key];
    if (v === undefined) return;
    if (ok(v)) tuning[key] = v as BlinkTuning[K];
    else errors.push(`blink.${key} ${why}`);
  };
  take('frames', (v) => Array.isArray(v) && v.length >= 2 && v.every((f, i) => isObj(f) && finite(f.atMs) && f.atMs >= 0 && STATES.includes(f.state as BlinkState) && (i === 0 || f.atMs > (v[i - 1] as { atMs: number }).atMs))
    && (v[0] as { atMs: number }).atMs === 0 && (v[v.length - 1] as { state: string }).state === 'open', 'must be frames from 0 ms, rising, ending open');
  take('intervalSeconds', (v) => range(v, 0.5, 60), 'must be [min, max] seconds in [0.5, 60]');
  take('doubleChance', (v) => finite(v) && v >= 0 && v <= 1, 'must be in [0, 1]');
  take('doubleGapSeconds', (v) => range(v, 0, 2), 'must be [min, max] seconds in [0, 2]');
  take('doubleLimit', (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 3, 'must be 1, 2 or 3');
  take('spokenToScale', (v) => finite(v) && v > 0 && v <= 2, 'must be in (0, 2]');
  take('material', (v) => typeof v === 'string' && v.length > 0, 'must name a material');
  take('textures', (v) => isObj(v) && typeof v.half === 'string' && typeof v.closed === 'string', 'must name the half and closed atlases');
  return { tuning, errors };
}

/**
 * What the clock is told each frame: suppressed (a take-off, a landing: eyes open), spoken to, and asleep (
 * 2026-10-29: "eyes should be closed when sleeping": the card's sleep clips, BlinkLayer.asleep).
 */
interface BlinkInput { suppressed: boolean; spokenTo: boolean; asleep?: boolean }

/** The blink's clock, pure: the renderer's dt in, the state to draw out. */
export class BlinkClock {
  /** Seconds until the next blink starts (when not blinking). */
  private wait: number;
  /** Seconds into the blink now; -1: none. */
  private t = -1;
  /** Blinks in this run (a double is the second). */
  private inRow = 0;
  /** Suppressed at the last update (a fresh wait follows it). */
  private held = false;
  /** Asleep: the closing half of a blink, then held closed until it wakes (the opening half). */
  private sleeping = false;
  /** Never awake for any time yet: asleep from the start (the face-cam spawn) is closed from the first frame. */
  private fresh = true;
  /** The blink's first closed frame, seconds: where the eyes are held while asleep. */
  private get closedAt(): number {
    const f = this.tuning.frames.find((x) => x.state === 'closed');
    return f ? f.atMs / 1000 : 0;
  }

  constructor(private readonly tuning: BlinkTuning, private readonly random: () => number = Math.random) {
    this.wait = this.draw(false);
  }

  get blinking(): boolean { return this.t >= 0; }
  get state(): BlinkState {
    if (this.t < 0) return 'open';
    let s: BlinkState = 'open';
    for (const f of this.tuning.frames) if (f.atMs / 1000 <= this.t + 1e-9) s = f.state;
    return s;
  }
  /** Seconds until the drawn state next changes (Infinity while suppressed). */
  get secondsToChange(): number {
    if (this.held) return Infinity;
    if (this.sleeping && this.t >= this.closedAt - 1e-9) return Infinity; // the closed hold: drawn once
    if (this.sleeping && this.t < 0) return 0;
    const frames = this.tuning.frames;
    if (this.t < 0) {
      const first = frames.find((f) => f.state !== 'open');
      return this.wait + (first ? first.atMs / 1000 : 0);
    }
    const next = frames.find((f) => f.atMs / 1000 > this.t + 1e-9);
    return next ? next.atMs / 1000 - this.t : 0;
  }

  /** Open now, and a fresh wait (a cancel, an unload). */
  reset(spokenTo = false): void { this.t = -1; this.inRow = 0; this.wait = this.draw(spokenTo); }

  /** One frame of `dt` seconds: the state to draw. A long dt runs through whole blinks (it never stays closed). */
  update(dt: number, input: BlinkInput): BlinkState {
    // Fresh until it has been awake for any time (a placement's zero step before the spawn's sleep does not count).
    const fresh = this.fresh;
    if (dt > 0 || input.asleep) this.fresh = false;
    if (input.suppressed) {
      if (!this.held || this.t >= 0) { this.t = -1; this.inRow = 0; }
      this.held = true;
      this.sleeping = false;
      return 'open';
    }
    if (input.asleep) {
      // Falling asleep: the closing half of a blink (from open), then the closed frame held; asleep from the start: closed now.
      if (!this.sleeping || this.t < 0) { this.t = fresh ? this.closedAt : this.t >= 0 && this.t <= this.closedAt ? this.t : 0; this.inRow = 0; }
      this.sleeping = true;
      this.held = false;
      this.t = Math.min(this.closedAt, this.t + (fresh ? 0 : Math.max(0, dt)));
      return this.state;
    }
    if (this.sleeping) {
      // Waking: the opening half of that blink, from the closed frame; never a double after it, then a fresh wait.
      this.sleeping = false;
      if (this.t < 0) this.t = this.closedAt;
      this.inRow = this.tuning.doubleLimit;
    }
    if (this.held) { this.held = false; this.wait = this.draw(input.spokenTo); }
    const end = this.tuning.frames[this.tuning.frames.length - 1]!.atMs / 1000;
    let left = Math.max(0, dt);
    // A stall longer than a whole wait and blink: skip it, open after (a hidden OBS source, a load).
    if (left > this.tuning.intervalSeconds[1] + end) { this.reset(input.spokenTo); return 'open'; }
    for (let guard = 0; left > 0 && guard < 16; guard++) {
      if (this.t < 0) {
        if (left < this.wait) { this.wait -= left; break; }
        left -= this.wait;
        this.t = 0;
        this.inRow++;
      }
      if (this.t + left < end) { this.t += left; break; }
      left -= end - this.t;
      this.t = -1;
      if (this.inRow < this.tuning.doubleLimit && this.random() < this.tuning.doubleChance) this.wait = this.pick(this.tuning.doubleGapSeconds);
      else { this.inRow = 0; this.wait = this.draw(input.spokenTo); }
    }
    return this.state;
  }

  private pick([lo, hi]: [number, number]): number { return lo + (hi - lo) * this.random(); }
  private draw(spokenTo: boolean): number { return this.pick(this.tuning.intervalSeconds) * (spokenTo ? this.tuning.spokenToScale : 1); }
}

type FaceLog = (level: 'info' | 'warn', msg: string) => void;
/** Loads one texture (THREE.TextureLoader's in the page; a stub in the tests). */
type TextureLoad = (url: string) => Promise<THREE.Texture>;

/** The blink on a companion's material: the clock, the open map, and the preloaded half and closed atlases. */
export class BlinkLayer {
  private readonly clock: BlinkClock;
  private half: THREE.Texture | null = null;
  private closed: THREE.Texture | null = null;
  private failed = false;
  private shown: BlinkState = 'open';
  private disposed = false;

  private constructor(
    private readonly id: string,
    private readonly material: THREE.MeshStandardMaterial,
    private readonly open: THREE.Texture,
    readonly tuning: BlinkTuning,
    random: () => number,
    private readonly log: FaceLog,
  ) {
    this.clock = new BlinkClock(tuning, random);
  }

  /**
   * The blink for a placed body, or null (no blink) when the named material is not on the model or has no base map: said
   * once, here. A bad `behaviour.blink` key is said too, and its default used.
   */
  static for(card: { id: string; behaviour: object }, object: THREE.Object3D, random: () => number = Math.random, log: FaceLog = () => undefined): BlinkLayer | null {
    const { tuning, errors } = readBlinkTuning((card.behaviour as Record<string, unknown>).blink);
    if (errors.length) log('warn', `companion '${card.id}': blink data refused (${errors.join('; ')}); the defaults instead`);
    let material: THREE.MeshStandardMaterial | null = null;
    object.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      for (const x of Array.isArray(m) ? m : m ? [m] : []) if (!material && x.name === tuning.material && (x as THREE.MeshStandardMaterial).isMeshStandardMaterial) material = x as THREE.MeshStandardMaterial;
    });
    const mat = material as THREE.MeshStandardMaterial | null;
    if (!mat) { log('info', `companion '${card.id}': no material '${tuning.material}' on the model: no blink`); return null; }
    if (!mat.map) { log('info', `companion '${card.id}': material '${tuning.material}' has no base map to blink on: no blink`); return null; }
    return new BlinkLayer(card.id, mat, mat.map, tuning, random, log);
  }

  /** Suppressed, eyes open: the take-off and the landing (the card's own flight clips). */
  static suppresses(card: { behaviour: { flight?: { clips?: { takeOff?: string; land?: string } } } }, state: { clip: string; posture: string }): boolean {
    const c = card.behaviour.flight?.clips;
    return !!c && (state.clip === c.takeOff || state.clip === c.land);
  }

  /**
   * Asleep, eyes closed (2026-10-29): the card's own sleep clips, its sleep posture's loop and every edge into it
   * (an edge out of it wakes). A card with no postures: the engine's own word for the sleep posture.
   */
  static asleep(card: { behaviour: { postures?: { states?: Record<string, { loop?: string }>; edges?: Array<{ to: string; clip: string }> } } }, state: { clip: string; posture: string }): boolean {
    const p = card.behaviour.postures, sleep = p?.states?.[SLEEP_POSTURE];
    if (!sleep) return state.posture === SLEEP_POSTURE;
    return state.clip === sleep.loop || !!p?.edges?.some((e) => e.to === SLEEP_POSTURE && e.clip === state.clip);
  }

  /**
   * Preload the half and closed atlases (`resolve`: a file next to the card to its URL), each with the open map's sampler.
   * One that fails leaves it open for good, said once.
   */
  async load(load: TextureLoad, resolve: (file: string) => string): Promise<void> {
    const files = [this.tuning.textures.half, this.tuning.textures.closed].map((f) => f.replaceAll('{id}', this.id));
    const got = await Promise.all(files.map(async (f) => { try { return await load(resolve(f)); } catch { return null; } }));
    if (this.disposed) { for (const t of got) t?.dispose(); return; }
    const bad = files.filter((_, i) => !got[i]);
    if (bad.length) {
      this.failed = true;
      for (const t of got) t?.dispose();
      this.log('warn', `companion '${this.id}': the blink's ${bad.join(', ')} did not load: no blink (the eyes stay open)`);
      return;
    }
    for (const t of got) this.inherit(t!);
    [this.half, this.closed] = got as [THREE.Texture, THREE.Texture];
  }

  /** The source map's sampler, UV mapping and colour handling (blink-contract: inherit; sRGB, flipY false). */
  private inherit(t: THREE.Texture): void {
    const o = this.open;
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = o.wrapS; t.wrapT = o.wrapT;
    t.magFilter = o.magFilter; t.minFilter = o.minFilter;
    t.anisotropy = o.anisotropy; t.generateMipmaps = o.generateMipmaps;
    t.channel = o.channel;
    // The same UV mapping (a glTF texture transform included): an atlas of any size lands on the same texels (UVs are
    // normalized), so the 2048 blink atlases sit exactly on the 4096 open map.
    t.offset.copy(o.offset); t.repeat.copy(o.repeat); t.center.copy(o.center); t.rotation = o.rotation;
    t.matrixAutoUpdate = o.matrixAutoUpdate;
    if (!o.matrixAutoUpdate) t.matrix.copy(o.matrix); else t.updateMatrix();
    t.needsUpdate = true;
  }

  get ready(): boolean { return !!this.half && !!this.closed && !this.failed; }
  /** L1 (ruling R-G): the atlases are no longer loading: loaded (`ready`) or failed (no blink). False before `load` and while it runs. */
  get settled(): boolean { return this.ready || this.failed; }
  get state(): BlinkState { return this.shown; }
  get textures(): THREE.Texture[] { return [this.half, this.closed].filter((t): t is THREE.Texture => !!t); }
  /** Seconds until the drawn state next changes; Infinity when there is nothing to blink (not loaded, failed, suppressed). */
  get secondsToChange(): number { return this.ready ? this.clock.secondsToChange : Infinity; }

  /** One frame: step the clock (only once the atlases are in) and put the state's map on, only when it changes. */
  update(dt: number, input: BlinkInput): void {
    if (!this.ready) return;
    this.show(this.clock.update(dt, input));
  }

  private show(s: BlinkState): void {
    if (s === this.shown) return;
    this.shown = s;
    this.material.map = s === 'half' ? this.half! : s === 'closed' ? this.closed! : this.open;
  }

  /** Open, and a fresh wait (a cancel). */
  reset(): void { this.clock.reset(); this.show('open'); }

  /** Unload: the embedded map back, the preloaded atlases freed. */
  dispose(): void {
    this.disposed = true;
    this.show('open');
    this.material.map = this.open;
    this.half?.dispose(); this.closed?.dispose();
    this.half = this.closed = null;
  }
}
