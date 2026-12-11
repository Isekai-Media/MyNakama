/**
 * The contact shadow (WORLD_REQUIREMENTS row 13; the world's desktop note): a soft ellipse at the feet. On a flat stage,
 * and on any surface above the camera's eye, it faces the screen (a flat disc seen from below vanishes); below the eye it
 * lies on the surface. A dark core reads on light backgrounds; a faint light rim reads on dark ones. The world sets its
 * opacity and softness (`contactShadow`); the engine sizes it from the companion.
 */
import * as THREE from 'three';

/** Where the stage puts it, around the anchor (model units), and how it looks; `fade` (0..1, absent 1): aloft, fainter. */
export interface ShadowSpot { x: number; y: number; z: number; width: number; billboard: boolean; opacity: number; softness: number; fade?: number }

/** The light rim: where it peaks (fraction of the radius), its half-width, and its strength against the core. */
const RIM_AT = 0.85;
const RIM_HALF_WIDTH = 0.15;
const RIM_STRENGTH = 0.4;
/** A screen-facing ellipse is this much as tall as it is wide; one lying on a surface, this deep. */
const ELLIPSE_RATIO = 0.22;
const FLAT_DEPTH_RATIO = 0.6;
/** A screen-facing ellipse sits just behind the feet (the body draws over it); one lying down, just above the surface. */
const BEHIND = 0.01;
const ABOVE = 0.002;
const TEXTURE_SIZE = 64;

const smoothstep = (a: number, b: number, x: number) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };

/** One texel at normalised radius r (0 centre, 1 edge): [r, g, b, a] in 0..1 (straight alpha). */
export function shadowTexel(r: number, opacity: number, softness: number): [number, number, number, number] {
  if (r > 1) return [0, 0, 0, 0];
  const core = opacity * (1 - smoothstep(1 - softness, 1, r));
  const rim = opacity * RIM_STRENGTH * Math.max(0, 1 - Math.abs(r - RIM_AT) / RIM_HALF_WIDTH);
  const a = Math.min(1, core + rim);
  const c = a > 0 ? rim / (core + rim) : 0;
  return [c, c, c, a];
}

function texture(opacity: number, softness: number): THREE.DataTexture {
  const n = TEXTURE_SIZE, data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const r = Math.hypot((i + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1);
    const t = shadowTexel(r, opacity, softness), k = (j * n + i) * 4;
    for (let q = 0; q < 4; q++) data[k + q] = Math.round(t[q]! * 255);
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

export class ContactShadow {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private look = '';

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
  }

  update(s: ShadowSpot, anchor: THREE.Vector3): void {
    const look = `${s.opacity}:${s.softness}`;
    if (look !== this.look) {
      this.mesh.material.map?.dispose();
      this.mesh.material.map = texture(s.opacity, s.softness);
      this.mesh.material.needsUpdate = true;
      this.look = look;
    }
    if (s.billboard) {
      this.mesh.rotation.set(0, 0, 0);
      this.mesh.scale.set(s.width, s.width * ELLIPSE_RATIO, 1);
      this.mesh.position.set(anchor.x + s.x, anchor.y + s.y, anchor.z + s.z - BEHIND);
    } else {
      this.mesh.rotation.set(-Math.PI / 2, 0, 0);
      this.mesh.scale.set(s.width, s.width * FLAT_DEPTH_RATIO, 1);
      this.mesh.position.set(anchor.x + s.x, anchor.y + s.y + ABOVE, anchor.z + s.z);
    }
    this.mesh.visible = true;
    this.fade = Math.min(1, Math.max(0, s.fade ?? 1));
    this.strength();
  }

  hide(): void { this.mesh.visible = false; }

  /** The light's strength (the time of day's tint luminance, 0..1): a dimmer light casts a fainter contact shadow. */
  setLight(k: number): void { this.light = Math.min(1, Math.max(0, k)); this.strength(); }

  private light = 1;
  private fade = 1;
  /** Its strength: the light times the altitude's fade (the texture keeps the world's own opacity and softness). */
  private strength(): void { this.mesh.material.opacity = this.light * this.fade; }

  dispose(): void {
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
    this.mesh.geometry.dispose();
  }
}
