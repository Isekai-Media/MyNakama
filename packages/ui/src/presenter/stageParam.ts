/** The engine picks its presenter from the overlay page's URL (`avatar/stage/fromUrl.ts`):
 *  `?stage=desktop` is the desktop presenter. The presenter window always carries it. */
const STAGE_PARAM = 'stage';
const DESKTOP_STAGE = 'desktop';

/** The search string with the desktop stage set, or null when it already is. */
export function withDesktopStage(search: string): string | null {
  const params = new URLSearchParams(search);
  if (params.get(STAGE_PARAM) === DESKTOP_STAGE) return null;
  params.set(STAGE_PARAM, DESKTOP_STAGE);
  return `?${params.toString()}`;
}
