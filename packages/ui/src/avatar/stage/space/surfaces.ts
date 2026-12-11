/**
 * The surface model (docs/engine/contracts/SURFACE.md, frozen): what the companion can stand on, in stage metres, built
 * from three sources. The stage gives the ground (its line); a world's manifest gives its ground, perches and prop
 * contacts (`manifestSurfaces`); the desktop feed gives the visible runs of window tops as ledges (SURFACE § desktop).
 * On a flat stage every surface is also a line on screen (`lines`: stage pixels from the top), which the companion meets
 * by its paws (contact.ts). Pure; rebuilt when the stage or the feed changes, never per frame.
 */
import type { EdgePolicy, StageConfig, StageEdge, StageSizePx } from '../../contracts/stage.ts';
import { validateSurfaceSet, type EdgeKind, type Surface, type SurfaceAffordance } from '../../contracts/surface.ts';
import { manifestSurfaces, type WorldManifest } from '../../contracts/world.ts';
import { lineY } from './contact.ts';
import type { DesktopWindow } from '../presenters/desktopPresenter.ts';
import type { BodyMetrics, StageFrame } from './frame.ts';

interface SurfaceInputs {
  frame: StageFrame;
  config: StageConfig;
  world: WorldManifest | null;
  flat: boolean;
  metresPerUnit: number;
  body: BodyMetrics;
  /** The desktop feed's screen and windows (screen pixels), on the desktop presenter. */
  desktop?: { screen: StageSizePx; windows: readonly DesktopWindow[] };
}

export interface StageSurfaces {
  surfaces: Surface[];
  /** Flat stage: surface id → its line on screen (stage pixels from the top). */
  lines: ReadonlyMap<string, number>;
  /** Every window top that gave no ledge, and why. */
  notes: string[];
}

const GROUND_ALLOWS: SurfaceAffordance[] = ['stand', 'walk', 'sit', 'lie', 'sleep', 'takeoff', 'land'];
const LEDGE_ALLOWS: SurfaceAffordance[] = ['stand', 'walk', 'sit', 'lie', 'perch', 'edge-sit', 'takeoff', 'land'];
/** SURFACE.md: walking needs a run of two body lengths. */
const WALK_BODY_LENGTHS = 2;

const sideEdge = (p: EdgePolicy): EdgeKind => (p === 'open' ? 'exit' : 'wall');

export function buildSurfaces(i: SurfaceInputs): StageSurfaces {
  const { frame: f, config: c, metresPerUnit: mpu } = i;
  const H = f.sizePx.heightPx;
  const lines = new Map<string, number>();
  const notes: string[] = [];
  const half = (f.visible.width / 2) * mpu;
  const z: [number, number] = f.walk ? [f.walk.z[0] * mpu, f.walk.z[1] * mpu] : [0, 0];
  const edge = (e: StageEdge) => sideEdge(c.edges[e]);
  const ground: Surface = {
    id: 'ground', kind: 'ground', source: i.world ? 'manifest' : c.presenter === 'desktop' ? 'taskbar' : 'stage', y: 0, x: [-half, half], z,
    edges: { xMin: edge('left'), xMax: edge('right'), zFar: 'wall', zNear: 'wall' }, allows: [...GROUND_ALLOWS],
  };
  const surfaces: Surface[] = [ground];
  if (i.flat) lines.set('ground', H - f.groundLinePx);
  if (i.world) {
    const footprintM = (i.body.length ?? i.body.groundRadius * 2) * mpu;
    surfaces.push(...manifestSurfaces(i.world, footprintM).filter((s) => s.kind !== 'ground'));
  }
  if (i.desktop) surfaces.push(...windowLedges(i, lines, notes));
  const errors = validateSurfaceSet(surfaces);
  if (errors.length) notes.push(`surfaces refused: ${errors.join('; ')}`);
  return { surfaces: errors.length ? [ground] : surfaces, lines, notes };
}

/** SURFACE § desktop: the visible run of each window's top, with headroom, from windows that are neither maximised nor fullscreen. */
function windowLedges(i: SurfaceInputs, lines: Map<string, number>, notes: string[]): Surface[] {
  const { frame: f, config: c, metresPerUnit: mpu } = i;
  const { screen, windows } = i.desktop!;
  const W = f.sizePx.widthPx, H = f.sizePx.heightPx;
  const kx = W / screen.widthPx, ky = H / screen.heightPx;
  const groundRow = H - f.groundLinePx, groundY = lineY(f, groundRow);
  const length = i.body.length ?? i.body.groundRadius * 2;
  const out: Surface[] = [];
  for (const w of windows) {
    if (w.maximised || w.fullscreen) continue;
    const row = w.y * ky;
    if (row < c.ceilingPx + c.companionHeightPx) { notes.push(`window ${w.id}: its top has no headroom (within one companion height of the stage's top)`); continue; }
    if (row >= groundRow) continue;
    // The top edge's row is hidden wherever a window above it covers that row.
    let runs: Array<[number, number]> = [[Math.max(0, w.x * kx), Math.min(W, (w.x + w.width) * kx)]];
    for (const o of windows) {
      if (o.z <= w.z || o.y * ky > row || (o.y + o.height) * ky <= row) continue;
      const a = o.x * kx, b = (o.x + o.width) * kx;
      runs = runs.flatMap(([l, r]) => [[l, Math.min(r, a)], [Math.max(l, b), r]] as Array<[number, number]>).filter(([l, r]) => r > l);
    }
    const kept = runs.filter(([l, r]) => {
      if ((r - l) / f.pxPerUnit >= length) return true;
      notes.push(`window ${w.id}: a visible top of ${Math.round(r - l)} px is too short for the companion (${Math.round(length * f.pxPerUnit)} px)`);
      return false;
    });
    const y = (lineY(f, row) - groundY) * mpu;
    kept.forEach(([l, r], k) => {
      const id = kept.length > 1 ? `window:${w.id}:${k}` : `window:${w.id}`;
      const walkable = (r - l) / f.pxPerUnit >= WALK_BODY_LENGTHS * length;
      out.push({
        id, kind: 'ledge', source: 'window', y, x: [((l - W / 2) / f.pxPerUnit) * mpu, ((r - W / 2) / f.pxPerUnit) * mpu], z: [0, 0],
        edges: { xMin: l <= 0 ? 'wall' : 'drop', xMax: r >= W ? 'wall' : 'drop', zNear: 'drop', zFar: 'wall' },
        allows: walkable ? [...LEDGE_ALLOWS] : LEDGE_ALLOWS.filter((a) => a !== 'walk'),
      });
      lines.set(id, row);
    });
  }
  return out;
}
