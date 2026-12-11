import { PokeGesture } from '../avatar/stage/look/pokeGesture.ts';

/**
 * The presenter's press: a click on the companion plays its poke and toggles the talk box
 * above its head. A press counts only when the companion is shown (not during the walk-in) and the hit test puts it on
 * the body; the engine's `PokeGesture` tells a click from a drag. The box opens and closes through the shell's own
 * `presenter_talk` with the crown (`talk`), which answers whether the box is open now. While it is open the crown is
 * read on a tick of ANCHOR_EVERY_MS (at most ten a second, never once per frame) and handed to an `AnchorFollower`,
 * which smooths it, so the box stays above the companion without bobbing with every small head move:
 * the box holds still until the crown is ANCHOR_DEAD_PX away, then eases after it and settles once it has caught up.
 * Only the eased point is sent (`follow`, the shell's `presenter_talk_anchor`). Escape and the box's own close are the
 * talk window's: no poke, and a follow on a closed box is nothing in the shell; the next click reads the truth back.
 */

/** The box holds still while the crown stays within this many page pixels of where it was last sent (a head move). */
export const ANCHOR_DEAD_PX = 36;
/** How much of the gap the box closes each tick while it follows (an ease, never a jump). */
export const ANCHOR_EASE = 0.4;
/** Caught up: the box stops following when the eased point is this close to the crown. */
export const ANCHOR_SETTLE_PX = 2;
/** A follow is sent only when the eased point moved at least this much, page pixels. */
export const ANCHOR_MOVE_PX = 1;
/** The crown is read this often while the box is open, milliseconds (ten a second). */
export const ANCHOR_EVERY_MS = 100;

/** A point on the page, CSS pixels. */
interface PagePoint { x: number; y: number }

export interface PressDeps {
  /** Is this point on the companion's body? */
  hitTest(x: number, y: number): boolean;
  /** Is the companion shown (the walk-in is over)? */
  shown(): boolean;
  /** The companion's own poke reaction. */
  poke(): void;
  /** The crown, page pixels, or null with no head to anchor to. */
  anchor(): PagePoint | null;
  /** The shell's toggle at the crown: whether the box is open now. */
  talk(x: number, y: number): Promise<boolean>;
  /** The shell's follow: the box moves to the crown. */
  follow(x: number, y: number): Promise<unknown> | void;
  /** Run `fn` every `ms`; returns the stop. */
  every(ms: number, fn: () => void): () => void;
  now(): number;
}

/**
 * The box's point, eased after the crown. Small head moves inside ANCHOR_DEAD_PX are nothing; a real move starts a
 * follow from where the box is, closing ANCHOR_EASE of the gap a tick, until it is within ANCHOR_SETTLE_PX.
 */
export class AnchorFollower {
  private sent: PagePoint;
  private eased: PagePoint;
  private following = false;

  constructor(start: PagePoint) {
    this.sent = { x: start.x, y: start.y };
    this.eased = { x: start.x, y: start.y };
  }

  /** One tick with the crown as read now: the point to send, or null when the box stays where it is. */
  step(crown: PagePoint | null): PagePoint | null {
    if (!crown) return null;
    if (!this.following) {
      if (Math.hypot(crown.x - this.sent.x, crown.y - this.sent.y) <= ANCHOR_DEAD_PX) return null;
      this.following = true;
      this.eased = { x: this.sent.x, y: this.sent.y };
    }
    this.eased = {
      x: this.eased.x + (crown.x - this.eased.x) * ANCHOR_EASE,
      y: this.eased.y + (crown.y - this.eased.y) * ANCHOR_EASE,
    };
    if (Math.hypot(crown.x - this.eased.x, crown.y - this.eased.y) <= ANCHOR_SETTLE_PX) {
      this.following = false;
      this.eased = { x: crown.x, y: crown.y };
    }
    if (Math.hypot(this.eased.x - this.sent.x, this.eased.y - this.sent.y) < ANCHOR_MOVE_PX) return null;
    this.sent = { x: Math.round(this.eased.x), y: Math.round(this.eased.y) };
    return { ...this.sent };
  }
}

export class PresenterPress {
  private readonly gesture = new PokeGesture();
  private open = false;
  private busy = false;
  private follower: AnchorFollower | null = null;
  private stopTick: (() => void) | null = null;

  constructor(private readonly deps: PressDeps) {}

  isOpen(): boolean {
    return this.open;
  }

  /** A press at (x, y), page pixels. During the walk-in the body is not asked. */
  down(x: number, y: number): void {
    if (!this.deps.shown()) return this.gesture.cancel();
    this.gesture.down(x, y, this.deps.now(), this.deps.hitTest(x, y));
  }

  /** The release: a click on the body pokes and toggles the box. Resolves once the shell has answered. */
  async up(x: number, y: number): Promise<void> {
    if (!this.gesture.up(x, y, this.deps.now()) || !this.deps.shown()) return;
    this.deps.poke();
    const crown = this.deps.anchor();
    if (!crown || this.busy) return;
    this.busy = true;
    try {
      this.setOpen(await this.deps.talk(crown.x, crown.y), crown);
    } catch {
      this.setOpen(false, crown);
    } finally {
      this.busy = false;
    }
  }

  /** The pointer left or was taken: the press under way is no click. */
  cancel(): void {
    this.gesture.cancel();
  }

  /** The page is going: the tick stops. */
  stop(): void {
    this.stopTick?.();
    this.stopTick = null;
  }

  private setOpen(open: boolean, crown: PagePoint): void {
    this.open = open;
    this.stop();
    if (!open) return;
    this.follower = new AnchorFollower(crown);
    this.stopTick = this.deps.every(ANCHOR_EVERY_MS, () => this.follow());
  }

  private follow(): void {
    const to = this.follower?.step(this.deps.anchor()) ?? null;
    if (!to) return;
    void Promise.resolve(this.deps.follow(to.x, to.y)).catch(() => undefined);
  }
}
