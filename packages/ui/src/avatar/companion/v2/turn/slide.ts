/**
 * The slide meter: the authoring pipeline's `SlideMeter` (its slide.js), ported. How far
 * a foot travels over the ground while it is ON the ground, read off the finished pose in the world: a foot counts as
 * planted when its joint is within `lift` of its height in the stand. Kept per tag (a turn, a rest): metres slid summed
 * over feet, the foot-seconds planted, and the most one plant slid. Nakama's difference: lengths are divided by `unit`
 * (world units per metre of the authoring pipeline) so the report is in the authoring pipeline's millimetres.
 */
import * as THREE from 'three';

interface Tag { slide: number; footTime: number; time: number; moved: number; events: number; worst: number }
interface SlideReport { mm_per_s: number; worst_mm_one_plant: number; times: number; seconds: number }

export class SlideMeter {
  readonly now: THREE.Vector3[]; readonly was: THREE.Vector3[];
  readonly down: boolean[]; readonly since: number[];
  tags: Record<string, Tag> = {};
  fresh = true;
  private lastTag: string | null = null;
  unit = 1;

  constructor(private readonly feet: THREE.Object3D[], private readonly standY: number[], private readonly lift: number, private readonly groundAt: () => number) {
    this.now = feet.map(() => new THREE.Vector3()); this.was = feet.map(() => new THREE.Vector3());
    this.down = feet.map(() => false); this.since = feet.map(() => 0);
  }
  reset(): void { this.tags = {}; this.fresh = true; this.lastTag = null; }

  /** Once a frame after the pose is final (matrices updated). `moved` = how far the body went this frame. */
  sample(dt: number, tag: string, moved: number): void {
    const b = (this.tags[tag] ??= { slide: 0, footTime: 0, time: 0, moved: 0, events: 0, worst: 0 });
    if (tag !== this.lastTag) { b.events++; this.lastTag = tag; }
    b.time += dt; b.moved += moved;
    const g = this.groundAt(), u = this.unit;
    this.feet.forEach((f, i) => {
      const p = this.now[i]!; f.getWorldPosition(p);
      const down = p.y - g <= (this.standY[i]! + this.lift) * u;
      if (down && this.down[i] && !this.fresh) {
        const d = Math.hypot(p.x - this.was[i]!.x, p.z - this.was[i]!.z) / u; b.slide += d; b.footTime += dt; this.since[i]! += d; b.worst = Math.max(b.worst, this.since[i]!);
      } else if (down) this.since[i] = 0;
      this.down[i] = down; this.was[i]!.copy(p);
    });
    this.fresh = false;
  }

  /** Per tag: mm a second a planted foot slides, the most one plant slid, mm. */
  report(): Record<string, SlideReport> {
    const out: Record<string, SlideReport> = {};
    for (const [tag, b] of Object.entries(this.tags)) {
      out[tag] = { mm_per_s: b.footTime ? +((b.slide / b.footTime) * 1000).toFixed(1) : 0, worst_mm_one_plant: +(b.worst * 1000).toFixed(1), times: b.events, seconds: +b.time.toFixed(2) };
    }
    return out;
  }
}
