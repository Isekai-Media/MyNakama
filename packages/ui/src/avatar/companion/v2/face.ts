/**
 * The face (the authoring pipeline's kit.js 362–415, ported): two inputs drive it. `setLoudness(0..1)` once a frame opens the jaw joint
 * and picks the mouth frame; a timer blinks the eye patches. `emote(name, seconds)` shows the eye and mouth frames the
 * manifest lists under `face.emotions[name]`; a blink and speech draw over it. A patch is a copy of the model's own skin
 * round `centre` (body axes, metres), drawn on top with one frame of the atlas (`buildFacePatches`). Every number that is
 * not the manifest's is the authoring pipeline's, named here.
 */
import * as THREE from 'three';
import type { ManifestFace } from '@nakama/contracts/companion';
import type { Pose } from './pose.ts';

/** The first blink comes this long after the face is built, seconds (the authoring pipeline's). */
export const FIRST_BLINK_S = 1.5;
/** A double blink: the second comes this long after the first opens, seconds. */
const DOUBLE_BLINK_GAP_S = 0.12;
/** An emotion shown with no length given lasts this long, seconds. */
const EMOTE_DEFAULT_S = 2.5;
/** Under this level a rounded sound ('o', 'u', 'w') shows the `o` mouth; above it the mouth is open whatever the sound. */
const ROUND_MOUTH_BELOW = 0.75;
/** A jaw turn under this, degrees, is not applied (the clip's own jaw stays exactly as it is). */
const JAW_TURN_MIN_DEG = 0.01;
/** The patch's radius of search round its centre: the half-diagonal of its size, this much larger. */
const PATCH_SEARCH = 1.08;
/** The inner share of that radius whose triangles set the patch's facing. */
const PATCH_CORE = 0.6;
/** A triangle is kept when its facing is at least this close to the patch's (the cosine): no back faces, no deep folds. */
const PATCH_FACING_MIN = 0.15;
/** Without `depth`, a triangle may lie this share of the patch's larger side in front of or behind its centre. */
const PATCH_DEPTH_SHARE = 0.6;
/** The patch skin is lifted off the model along its normals by this, in the authoring pipeline's body scale (0.6 mm on a 0.68 m body). */
const PATCH_LIFT = 0.0006;
/** The patch is drawn after the body (and pulled toward the camera) so it never fights the skin under it. */
const PATCH_RENDER_ORDER = 2;
const PATCH_POLYGON_OFFSET = -4;
/** The patch material's roughness, the model's own look (standard shading). */
const PATCH_ROUGHNESS = 0.85;

/** One built patch: its mesh (riding the model's skeleton), its frames by state, whether it is an eye. */
interface FacePatchMesh { name: string; mesh: THREE.SkinnedMesh; frames: Record<string, THREE.Texture>; eye: boolean; triangles: number }

export class FaceLayer {
  /** The input this frame, 0..1, and whether the sound is rounded. */
  loud = 0;
  round = false;
  /** The level the mouth shows, eased toward `loud` (attack up, release down). */
  level = 0;
  eye: string | null = null;
  mouth: string | null = null;
  blinks = 0;
  emotion: string | null = null;
  /** The face patches are drawn (the S9 A/B switch); off, the jaw still moves. */
  patchesOn = true;
  patches: FacePatchMesh[] = [];
  private blink: { t: number; second: boolean } | null = null;
  private blinkIn = FIRST_BLINK_S;
  private second = false;
  private emoteT = 0;
  private readonly jaw: string | null;

  constructor(readonly spec: ManifestFace, private readonly pose: Pose, private readonly random: () => number = Math.random) {
    this.jaw = pose.has(spec.jaw.joint) ? spec.jaw.joint : null;
  }

  get emotions(): string[] { return Object.keys(this.spec.emotions ?? {}); }

  /** THE speech input: 0..1, once a frame (the TTS voice's loudness). */
  setLoudness(v: number, round = false): void { this.loud = Math.min(1, Math.max(0, v)); this.round = round; }

  /** Shows an emotion's frames for `seconds`; false (and none shown) when the manifest declares no such emotion. */
  emote(name: string, seconds = EMOTE_DEFAULT_S): boolean {
    this.emotion = this.spec.emotions?.[name] ? name : null;
    this.emoteT = seconds;
    return this.emotion !== null;
  }

  /** One blink now, with no double after it (an Idle act line's `blink`: the eyes are painted, so a clip cannot hold one). */
  blinkNow(): void { this.blink = { t: 0, second: true }; }
  /** The face's own next blink waits at least `seconds` (none under way): while an act's own blink is due. */
  holdBlinks(seconds: number): void { if (!this.blink) this.blinkIn = Math.max(this.blinkIn, seconds); }

