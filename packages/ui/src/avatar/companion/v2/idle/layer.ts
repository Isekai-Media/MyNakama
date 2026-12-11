/**
 * LAYER 1 OF LIFE: always alive, with no clip. Ported from the authoring pipeline's life.js,
 * not redesigned. It rides on top of whatever pose the clip and the small life made:
 *   breathing  the chest joint swells and the neck lifts with it (the joints hung on the chest are put back, so no leg and no wing moves)
 *   weight     standing, it leans its weight to one side and, later, to the other
 *   the tail   a slow sway that runs down the tail, and a flick now and then
 *   the gaze   the head and neck follow something: the viewer, a spot it has noticed, a thing drifting by; or nothing
 * Blinks and the swing of tail, wings and neck are the face's and the springs' own. Every number is the table's `layer`;
 * a joint the companion does not have switches its part off. Its own dice.
 *   restore()          before the clip is applied: the joints as the clips left them
 *   before(dt, ctx)    before the clip is applied: where it looks
 *   after(dt, ctx)     after every other layer: breath, weight, tail
 * Differences forced by Nakama: (1) the jaw is not worked here: Nakama's voice feed already moves it from the real voice
 * (or its flap), where the authoring pipeline had only a flag; (2) a look target the stage gives (the cursor, the viewer when spoken to)
 * wins over this gaze, which then lets go to it rather than to nothing; (3) the lean is laid in the body's own axes and
 * metres (the authoring pipeline's body stands unturned in a metre world, where the two are the same).
 */
import * as THREE from 'three';
import type { BodyAxis } from '../pose.ts';
import type { LifeLayerData } from './table.ts';
import { seededDice } from './director.ts';

const TAU = Math.PI * 2;
const ease = (k: number) => { k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k); };
const q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), wp = new THREE.Vector3();

/** What the layer works on: the model's joints, a turn on top of the clip, the look's target, the body's node. */
export interface LifeKit {
  bones: Record<string, THREE.Bone>;
  addTurn(joint: string, axis: BodyAxis, deg: number): void;
  /** Sets the look-at's target (null: let go, to the stage's own target if it has one). Null: the body has no look-at. */
  look: ((target: THREE.Vector3 | null) => void) | null;
  node: THREE.Object3D;
  /** The standing body's height in its own units (the manifest's `scale.height`). */
  height: number;
}

/**
 * on = the layer is wanted now; still = it stands in its stand loop and nothing is being acted; gaze = its head is its
 * own to turn (no act is playing); look = 'viewer' while it is spoken to; viewer = where the viewer is (world), if known.
 */
export interface LifeCtx { on: boolean; still: boolean; gaze: boolean; look: 'viewer' | null; viewer: THREE.Vector3 | null }

type GazeMode = 'viewer' | 'wander' | 'follow' | 'rest';

export class LifeLayer {
  /** The authoring pipeline's `L`: levels, clocks and counts. */
  readonly L = {
    level: 0, stand: 0, t: 0, dirty: false, voice: null as 'speaking' | 'listening' | null, holding: false, looking: false,
    breathT: 0, breathLen: 0, side: 0, from: 0, to: 0, sideT: 1, shiftIn: 0, flickT: 1, flickIn: 0,
    gaze: { mode: 'rest' as GazeMode, left: 0, at: new THREE.Vector3(), a: 0, b: 0, w: 1 },
    n: { breaths: 0, shifts: 0, flicks: 0, gazes: 0, by: {} as Record<string, number> },
    frames: 0, most: { chest: 0, shiftMm: 0 },
  };
  readonly parts: { breath: boolean; weight: boolean; tail: number; gaze: boolean };
  private readonly rnd: () => number;
  private readonly chest: THREE.Bone | null;
  private readonly kids: THREE.Object3D[];
  private readonly neck: string | null;
  private readonly root: THREE.Bone | null;
  private readonly tail: string[];
  private readonly keep: { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }[];
  private readonly target = new THREE.Vector3();

