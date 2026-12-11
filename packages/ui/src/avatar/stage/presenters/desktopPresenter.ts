/**
 * The desktop presenter: a transparent window over one monitor (the app's window). The work area's bottom (the
 * taskbar's top) is the ground; a taskbar on top is the ceiling; the screen's edges are closed, so the companion stays
 * on the user's screen. The window list (ledges, SURFACE.md) comes from the app's feed later; a stub stands in.
 */
import type { StageSizePx } from '../../contracts/stage.ts';
import { clampHeight, DEFAULT_FOV_DEG, type StagePresenter } from './presenter.ts';

/** A visible top-level window, in screen pixels (SURFACE.md § desktop). */
export interface DesktopWindow { id: string; x: number; y: number; width: number; height: number; z: number; maximised: boolean; fullscreen: boolean }

/** What the desktop tells the engine. The app supplies the real one; `stubDesktopFeed` stands in. */
export interface DesktopFeed {
  /** The monitor the presenter window covers, screen pixels. */
  screen(): StageSizePx;
  /** The monitor minus its taskbars, screen pixels. */
  workArea(): { x: number; y: number; width: number; height: number };
  windows(): DesktopWindow[];
  /** Tells when the windows (or the work area) change; returns the unsubscribe. The surfaces rebuild then, never per frame. */
  onChange?(listener: () => void): () => void;
}

/** The stub feed, with its windows settable (tests, and the desktop window until the app's feed lands). */
interface StubDesktopFeed extends DesktopFeed { set(windows: DesktopWindow[]): void }

/** A feed with a fixed screen and taskbars (pixels taken from each side), and the windows it is given (none by default). */
export function stubDesktopFeed(screen: StageSizePx, taskbar: { top?: number; bottom?: number; left?: number; right?: number } = { bottom: 48 }, windows: DesktopWindow[] = []): StubDesktopFeed {
  const t = { top: 0, bottom: 0, left: 0, right: 0, ...taskbar };
  let current = [...windows];
  const listeners = new Set<() => void>();
  return {
    screen: () => ({ ...screen }),
    workArea: () => ({ x: t.left, y: t.top, width: screen.widthPx - t.left - t.right, height: screen.heightPx - t.top - t.bottom }),
    windows: () => [...current],
    onChange: (l) => { listeners.add(l); return () => listeners.delete(l); },
    set: (next) => { current = [...next]; listeners.forEach((l) => l()); },
  };
}

export function desktopPresenter(feed: DesktopFeed): StagePresenter {
  return {
    // A desktop is flat (SURFACE § desktop: z = [0, 0]); the feed gives the window ledges.
    kind: 'desktop', depthM: [0, 0], fovDeg: DEFAULT_FOV_DEG, world: null, feed,
    declare(canvas, companionHeightPx) {
      const notes: string[] = [];
      const screen = feed.screen(), wa = feed.workArea();
      const k = canvas.heightPx / screen.heightPx; // the canvas may render at another scale than the screen
      const groundLinePx = Math.round((screen.heightPx - (wa.y + wa.height)) * k);
      const ceilingPx = Math.round(wa.y * k);
      const h = clampHeight(companionHeightPx, canvas, notes);
      return {
        config: { presenter: 'desktop', size: { ...canvas }, companionHeightPx: h, groundLinePx, ceilingPx, edges: { left: 'closed', right: 'closed', top: 'closed' } },
        notes,
      };
    },
  };
}