  setPatches(on: boolean): void { this.patchesOn = on; if (!on) for (const p of this.patches) p.mesh.visible = false; }

  /** One frame, after the clip, the sway and the look: blink, the level, the frames, the jaw. `clipEyes` is the clip's `eyes`. */
  step(dt: number, clipEyes?: string): void {
    const B = this.spec.blink, Sp = this.spec.speech;
    if (dt) { // blinking runs on its own
      const b = this.blink;
      if (b) {
        b.t += dt;
        this.eye = b.t < B.close ? 'half' : b.t < B.close + B.hold ? 'closed' : b.t < B.close + B.hold + B.open ? 'half' : null;
        if (b.t >= B.close + B.hold + B.open) {
          this.blink = null; this.blinks++;
          this.blinkIn = this.random() < B.double && !b.second ? DOUBLE_BLINK_GAP_S : B.every[0] + this.random() * (B.every[1] - B.every[0]);
          this.second = this.blinkIn === DOUBLE_BLINK_GAP_S;
        }
      } else if ((this.blinkIn -= dt) <= 0) { this.blink = { t: 0, second: this.second }; this.second = false; }
    }
    const k = 1 - Math.exp(-dt / (this.loud > this.level ? Sp.attack : Sp.release));
    this.level += (this.loud - this.level) * (dt ? k : 1);
    this.mouth = this.level < Sp.half ? null : this.round && this.level < ROUND_MOUTH_BELOW ? 'o' : this.level < Sp.open ? 'half' : 'open';
    if (this.emotion && dt && (this.emoteT -= dt) <= 0) this.emotion = null;
    const em = this.emotion ? this.spec.emotions?.[this.emotion] : undefined;
    const eye = clipEyes === 'closed' ? 'closed' : this.eye || em?.eye || null, mouth = this.mouth || em?.mouth || null;
    if (this.patchesOn) for (const p of this.patches) showFrame(p, p.eye ? eye : mouth);
    if (this.jaw) { const deg = this.spec.jaw.open * this.level; if (deg > JAW_TURN_MIN_DEG) this.pose.addTurn(this.jaw, 'x', deg); }
  }
}

/** A patch with a `rest` frame (a drawn eye) shows it whenever nothing else is asked; without one it hides. */
function showFrame(p: FacePatchMesh, f: string | null): void {
  const t = p.frames[f || 'rest'], mat = p.mesh.material as THREE.MeshStandardMaterial;
  p.mesh.visible = !!t;
  if (t && mat.map !== t) {
    const hadMap = !!mat.map;
    mat.map = t;
    // Only trigger shader program re-validation on the first map assignment (toggles USE_MAP);
    // swapping between atlas frame textures uses the same compiled program directly.
    if (!hadMap) mat.needsUpdate = true;
  }
}

/** Each atlas frame as its own view of the one atlas texture (one cell wide), by frame name. */
export function atlasFrames(atlas: THREE.Texture, spec: ManifestFace['atlas']): Record<string, THREE.Texture> {
  const img = atlas.image as { width?: number } | null | undefined;
  const share = img?.width ? spec.cell / img.width : 1 / spec.frames.length, out: Record<string, THREE.Texture> = {};
  spec.frames.forEach((n, i) => {
    const t = atlas.clone();
    t.repeat.set(share, 1); t.offset.set(i * share, 0); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
    out[n] = t;
  });
  return out;
}

/**
 * The face patches, cut from the model's own triangles round each patch's centre (body axes at rest: the model must be
 * in its rest pose, at the object's origin frame). Each is a skinned mesh on the model's skeleton, hidden until a frame
 * is asked. `S` is the authoring pipeline's body scale (a 0.68 m companion is 1); `gradient` makes them toon (the toon shading's).
 */