  constructor(private readonly kit: LifeKit, private readonly cfg: LifeLayerData, rnd: () => number = seededDice(cfg.seed)) {
    this.rnd = rnd;
    const B = cfg.breath, Sh = cfg.shift, T = cfg.tail, b = kit.bones, L = this.L;
    this.chest = b[B.joint] ?? null;
    this.kids = this.chest ? this.chest.children.filter((o) => (o as THREE.Bone).isBone) : [];
    this.neck = b[B.neck] ? B.neck : null;
    this.root = b[Sh.joint] ?? null;
    this.tail = T.joints.filter((n) => b[n]);
    const touched = [...new Set([this.chest, ...this.kids, this.root, this.neck ? b[this.neck] : null, ...this.tail.map((n) => b[n])].filter((o): o is THREE.Object3D => !!o))];
    this.keep = touched.map((o) => ({ o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }));
    L.breathLen = this.pick(...B.seconds); L.shiftIn = this.pick(...Sh.every) * 0.5; L.flickIn = this.pick(...T.flickEvery);
    this.parts = { breath: !!this.chest, weight: !!this.root, tail: this.tail.length, gaze: !!kit.look };
  }

  private pick(a: number, b: number): number { return a + this.rnd() * (b - a); }
  private choose(w: Record<string, number>): string {
    const e = Object.entries(w);
    let r = this.rnd() * e.reduce((t, [, x]) => t + x, 0);
    for (const [k, x] of e) if ((r -= x) <= 0) return k;
    return e[0]![0];
  }

  /**
   * The foot lock's "on the ground" tolerance, millimetres, as the authoring pipeline's body reads it (body.js `hold.lift`): while only
   * the lean holds the paws (standing still, the lock not `locked` by a walk or a turn) it is `shift.holdLiftMm` (12)
   * where that is more than the lock's own (4.5); otherwise the lock's own. Nakama has no foot lock yet (card C brings
   * it): this is where it reads the number.
   */
  liftToleranceMm(lockMm: number, locked: boolean): number {
    const H = this.cfg.shift.holdLiftMm;
    return !locked && this.L.holding && H ? Math.max(lockMm, H) : lockMm;
  }

  restore(): void {
    const L = this.L;
    if (!L.dirty) return;
    for (const k of this.keep) { k.o.position.copy(k.p); k.o.quaternion.copy(k.q); k.o.scale.copy(k.s); }
    L.dirty = false;
  }

  before(dt: number, ctx: LifeCtx): void {
    const L = this.L, G = this.cfg.gaze, look = this.kit.look;
    L.t += dt;
    if (!look) return;
    const g = L.gaze, looks = ctx.on && ctx.gaze;
    if (!looks) { if (L.looking) { look(null); L.looking = false; g.left = 0; } return; }
    const want = ctx.look ?? (L.voice ? 'viewer' : null);
    if (want ? g.mode !== want : (g.left -= dt) <= 0) {
      g.mode = (want ?? this.choose(G.weights)) as GazeMode; g.left = this.pick(...G.dwell); L.n.gazes++; L.n.by[g.mode] = (L.n.by[g.mode] ?? 0) + 1;
      const W = G.window; g.at.set(this.pick(-W.across, W.across), this.pick(...W.up), W.ahead); g.a = this.rnd() * TAU; g.b = this.rnd() * TAU; g.w = TAU / this.pick(...G.followSeconds);
    }
    if (g.mode === 'rest' || (g.mode === 'viewer' && !ctx.viewer)) { look(null); L.looking = true; return; }
    if (g.mode === 'viewer') this.target.copy(ctx.viewer!);
    else {
      const W = G.window, mid = (W.up[0] + W.up[1]) / 2, half = (W.up[1] - W.up[0]) / 2, node = this.kit.node;
      const h = this.kit.height * node.getWorldScale(sc).y, at = node.getWorldPosition(wp);
      const ax = g.mode === 'follow' ? W.across * Math.sin(g.w * L.t + g.a) : g.at.x, up = g.mode === 'follow' ? mid + half * 0.8 * Math.sin(g.w * 1.7 * L.t + g.b) : g.at.y;
      this.target.set(at.x + ax * h, at.y + up * h, at.z + W.ahead * h); // the window is in body heights, so a small body and a tall one look about alike
    }
    look(this.target); L.looking = true;
  }

