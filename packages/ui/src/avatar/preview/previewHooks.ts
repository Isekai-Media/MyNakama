/**
 * The stage-local hooks of the Companion Studio's preview (the studio-hooks and energy-modes cards): `playClip` plays one
 * of the stage companion's clips through its state machine, `setPreviewHour` lights the stage at an hour (null follows
 * the clock), `showcase(on)` tours every clip back to back, `onReadout(cb)` hears its readout about once a second, and
 * `goToSpot(spot, settle)` sends the companion to a spot (id or kind) or a surface to perch or edge-sit there (C7), and
 * `flyTo(x, height, z?)` flies it to a world x at a height above the floor, at a world depth z when given (slice C, the
 * preview's fly op; z since round 9), and `cameraMove(move)` / `cameraReset()` move the preview's drawn camera and give back
 * the layout's (previewCamera.ts: session only, the companion's stage untouched).
 * Each calls this page's renderer and nothing else: never the daemon, never a broadcast. Where they exist (the one-dragon
 * card, the 2026-11-03 pick, frozen contract 3): the control hooks (play, hour, showcase, spot, fly, camera) on the
 * studio's preview (`?preview=1`) AND on the OBS source's overlay page, which maps the studio's relayed ops onto them;
 * the listen hooks (readout, engine state, load) on the preview only (the OBS source sends those only while a studio
 * watches: studioWatch.ts). The Studio's own canvas and the desktop presenter get none.
 */
import { socketKind } from './socketKind.ts';
import type { ShowcaseReadout } from '../stage/moves/showcase.ts';
import type { SpotSettle } from '../stage/host/stageHost.ts';
import type { CameraMove } from './previewCamera.ts';
import type { ReactionSnapshot } from '../companion/reactionQueue.ts';
import type { StagePresence } from '../stage/v2/v2Presence.ts';
import { PREVIEW_LOAD_STAGES, type PreviewLoadReport, type PreviewLoadStage } from '../../lib/previewBridge.ts';

export type { ShowcaseReadout } from '../stage/moves/showcase.ts';

/** What the hooks drive: this page's renderer (AvatarRenderer.playClip / setPreviewHour / showcase). */
interface PreviewTarget {
  playClip(name: string): boolean;
  setPreviewHour(hour: number | null): void;
  showcase(on: boolean): boolean;
  goToSpot(spot: string, settle?: SpotSettle): boolean;
  flyTo(x: number, height: number, z?: number): boolean;
  cameraMove(move: CameraMove): boolean;
  cameraReset(): boolean;
}

interface PreviewHooks {
  playClip?: (name: string) => boolean;
  setPreviewHour?: (hour: number | null) => void;
  showcase?: (on: boolean) => boolean;
  onReadout?: (cb: (r: ShowcaseReadout) => void) => () => void;
  /** C7: the answer is the renderer's own `preview spot` log line, so the hook returns nothing. */
  goToSpot?: (spot: string, settle?: SpotSettle) => void;
  /** Slice C (the fly op): a directed flight to a world x and a height; the answer is the renderer's `preview fly` line. */
  flyTo?: (x: number, height: number, z?: number) => void;
  /** The studio camera: orbit [dtheta, dphi], pan [dx, dy] in stage pixels, dolly k; the drawn view only, session only. */
  cameraMove?: (move: CameraMove) => void;
  /** The studio camera back to the stage layout's own camera (the overlay's true frame). */
  cameraReset?: () => void;
  /** R1: what the engine is doing, on change and at most 4 times a second (EngineStateHub); returns the unsubscribe. */
  onEngineState?: (cb: (s: EngineState) => void) => () => void;
  /** L1: the model, the animations and the stage as they load (LoadHub: the latest per stage replayed); returns the unsubscribe. */
  onLoadProgress?: (cb: (r: PreviewLoadReport) => void) => () => void;
}