export function buildFacePatches(mesh: THREE.SkinnedMesh, spec: ManifestFace, S: number, frames: Record<string, THREE.Texture>, gradient: THREE.Texture | null = null, body: THREE.Object3D | null = null): FacePatchMesh[] {
  const g = mesh.geometry, pos = g.attributes.position as THREE.BufferAttribute, idx = g.index;
  if (!idx || !g.attributes.normal || !g.attributes.skinIndex || !g.attributes.skinWeight) return [];
  mesh.updateWorldMatrix(true, false);
  const mw = mesh.matrixWorld.clone();
  if (body) { body.updateWorldMatrix(true, false); mw.premultiply(body.matrixWorld.clone().invert()); } // body axes, wherever the object is placed
  const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], cen = new THREE.Vector3(), tn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const out: FacePatchMesh[] = [];
  for (const [name, sp] of Object.entries(spec.patches)) {
    const c = new THREE.Vector3(...sp.centre), [w, h] = sp.size, R = (Math.hypot(w, h) / 2) * PATCH_SEARCH, near: { t: number; n: THREE.Vector3; c: THREE.Vector3 }[] = [], n = new THREE.Vector3();
    for (let t = 0; t < idx.count; t += 3) { // the model's own triangles round the centre
      for (let k = 0; k < 3; k++) P[k]!.fromBufferAttribute(pos, idx.getX(t + k)).applyMatrix4(mw);
      cen.copy(P[0]!).add(P[1]!).add(P[2]!).multiplyScalar(1 / 3);
      const d = cen.distanceTo(c);
      if (d > R) continue;
      tn.copy(e1.subVectors(P[1]!, P[0]!).cross(e2.subVectors(P[2]!, P[0]!)));
      near.push({ t, n: tn.clone().normalize(), c: cen.clone() });
      if (d < R * PATCH_CORE) n.add(tn);
    }
    n.normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(n).normalize(), v = n.clone().cross(u), depth = sp.depth ?? Math.max(w, h) * PATCH_DEPTH_SHARE;
    const keep = near.filter((q) => q.n.dot(n) > PATCH_FACING_MIN && Math.abs(q.c.clone().sub(c).dot(n)) < depth);
    const vmap = new Map<number, number>(), ids: number[] = [];
    for (const q of keep) for (let k = 0; k < 3; k++) { const i = idx.getX(q.t + k); if (!vmap.has(i)) vmap.set(i, vmap.size); ids.push(vmap.get(i)!); }
    const N = vmap.size, gp = new Float32Array(N * 3), gn = new Float32Array(N * 3), gu = new Float32Array(N * 2), gi = new Uint16Array(N * 4), gw = new Float32Array(N * 4);
    const nor = g.attributes.normal as THREE.BufferAttribute, si = g.attributes.skinIndex as THREE.BufferAttribute, sw = g.attributes.skinWeight as THREE.BufferAttribute;
    const lp = new THREE.Vector3(), ln = new THREE.Vector3(), wp = new THREE.Vector3();
    for (const [i, j] of vmap) {
      lp.fromBufferAttribute(pos, i); ln.fromBufferAttribute(nor, i); wp.copy(lp).applyMatrix4(mw).sub(c);
      lp.addScaledVector(ln, PATCH_LIFT * S);
      gp.set([lp.x, lp.y, lp.z], j * 3); gn.set([ln.x, ln.y, ln.z], j * 3);
      const uu = 0.5 + wp.dot(u) / w;
      gu.set([sp.mirror ? 1 - uu : uu, 0.5 + wp.dot(v) / h], j * 2);
      gi.set([si.getX(i), si.getY(i), si.getZ(i), si.getW(i)], j * 4); gw.set([sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)], j * 4);
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(gp, 3)); pg.setAttribute('normal', new THREE.BufferAttribute(gn, 3)); pg.setAttribute('uv', new THREE.BufferAttribute(gu, 2));
    pg.setAttribute('skinIndex', new THREE.BufferAttribute(gi, 4)); pg.setAttribute('skinWeight', new THREE.BufferAttribute(gw, 4)); pg.setIndex(ids);
    const mo = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: PATCH_POLYGON_OFFSET, polygonOffsetUnits: PATCH_POLYGON_OFFSET };
    const mat = gradient ? new THREE.MeshToonMaterial({ ...mo, gradientMap: gradient }) : new THREE.MeshStandardMaterial({ ...mo, roughness: PATCH_ROUGHNESS, metalness: 0 });
    const pm = new THREE.SkinnedMesh(pg, mat);
    pm.name = `face:${name}`;
    pm.bind(mesh.skeleton, mesh.bindMatrix);
    pm.position.copy(mesh.position); pm.quaternion.copy(mesh.quaternion); pm.scale.copy(mesh.scale);
    pm.frustumCulled = false; pm.renderOrder = PATCH_RENDER_ORDER; pm.visible = false;
    mesh.parent?.add(pm);
    const own = Object.fromEntries(Object.entries(sp.frames).flatMap(([state, f]) => (frames[f] ? [[state, frames[f]!]] : [])));
    out.push({ name, mesh: pm, frames: own, eye: name.startsWith('eye'), triangles: keep.length });
  }
  return out;
}