  after(dt: number, ctx: LifeCtx): void {
    const L = this.L, B = this.cfg.breath, Sh = this.cfg.shift, T = this.cfg.tail, kit = this.kit;
    L.level += ((ctx.on ? 1 : 0) - L.level) * (1 - Math.exp(-dt / this.cfg.ease));
    L.stand += ((ctx.on && ctx.still ? 1 : 0) - L.stand) * (1 - Math.exp(-dt / Sh.ease));
    L.holding = ctx.still && L.stand > 0.02 && !!this.root; // the paws are held only while it stands still: a clip that lifts a paw must be free to
    if (L.level < 0.002) { L.frames++; return; }
    for (const k of this.keep) { k.p.copy(k.o.position); k.q.copy(k.o.quaternion); k.s.copy(k.o.scale); }
    L.dirty = true;
    // breath: in over the first 0.42 of it, out over the rest
    if ((L.breathT += dt / L.breathLen) >= 1) { L.breathT -= 1; L.breathLen = this.pick(...B.seconds); L.n.breaths++; }
    const br = L.breathT < 0.42 ? ease(L.breathT / 0.42) : 1 - ease((L.breathT - 0.42) / 0.58), k = L.level;
    if (this.chest) {
      const g = 1 + B.chest * br * k;
      this.chest.scale.multiplyScalar(g);
      for (const o of this.kids) { o.position.divideScalar(g); o.scale.divideScalar(g); }
      L.most.chest = Math.max(L.most.chest, g - 1);
    }
    if (this.neck) kit.addTurn(this.neck, 'x', -B.neckDeg * br * k);
    // weight: to one side, and after a while to the other
    const root = this.root;
    if (root?.parent) {
      if (ctx.still && (L.shiftIn -= dt) <= 0) { L.from = L.side; L.to = (L.side > 0 ? -1 : L.side < 0 ? 1 : this.rnd() < 0.5 ? -1 : 1) * this.pick(0.55, 1); L.sideT = 0; L.shiftIn = this.pick(...Sh.every); L.n.shifts++; }
      if (L.sideT < 1) { L.sideT = Math.min(1, L.sideT + dt / Sh.seconds); L.side = L.from + (L.to - L.from) * ease(L.sideT); }
      const off = (L.side * Sh.mm) / 1000 * L.stand;
      if (Math.abs(off) > 1e-6) {
        // sideways along the body's own x and down, in its own metres; then into the root's parent's frame
        const node = kit.node;
        v.set(off, -Math.abs(off) * Sh.sink, 0).applyQuaternion(node.getWorldQuaternion(q)).multiply(node.getWorldScale(sc));
        root.parent.getWorldQuaternion(q).invert(); root.parent.getWorldScale(sc);
        v.applyQuaternion(q).divide(sc); root.position.add(v);
        kit.addTurn(Sh.joint, 'z', Sh.rollDeg * L.side * L.stand); L.most.shiftMm = Math.max(L.most.shiftMm, Math.abs(off) * 1000);
      }
    }
    // tail: a slow wave down it, and a flick now and then
    if (this.tail.length) {
      if (L.flickT >= 1 && (L.flickIn -= dt) <= 0) { L.flickT = 0; L.flickIn = this.pick(...T.flickEvery); L.n.flicks++; }
      if (L.flickT < 1) L.flickT = Math.min(1, L.flickT + dt / T.flickSeconds);
      const fl = L.flickT < 1 ? Math.sin(Math.PI * L.flickT) : 0, n = this.tail.length;
      this.tail.forEach((j, i) => kit.addTurn(j, 'y', (T.swayDeg * Math.sin(TAU * L.t / T.seconds - i * T.lag) + T.flickDeg * fl * Math.sin(TAU * 2 * L.flickT - i * 0.9) * (i + 1) / n) * k));
    }
    L.frames++;
  }
}
