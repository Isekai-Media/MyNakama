/**
 * A v2 companion's own outline, for the desktop's click-through hit test, so a click beside
 * the body reaches the app behind it. The cover's box (v2Cover.ts) is the joints' box
 * padded on every side by the skin's furthest reach, so it took clicks well beside the body. This is the body as drawn:
 * its visible meshes' triangles, posed (skinned on the CPU, as three's own bounding box does it) and projected through
 * the stage frame, with `SILHOUETTE_GRAB_PX` of room so a thin leg or a tail tip can still be grabbed.
 *
 * Cost: nothing until a point inside the cover's box asks. Then the pose is read once per drawn pose (the cover's
 * `measure` bumps the pose; a still body or a cursor that keeps asking reads it once), each triangle is tested against
 * its own box first, and the answer for the same pose and pixel is kept.
 *
 * It never draws and never moves the body. A model with no mesh (a bare skeleton, a stand-in) has no outline.
 */
import * as THREE from 'three';
import { project, type StageFrame } from '../space/frame.ts';

/** Room past the drawn body that still counts as the body, stage pixels: a thin leg can still be grabbed. */
export const SILHOUETTE_GRAB_PX = 3;

/**
 * One mesh, read once: its points in bind space (a skinned mesh's `bindMatrix` applied; a rigid mesh's own), its four
 * weights and bones a point, its triangles; and where each point was last drawn.
 */
interface Part { mesh: THREE.Mesh; skinned: boolean; bind: Float32Array; bones: Uint16Array; weights: Float32Array; tris: Uint32Array; xy: Float64Array; mats: Float64Array }

const v = new THREE.Vector3(), m4 = new THREE.Matrix4(), toWorld = new THREE.Matrix4();

/** The squared distance from (px, py) to the segment a-b. */
function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  const ex = ax + dx * t - px, ey = ay + dy * t - py;
  return ex * ex + ey * ey;
}

export class V2Silhouette {
  private readonly parts: Part[];
  /** The pose the projected points are of, and the one asked about last (with its pixel and answer). */
  private readAt = -1;
  private last: { pose: number; x: number; y: number; hit: boolean } | null = null;

  private constructor(parts: Part[]) { this.parts = parts; }

