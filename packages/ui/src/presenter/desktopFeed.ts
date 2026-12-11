/**
 * My side of the desktop seam: the shell's window feed (src-tauri/src/desktop_feed.rs, sent as
 * the `desktop-feed` event on change) held as the engine's `DesktopFeed`, which reads it
 * synchronously (packages/ui/src/avatar/stage/desktopPresenter.ts; SURFACE.md § desktop).
 */
import type { DesktopFeed, DesktopWindow } from '../avatar/stage/presenters/desktopPresenter.ts';
import type { StageSizePx } from '../avatar/contracts/stage.ts';

interface FeedSnapshot {
  screen: StageSizePx;
  workArea: { x: number; y: number; width: number; height: number };
  windows: DesktopWindow[];
  /** The foreground app fills this monitor. */
  foregroundFullscreen: boolean;
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseWindow(raw: unknown): DesktopWindow | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Record<string, unknown>;
  if (typeof w.id !== 'string' || ![w.x, w.y, w.width, w.height, w.z].every(num)) return null;
  return {
    id: w.id,
    x: w.x as number,
    y: w.y as number,
    width: w.width as number,
    height: w.height as number,
    z: w.z as number,
    maximised: w.maximised === true,
    fullscreen: w.fullscreen === true,
  };
}

/** The shell's payload, checked: a bad screen or work area refuses it; a bad window is dropped. */
export function parseFeedSnapshot(raw: unknown): FeedSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const screen = r.screen as Record<string, unknown> | undefined;
  const wa = r.workArea as Record<string, unknown> | undefined;
  if (!screen || !num(screen.widthPx) || !num(screen.heightPx)) return null;
  if (!wa || ![wa.x, wa.y, wa.width, wa.height].every(num)) return null;
  const windows = Array.isArray(r.windows) ? r.windows.map(parseWindow).filter((w): w is DesktopWindow => w !== null) : [];
  return {
    screen: { widthPx: screen.widthPx as number, heightPx: screen.heightPx as number },
    workArea: { x: wa.x as number, y: wa.y as number, width: wa.width as number, height: wa.height as number },
    windows,
    foregroundFullscreen: r.foregroundFullscreen === true,
  };
}

/** The live feed. Until the first snapshot it describes the window it is in (no taskbar known). */
export class LiveDesktopFeed implements DesktopFeed {
  private latest: FeedSnapshot;
  private readonly listeners = new Set<() => void>();

  constructor(fallback: StageSizePx) {
    this.latest = {
      screen: { ...fallback },
      workArea: { x: 0, y: 0, width: fallback.widthPx, height: fallback.heightPx },
      windows: [],
      foregroundFullscreen: false,
    };
  }

  /** Take a new snapshot; false (and the last good one kept) when it is malformed. The engine is
   *  told only when something changed (it rebuilds its surfaces then, never per frame). */
  update(raw: unknown): boolean {
    const next = parseFeedSnapshot(raw);
    if (!next) return false;
    const changed = JSON.stringify(next) !== JSON.stringify(this.latest);
    this.latest = next;
    if (changed) this.listeners.forEach((l) => l());
    return true;
  }

  /** The engine contract's change signal (desktopPresenter.ts `DesktopFeed.onChange`). */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  screen(): StageSizePx {
    return { ...this.latest.screen };
  }

  workArea(): FeedSnapshot['workArea'] {
    return { ...this.latest.workArea };
  }

  windows(): DesktopWindow[] {
    return this.latest.windows.map((w) => ({ ...w }));
  }
}
