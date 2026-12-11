/** Where the menu sits: just to the right of the click, kept on the page.
 *  Height fits the card: a header, a status line, six actions and four energies. */
export const MENU_BOX = { width: 176, height: 520 } as const;
const MARGIN = 8;
const GAP = 12;

export function menuOrigin(
  clickX: number,
  clickY: number,
  viewWidth: number,
  viewHeight: number,
  box: { width: number; height: number } = MENU_BOX,
): { x: number; y: number } {
  const x = Math.min(Math.max(MARGIN, clickX + GAP), Math.max(MARGIN, viewWidth - box.width - MARGIN));
  const y = Math.min(Math.max(MARGIN, clickY), Math.max(MARGIN, viewHeight - box.height - MARGIN));
  return { x, y };
}

/** Escape closes the menu. Any other key is the page's. */
export function menuKeyAction(key: string): 'close' | null {
  return key === 'Escape' ? 'close' : null;
}
