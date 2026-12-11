/**
 * A click on the companion, told from a drag: a press counts only when it lands on
 * the body (the stage's hit test, asked at the press), and it is a poke when released within POKE_SLOP_PX of the press
 * and inside POKE_MAX_MS. Anything else (a drag, a hold, a press off the body) is not a poke, so a later drag has room.
 * Pure: the page feeds it the pointer's page pixels and a clock in milliseconds.
 */

/** How far a release may land from its press and still be a click, page pixels. */
export const POKE_SLOP_PX = 6;
/** How long a press may last and still be a click, milliseconds. */
export const POKE_MAX_MS = 400;

/** A pointer at a moment: page pixels and milliseconds. */
interface PointerAt { x: number; y: number; t: number }

/** A press and its release make a click: near in place and quick in time. */
export function isPoke(press: PointerAt, release: PointerAt): boolean {
  const dt = release.t - press.t;
  return dt >= 0 && dt <= POKE_MAX_MS && Math.hypot(release.x - press.x, release.y - press.y) <= POKE_SLOP_PX;
}

/** One pointer's press then release: `up` answers whether the pair was a poke. A new press replaces the last. */
export class PokeGesture {
  private press: PointerAt | null = null;

  /** A press at (x, y); `hit` is whether it landed on the body. A press off the body arms nothing. */
  down(x: number, y: number, t: number, hit: boolean): void {
    this.press = hit ? { x, y, t } : null;
  }

  /** The release: true when it ends a press on the body as a click. The press is spent either way. */
  up(x: number, y: number, t: number): boolean {
    const p = this.press;
    this.press = null;
    return !!p && isPoke(p, { x, y, t });
  }

  /** The pointer left or was taken: the press under way is no poke. */
  cancel(): void {
    this.press = null;
  }
}