/** The page's readouts: the renderer emits into it, the studio's bridge listens (before or after the renderer exists). */
export class ReadoutHub {
  private readonly subs = new Set<(r: ShowcaseReadout) => void>();
  on(cb: (r: ShowcaseReadout) => void): () => void { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  emit(r: ShowcaseReadout): void { for (const cb of this.subs) cb(r); }
}

/** R1 (the wave map's frozen contract): the Idle phase, as the idle director reads it. */
export type IdlePhase = 'sleep' | 'stir' | 'sit' | 'lap' | 'rest' | 'wake';
/** R1: what the engine is doing now (stageHost.engineState()); the studio's readout line under the canvas. */
export interface EngineState {
  energy: string;
  clip: string;
  idlePhase: IdlePhase | null;
  reactions: ReactionSnapshot;
  lastManeuver: { clip: string; ok: boolean; reason?: string } | null;
  /** Where the companion is on the frame (inside, crossing, outside, by which edge) and whether it is away on purpose (a v2 companion; absent before its first layout). */
  stage?: StagePresence;
}

/** R1: at most 4 states a second. */
const ENGINE_STATE_MIN_MS = 250;

/** What counts as a change: every field, with each cooldown read in whole seconds (a countdown is one change a second). */
function engineStateKey(s: EngineState): string {
  const cool = Object.fromEntries(Object.entries(s.reactions.cooldownLeft).map(([k, v]) => [k, Math.ceil(v)]));
  return JSON.stringify({ ...s, reactions: { ...s.reactions, cooldownLeft: cool } });
}

/**
 * R1: the page's engine state. The renderer offers a state each update while someone listens; subscribers hear it on
 * change, at most once per ENGINE_STATE_MIN_MS, and always the latest (a change inside the window is sent when it
 * opens, even if no frame follows). A late subscriber hears the last state at once.
 */
export class EngineStateHub {
  private readonly subs = new Set<(s: EngineState) => void>();
  private last: { key: string; state: EngineState } | null = null;
  private lastAt = -Infinity;
  private pending: { key: string; state: EngineState } | null = null;
  private timer: unknown = null;

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly later: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
    private readonly cancel: (id: unknown) => void = (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  ) {}

  /** Someone listens (the renderer builds no state otherwise). */
  get listening(): boolean { return this.subs.size > 0; }

  on(cb: (s: EngineState) => void): () => void {
    this.subs.add(cb);
    if (this.last) cb(this.last.state);
    return () => { this.subs.delete(cb); if (!this.subs.size) this.clearPending(); };
  }

  offer(state: EngineState): void {
    const key = engineStateKey(state);
    if (key === this.last?.key) { this.clearPending(); return; }
    const wait = this.lastAt + ENGINE_STATE_MIN_MS - this.now();
    if (wait <= 0) { this.clearPending(); this.send({ key, state }); return; }
    this.pending = { key, state };
    this.timer ??= this.later(() => { this.timer = null; const p = this.pending; this.pending = null; if (p) this.send(p); }, wait);
  }

  private send(p: { key: string; state: EngineState }): void {
    this.last = p;
    this.lastAt = this.now();
    for (const cb of this.subs) cb(p.state);
  }

  private clearPending(): void {
    this.pending = null;
    if (this.timer !== null) { this.cancel(this.timer); this.timer = null; }
  }
}

/** L1's follow-up (ruling, 2026-11-02): at most 4 progress reports a second per stage. */
export const LOAD_PROGRESS_MIN_MS = 250;

/**
 * L1 (the loading overlay card's frozen contract): the page's load reports. The renderer emits each stage's progress,
 * completion or failure; a subscriber hears them, and a late one the latest per stage at once, in the pipeline's order.
 * A stage is done or failed at most once per page load: later reports for it are dropped. A count that is not finite
 * and at least 0 is left out. Progress is throttled per stage (the follow-up: one preview load sent 1,007, a progress per
 * chunk): at most one per LOAD_PROGRESS_MIN_MS, always the latest, the last by a trailing send. Done and failed pass at
 * once and cancel that stage's pending progress. The only timer is that trailing send (no progress is ever made up).
 */
export class LoadHub {
  private readonly subs = new Set<(r: PreviewLoadReport) => void>();
  private readonly latest = new Map<PreviewLoadStage, PreviewLoadReport>();
  private readonly sentAt = new Map<PreviewLoadStage, number>();
  private readonly pending = new Map<PreviewLoadStage, { report: PreviewLoadReport; timer: unknown }>();

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly later: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
    private readonly cancel: (id: unknown) => void = (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  ) {}

