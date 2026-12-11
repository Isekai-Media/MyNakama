/**
 * Click-through except on the companion. While the window ignores the cursor it gets no mouse
 * events, so the shell watches the cursor in its own process (no IPC per sample) and tells the
 * page only when it moves (src-tauri/src/cursor_watch.rs). Each move asks the engine "is this point
 * on the companion?"; a still cursor inside the window is re-tested here, in the page, because the
 * companion can walk under it. The window's ignore-cursor state flips only when the answer changes, and the same
 * answer turns the pointer into the system hand while a click would reach the companion.
 * Cost while the cursor is still: no IPC at all, and a local hit test every STILL_RETEST_MS.
 */

/** A still cursor is re-tested this often: the old poll's cadence (every fifth 50 ms tick). */
export const STILL_RETEST_MS = 250;

/** The cursor in the page's CSS pixels, or null when it is outside the window. */
export type Cursor = [number, number] | null;

interface ClickThroughDeps {
  /** One read of the cursor, at the start (moves sent before the page listened are not replayed). */
  cursor: () => Promise<Cursor>;
  /** The shell's move reports; returns the unsubscribe. */
  onCursor: (moved: (cursor: Cursor) => void) => () => void;
  /** The engine's hit test. */
  hitTest: (x: number, y: number) => boolean;
  /** true = clicks pass through the window. */
  setThrough: (through: boolean) => Promise<void>;
  /**
   * true = the pointer is the hand: the cursor is on the companion and the window takes the click. Called on a change
   * only, from the SAME hit answer as `setThrough`, so the hand and the click never disagree. While a menu holds the
   * window it takes clicks everywhere, but the hand stays only on the companion.
   */
  hand: (on: boolean) => void;
}

export class ClickThroughGate {
  /** The window opens click-through (the shell sets it so). */
  private through = true;
  /** The pointer starts as the arrow. */
  private handOn = false;
  private cursor: Cursor = null;
  private heard = false;
  private resting = false;
  /** A menu is open: the window takes every click, so a click off the menu can close it. Resting still wins. */
  private held = false;
  private retest: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly deps: ClickThroughDeps) {}

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.deps.onCursor((cursor) => this.moved(cursor));
    void this.deps
      .cursor()
      .then((cursor) => {
        if (!this.heard && this.unsubscribe) this.moved(cursor);
      })
      .catch(() => undefined);
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.schedule(false);
    this.showHand(false);
  }

  /** Resting (fullscreen elsewhere): hand every click back and stop asking; waking asks again. */
  rest(resting: boolean): void {
    this.resting = resting;
    this.answer();
  }

  /** While a menu is open the window takes clicks even off the companion. Resting still hands them back. */
  hold(held: boolean): void {
    this.held = held;
    this.answer();
  }

  private moved(cursor: Cursor): void {
    this.heard = true;
    this.cursor = cursor;
    this.answer();
  }

  private answer(): void {
    const cursor = this.resting ? null : this.cursor;
    // The one hit test: its answer decides both the click and the hand.
    const hit = cursor ? this.deps.hitTest(cursor[0], cursor[1]) : false;
    const want = this.resting ? true : this.held ? false : !hit;
    this.schedule(cursor !== null);
    this.showHand(hit && !want);
    if (want === this.through) return;
    this.through = want;
    void this.deps.setThrough(want).catch(() => undefined);
  }

  private showHand(on: boolean): void {
    if (on === this.handOn) return;
    this.handOn = on;
    this.deps.hand(on);
  }

  /** The still re-test runs only while a cursor is inside a waking window. */
  private schedule(on: boolean): void {
    if (on && !this.retest) this.retest = setInterval(() => this.answer(), STILL_RETEST_MS);
    if (!on && this.retest) {
      clearInterval(this.retest);
      this.retest = null;
    }
  }
}
