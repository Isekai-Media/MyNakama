/**
 * Out of bounds is a state (docs/engine/contracts/STAGE.md § Out of bounds): pure, clock-driven, no three.js.
 *
 * Each frame the stage view says where the companion's swept body is (inside the stage, crossing an edge, or wholly
 * outside) and by which edge. Through an OPEN edge it is `leaving`, then `offstage` (it knows it is out, and where it
 * left); after a dwell drawn from the data it is `returning`, with a return script drawn from the data by how it left;
 * back inside, `onstage`. A CLOSED edge is never crossed (the engine clamps there). A resize that strands it is
 * `offstage` at once and returns at once. Every move is one the contract allows (`canMoveOffstage`).
 */
import { canMoveOffstage, type EdgePolicy, type OffstageState, type ReturnScript, type ReturnVia, type StageEdge } from '../../contracts/stage.ts';

export type Where = 'inside' | 'crossing' | 'outside';
export interface Exit { edge: StageEdge; airborne: boolean }
export interface OffstageSpec { offstageSeconds: [number, number]; returns: { ground: ReturnVia[]; air: ReturnVia[]; resize: ReturnVia[] } }

export class OffstageTracker {
  private current: OffstageState = 'onstage';
  private left: Exit | null = null;
  private why: 'exit' | 'resize' | null = null;
  private dwell = 0;

  constructor(
    private readonly spec: OffstageSpec,
    private edges: Record<StageEdge, EdgePolicy>,
    private readonly random: () => number = Math.random,
  ) {}

  get state(): OffstageState { return this.current; }
  /** Where it left (null on stage). */
  get exit(): Exit | null { return this.left; }
  /** Why it is out: it left on purpose, or a resize stranded it (null on stage). */
  get reason(): 'exit' | 'resize' | null { return this.why; }

  /** A presenter's edges changed (a resize may change a stage's policy). */
  setEdges(edges: Record<StageEdge, EdgePolicy>): void { this.edges = edges; }

  /** One frame: returns the return script on the frame it starts, else null. */
  update(dt: number, where: Where, exit: Exit | null): ReturnScript | null {
    switch (this.current) {
      case 'onstage':
        if (where === 'inside' || !exit || this.edges[exit.edge] !== 'open') return null;
        this.move('leaving');
        this.left = exit;
        this.why = 'exit';
        if (where === 'outside') this.goOut();
        return null;
      case 'leaving':
        if (where === 'inside') { this.reset(); return null; }
        if (exit) this.left = exit;
        if (where === 'outside') this.goOut();
        return null;
      case 'offstage':
        this.dwell -= dt;
        return this.dwell <= 0 ? this.startReturn() : null;
      case 'returning':
        if (where === 'inside') this.reset();
        return null;
    }
  }

  /** The stage was resized: if the companion is no longer wholly inside, it is out (reason `resize`) and returns at once. */
  resized(where: Where, exit: Exit | null): ReturnScript | null {
    if (this.current !== 'onstage' || where === 'inside' || !exit) return null;
    this.move('offstage');
    this.left = exit;
    this.why = 'resize';
    this.dwell = 0;
    return this.startReturn();
  }

  private goOut(): void {
    this.move('offstage');
    const [lo, hi] = this.spec.offstageSeconds;
    this.dwell = lo + (hi - lo) * this.random();
  }

  private startReturn(): ReturnScript {
    this.move('returning');
    const exit = this.left!;
    const list = this.why === 'resize' ? this.spec.returns.resize : exit.airborne ? this.spec.returns.air : this.spec.returns.ground;
    const via = list[Math.min(list.length - 1, Math.floor(this.random() * list.length))]!;
    const seconds: [number, number] = this.why === 'resize' ? [0, 0] : [...this.spec.offstageSeconds];
    return { edge: exit.edge, via, offstageSeconds: seconds };
  }

  private reset(): void {
    this.move('onstage');
    this.left = null;
    this.why = null;
  }

  private move(to: OffstageState): void {
    if (!canMoveOffstage(this.current, to)) throw new Error(`out-of-bounds move ${this.current} → ${to} is not in the STAGE contract`);
    this.current = to;
  }
}
