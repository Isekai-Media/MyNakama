/**
 * A right click on the desktop companion. The left click stays in presenterPress.ts: this runs only from the
 * page's contextmenu listener. Off the body, or during the walk-in, it does nothing (no poke, no menu, and the
 * browser's own menu is left alone). On the body it plays the poke at once and opens the menu.
 */

export interface RightClickEvent {
  clientX: number;
  clientY: number;
  preventDefault(): void;
}

export interface RightClickDeps {
  /** Is the companion shown (the walk-in is over)? */
  shown(): boolean;
  /** Is this point on the companion's body? */
  hitTest(x: number, y: number): boolean;
  poke(): void;
  open(x: number, y: number): void;
}

export function rightClickOnCompanion(event: RightClickEvent, deps: RightClickDeps): void {
  if (!deps.shown()) return;
  if (!deps.hitTest(event.clientX, event.clientY)) return;
  event.preventDefault();
  deps.poke();
  deps.open(event.clientX, event.clientY);
}