  on(cb: (r: PreviewLoadReport) => void): () => void {
    this.subs.add(cb);
    for (const stage of PREVIEW_LOAD_STAGES) { const r = this.latest.get(stage); if (r) cb(r); }
    return () => { this.subs.delete(cb); };
  }

  emit(report: PreviewLoadReport): void {
    const last = this.latest.get(report.stage);
    if (last && last.state !== 'progress') return; // done or failed: once per page load
    const count = (n: number | undefined) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
    const r: PreviewLoadReport = { stage: report.stage, state: report.state };
    if (count(report.loaded)) r.loaded = report.loaded;
    if (count(report.total)) r.total = report.total;
    if (report.unit) r.unit = report.unit;
    if (report.error !== undefined) r.error = report.error;
    this.latest.set(r.stage, r);
    if (r.state !== 'progress') { this.drop(r.stage); this.send(r); return; }
    const wait = (this.sentAt.get(r.stage) ?? -Infinity) + LOAD_PROGRESS_MIN_MS - this.now();
    if (wait <= 0) { this.drop(r.stage); this.send(r); return; }
    const held = this.pending.get(r.stage);
    if (held) { held.report = r; return; }
    const entry = { report: r, timer: null as unknown };
    entry.timer = this.later(() => { if (this.pending.get(r.stage) === entry) { this.pending.delete(r.stage); this.send(entry.report); } }, wait);
    this.pending.set(r.stage, entry);
  }

  /** This stage has finished (done or failed). */
  settled(stage: PreviewLoadStage): boolean { const r = this.latest.get(stage); return !!r && r.state !== 'progress'; }

  private send(r: PreviewLoadReport): void {
    this.sentAt.set(r.stage, this.now());
    for (const cb of this.subs) cb(r);
  }

  private drop(stage: PreviewLoadStage): void {
    const held = this.pending.get(stage);
    if (held) { this.cancel(held.timer); this.pending.delete(stage); }
  }
}

/**
 * L1's animations stage: one progress report per card clip the model holds (in card order), then done once the clip
 * set is registered. A card clip the model lacks is named in `missing` (a warning, never a failure).
 */
export function animationLoad(cardClips: readonly string[], modelClips: Iterable<string>): { reports: PreviewLoadReport[]; missing: string[] } {
  const have = new Set(modelClips), total = cardClips.length, reports: PreviewLoadReport[] = [], missing: string[] = [];
  let loaded = 0;
  for (const clip of cardClips) {
    if (!have.has(clip)) { missing.push(clip); continue; }
    reports.push({ stage: 'animations', state: 'progress', loaded: ++loaded, total, unit: 'clips' });
  }
  reports.push({ stage: 'animations', state: 'done', loaded, total, unit: 'clips' });
  return { reports, missing };
}

/** The hooks for this page: the control hooks on the preview and the OBS source, the listen hooks on the preview only. */
export function previewHooks(search: string, source: 'studio' | 'overlay', target: () => PreviewTarget | null, hub: ReadoutHub = new ReadoutHub(), engine: EngineStateHub = new EngineStateHub(), loads: LoadHub = new LoadHub()): PreviewHooks {
  const kind = socketKind(source, search);
  if (kind !== 'preview' && kind !== 'overlay') return {};
  const control: PreviewHooks = {
    playClip: (name) => target()?.playClip(name) ?? false,
    setPreviewHour: (hour) => target()?.setPreviewHour(hour),
    showcase: (on) => target()?.showcase(on) ?? false,
    goToSpot: (spot, settle) => { target()?.goToSpot(spot, settle); },
    flyTo: (x, height, z) => { if (z === undefined) target()?.flyTo(x, height); else target()?.flyTo(x, height, z); },
    cameraMove: (move) => { target()?.cameraMove(move); },
    cameraReset: () => { target()?.cameraReset(); },
  };
  if (kind === 'overlay') return control;
  return { ...control, onReadout: (cb) => hub.on(cb), onEngineState: (cb) => engine.on(cb), onLoadProgress: (cb) => loads.on(cb) };
}
