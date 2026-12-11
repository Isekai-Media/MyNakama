/**
 * Choosing a presenter: an overlay page's URL picks it (`?stage=obs|desktop`, OBS by default: the page OBS loads); a
 * v2 stage world arriving on a `scene` command swaps it for that world's (an OBS stage). The desktop
 * presenter runs on the feed it is given (the app's `LiveDesktopFeed`), or on a stub read from the screen.
 */
import { WORLD_PIN } from '../../contracts/world.ts';
import { desktopPresenter, stubDesktopFeed, type DesktopFeed } from './desktopPresenter.ts';
import { obsPresenter } from './obsPresenter.ts';
import type { StagePresenter } from './presenter.ts';

/** The parts of `window.screen` the stub feed reads. */
interface ScreenInfo { width: number; height: number; availHeight: number; availTop?: number }

export function presenterFromUrl(search: string, screen: ScreenInfo, feed?: DesktopFeed): StagePresenter {
  const stage = new URLSearchParams(search).get('stage');
  if (stage === 'desktop' && feed) return desktopPresenter(feed);
  if (stage === 'desktop') {
    const top = screen.availTop ?? 0;
    return desktopPresenter(stubDesktopFeed({ widthPx: screen.width, heightPx: screen.height }, { top, bottom: Math.max(0, screen.height - screen.availHeight - top) }));
  }
  return obsPresenter();
}

/** A `manifestVersion: 2` scene.json (a companion stage world), as opposed to an avatar world (v1). */
export function isStageManifest(scene: unknown): boolean {
  return typeof scene === 'object' && scene !== null && (scene as { manifestVersion?: unknown }).manifestVersion === WORLD_PIN.manifestVersion;
}

/** The presenter for a v2 stage world (throws when the engine refuses the manifest); null for anything else. */
export function presenterForManifest(scene: unknown): StagePresenter | null {
  if (!isStageManifest(scene)) return null;
  const stage = (scene as { stage?: unknown }).stage;
  if (stage === 'obs') return obsPresenter(scene);
  return null; // any other stage (desktop, or a retired one) changes nothing
}

/** A world asset URL with geometry behind it. The daemon lists a world with no world.glb (the OBS world) with rel ''. */
export function hasGeometry(url: string | undefined): boolean {
  return !!url && !/[?&]rel=$/.test(url);
}
