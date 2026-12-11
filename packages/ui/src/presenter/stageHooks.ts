/**
 * What the presenter window needs from the engine's stage, and nothing more: is a point on the
 * companion (click-through), and rest/wake (the governor owns what resting means). The engine's
 * stage hook does not return these yet (an ask to the engine); `stageHooksOf` picks
 * them up the moment it does, with no change on this side.
 */
export interface DesktopStageHooks {
  /** Is this point (the page's CSS pixels) on the companion? */
  hitTest(x: number, y: number): boolean;
  /** Rest (a fullscreen app on this monitor) or wake. */
  setDormant(dormant: boolean): void;
}

export function stageHooksOf(stage: unknown): DesktopStageHooks | null {
  if (!stage || typeof stage !== 'object') return null;
  const s = stage as Partial<Record<keyof DesktopStageHooks, unknown>>;
  if (typeof s.hitTest !== 'function') return null;
  const hitTest = s.hitTest as DesktopStageHooks['hitTest'];
  const setDormant = typeof s.setDormant === 'function' ? (s.setDormant as DesktopStageHooks['setDormant']) : () => undefined;
  return { hitTest: (x, y) => hitTest(x, y), setDormant: (d) => setDormant(d) };
}
