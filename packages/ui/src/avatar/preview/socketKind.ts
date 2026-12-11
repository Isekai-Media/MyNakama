/**
 * What kind of page this stage is (one dragon source, frozen contract 1), sent on its `/avatar` socket as `source`
 * so the daemon can tell them apart: `preview` (the studio's iframe, `?preview=1`), `presenter` (the desktop presenter,
 * `?stage=desktop`), `overlay` (an OBS browser source, or any plain overlay link). The Studio's own canvas stays `studio`.
 */
import { isPreview } from '../../lib/companionStudio.ts';

export type SocketKind = 'studio' | 'preview' | 'overlay' | 'presenter';

/** The desktop presenter's mark in the URL (`stage/fromUrl.ts` reads the same). */
const DESKTOP_STAGE = 'desktop';

export function socketKind(source: 'studio' | 'overlay', search: string): SocketKind {
  if (source === 'studio') return 'studio';
  const params = new URLSearchParams(search);
  if (isPreview(params)) return 'preview';
  if (params.get('stage') === DESKTOP_STAGE) return 'presenter';
  return 'overlay';
}
