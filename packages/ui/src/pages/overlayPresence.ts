/**
 * The OBS overlay goes dark when its daemon is gone: a page that lost its
 * daemon must never show a frozen companion. After a short grace (a daemon reload does not flicker
 * the stream) the canvas fades out, then is hidden and the renderer rests (no frames, no GPU). The
 * daemon's return wakes the renderer and fades the canvas back in. While connected nothing changes.
 *
 * The page owns this, beside the engine's own blank (`useAvatarStage` hides its scene on the same
 * drop): the CSS hide holds even when the renderer draws no further frame, which is exactly when
 * the last frame would otherwise stay on the OBS canvas.
 */
import { useEffect, useRef, type RefObject } from 'react';

/** How long a dropped daemon connection may last before the overlay starts to go dark. */
export const DISCONNECT_GRACE_MS = 1500;
/** The fade's length; the canvas is hidden and the renderer rests when it ends. */
export const FADE_MS = 400;
/** The stated window: from the drop to a dark, resting overlay. */
export const DARK_WITHIN_MS = DISCONNECT_GRACE_MS + FADE_MS;

/** Literal classes (Tailwind scans them): the canvas's fade, and its two dark states. */
export const PRESENCE_CANVAS_CLASS = 'transition-opacity duration-[400ms]';
const FADED = 'opacity-0';
const HIDDEN = 'invisible';

export type Presence = 'shown' | 'waiting' | 'fading' | 'dark';

export interface PresenceSinks {
  /** Fade the canvas in (true) or out (false). */
  fade(visible: boolean): void;
  /** Hide the canvas outright (true: draws nothing) or show it again. */
  hide(hidden: boolean): void;
  /** Rest the renderer (true: no frames) or wake it. */
  rest(resting: boolean): void;
}

export interface PresenceTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const browserTimers: PresenceTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** The state machine: shown → (drop) waiting → (grace) fading → (fade) dark; any → (return) shown. */
export class OverlayPresence {
  private state: Presence = 'shown';
  private timer: unknown = undefined;

  constructor(private readonly sinks: PresenceSinks, private readonly timers: PresenceTimers = browserTimers) {}

  get presence(): Presence {
    return this.state;
  }

  update(connected: boolean): void {
    if (connected) this.restore();
    else if (this.state === 'shown') this.after(DISCONNECT_GRACE_MS, 'waiting', () => this.fadeOut());
  }

  dispose(): void {
    this.cancel();
  }

  private fadeOut(): void {
    this.sinks.fade(false);
    this.after(FADE_MS, 'fading', () => {
      this.timer = undefined;
      this.state = 'dark';
      this.sinks.hide(true);
      this.sinks.rest(true);
    });
  }

  private restore(): void {
    const was = this.state;
    this.cancel();
    this.state = 'shown';
    if (was === 'dark') {
      this.sinks.rest(false);
      this.sinks.hide(false);
    }
    if (was === 'fading' || was === 'dark') this.sinks.fade(true);
  }

  private after(ms: number, state: Presence, then: () => void): void {
    this.cancel();
    this.state = state;
    this.timer = this.timers.set(then, ms);
  }

  private cancel(): void {
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = undefined;
  }
}

/** What the page needs from its stage: the daemon connection, and the renderer's rest. */
interface PresenceStage {
  connected: boolean;
  setDormant?: (dormant: boolean) => void;
}

/** The canvas's sinks: literal classes on the element, and the stage's rest. */
export function canvasSinks(canvasRef: RefObject<HTMLCanvasElement | null>, stage: () => PresenceStage): PresenceSinks {
  return {
    fade: (visible) => canvasRef.current?.classList.toggle(FADED, !visible),
    hide: (hidden) => canvasRef.current?.classList.toggle(HIDDEN, hidden),
    rest: (resting) => stage().setDormant?.(resting),
  };
}

/** The overlay page's presence: called last in the page, so the hooks above keep their order. */
export function useOverlayPresence(stage: PresenceStage, canvasRef: RefObject<HTMLCanvasElement | null>): void {
  const latest = useRef(stage);
  latest.current = stage;
  const presence = useRef<OverlayPresence | null>(null);
  useEffect(() => {
    const p = new OverlayPresence(canvasSinks(canvasRef, () => latest.current));
    presence.current = p;
    return () => {
      p.dispose();
      presence.current = null;
    };
  }, [canvasRef]);
  const { connected } = stage;
  useEffect(() => {
    presence.current?.update(connected);
  }, [connected]);
}