  /** The outline of `object`'s meshes (null: it has none). */
  static of(object: THREE.Object3D): V2Silhouette | null {
    const parts: Part[] = [];
    object.traverse((o) => {
      const m = o as THREE.Mesh;
      const pos = m.isMesh ? m.geometry?.attributes?.position : undefined;
      if (!pos || pos.count < 3) return;
      const idx = m.geometry.index, n = Math.floor((idx ? idx.count : pos.count) / 3), tris = new Uint32Array(n * 3);
      for (let i = 0; i < n * 3; i++) tris[i] = idx ? idx.getX(i) : i;
      const sk = m as THREE.SkinnedMesh, si = sk.isSkinnedMesh ? sk.geometry.attributes.skinIndex : undefined, sw = sk.isSkinnedMesh ? sk.geometry.attributes.skinWeight : undefined;
      const skinned = !!(si && sw && sk.skeleton), bind = new Float32Array(pos.count * 3), bones = new Uint16Array(skinned ? pos.count * 4 : 0), weights = new Float32Array(skinned ? pos.count * 4 : 0);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i); // denormalised (a quantised mesh's int16 points)
        if (skinned) v.applyMatrix4(sk.bindMatrix);
        bind[i * 3] = v.x; bind[i * 3 + 1] = v.y; bind[i * 3 + 2] = v.z;
        if (skinned) for (let c = 0; c < 4; c++) { bones[i * 4 + c] = si!.getComponent(i, c); weights[i * 4 + c] = sw!.getComponent(i, c); }
      }
      parts.push({ mesh: m, skinned, bind, bones, weights, tris, xy: new Float64Array(pos.count * 2), mats: new Float64Array(skinned ? sk.skeleton.bones.length * 16 : 16) });
    });
    return parts.length ? new V2Silhouette(parts) : null;
  }

  /** Is this stage pixel on the body as posed at `pose` (the cover's count of measured poses), seen through `f`? */
  hit(x: number, y: number, f: StageFrame, pose: number): boolean {
    const l = this.last;
    if (l && l.pose === pose && l.x === x && l.y === y) return l.hit;
    if (this.readAt !== pose) { this.read(f); this.readAt = pose; }
    const hit = this.test(x, y);
    this.last = { pose, x, y, hit };
    return hit;
  }

  /**
   * Every point where it is drawn now: posed by its skin, in the world, on the stage. Linear blend skinning as three's
   * `applyBoneTransform` does it, with each bone's matrix taken to the world once (world · bindMatrixInverse · bone ·
   * boneInverse), then four weighted products a point.
   */
  private read(f: StageFrame): void {
    for (const p of this.parts) {
      if (!this.shown(p.mesh)) continue;
      const m = p.mesh as THREE.SkinnedMesh, M = p.mats;
      if (p.skinned) {
        toWorld.multiplyMatrices(m.matrixWorld, m.bindMatrixInverse);
        m.skeleton.bones.forEach((b, k) => { m4.multiplyMatrices(b.matrixWorld, m.skeleton.boneInverses[k]!).premultiply(toWorld); M.set(m4.elements, k * 16); });
      } else M.set(m.matrixWorld.elements);
      const B = p.bind, I = p.bones, W = p.weights, n = B.length / 3;
      for (let i = 0; i < n; i++) {
        const x = B[i * 3]!, y = B[i * 3 + 1]!, z = B[i * 3 + 2]!;
        let wx = 0, wy = 0, wz = 0;
        if (p.skinned) {
          for (let c = 0; c < 4; c++) {
            const w = W[i * 4 + c]!;
            if (!w) continue;
            const o = I[i * 4 + c]! * 16;
            wx += w * (M[o]! * x + M[o + 4]! * y + M[o + 8]! * z + M[o + 12]!);
            wy += w * (M[o + 1]! * x + M[o + 5]! * y + M[o + 9]! * z + M[o + 13]!);
            wz += w * (M[o + 2]! * x + M[o + 6]! * y + M[o + 10]! * z + M[o + 14]!);
          }
        } else {
          wx = M[0]! * x + M[4]! * y + M[8]! * z + M[12]!; wy = M[1]! * x + M[5]! * y + M[9]! * z + M[13]!; wz = M[2]! * x + M[6]! * y + M[10]! * z + M[14]!;
        }
        const s = project(f, v.set(wx, wy, wz));
        p.xy[i * 2] = s.x; p.xy[i * 2 + 1] = s.y;
      }
    }
  }

  private test(x: number, y: number): boolean {
    const g = SILHOUETTE_GRAB_PX, g2 = g * g;
    for (const p of this.parts) {
      if (!this.shown(p.mesh)) continue;
      const xy = p.xy, t = p.tris;
      for (let i = 0; i < t.length; i += 3) {
        const a = t[i]! * 2, b = t[i + 1]! * 2, c = t[i + 2]! * 2;
        const ax = xy[a]!, ay = xy[a + 1]!, bx = xy[b]!, by = xy[b + 1]!, cx = xy[c]!, cy = xy[c + 1]!;
        if (x < Math.min(ax, bx, cx) - g || x > Math.max(ax, bx, cx) + g || y < Math.min(ay, by, cy) - g || y > Math.max(ay, by, cy) + g) continue;
        const d1 = (bx - ax) * (y - ay) - (by - ay) * (x - ax), d2 = (cx - bx) * (y - by) - (cy - by) * (x - bx), d3 = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
        if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) return true;
        if (segDist2(x, y, ax, ay, bx, by) <= g2 || segDist2(x, y, bx, by, cx, cy) <= g2 || segDist2(x, y, cx, cy, ax, ay) <= g2) return true;
      }
    }
    return false;
  }

  /** The mesh and every parent are visible (a hidden prop or a swapped-out part is not the body). */
  private shown(o: THREE.Object3D | null): boolean {
    for (let n = o; n; n = n.parent) if (!n.visible) return false;
    return true;
  }
}
