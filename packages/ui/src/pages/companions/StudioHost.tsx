import { lazy, Suspense, useState } from 'react';
import { useLocation } from 'react-router-dom';

/** Code-split: three.js (~1.5 MB) loads on the first visit to Companions, never before. */
export const CompanionStudioLazy = lazy(() => import('./CompanionStudio.tsx').then((m) => ({ default: m.CompanionStudio })));

const STUDIO_PATH = '/companions';

/** The Companion Studio's own address; its sub-route (the popped-out preview) is another page. */
export function studioShown(pathname: string): boolean {
  return pathname === STUDIO_PATH || pathname === `${STUDIO_PATH}/`;
}

/**
 * The persistent Companion Studio (Nakama talks A, 2026-11-03: "load the studio and let it stay persistent throughout
 * the app since we wouldn't want the scene to be destroyed or recreated"). It lives in the Layout beside the section
 * outlet, not as a route element: mounted the first time Companions shows (a deep link included), then kept for the
 * session. Another section hides it (`display: none`), never unmounts it, so its scene, its preview bridge and the one
 * dragon relay survive, and its preview rests until it shows again (`hidden`, useStudioControl's rest rule).
 */
export function StudioHost() {
  const { pathname } = useLocation();
  const shown = studioShown(pathname);
  const [visited, setVisited] = useState(shown);
  if (shown && !visited) setVisited(true);
  if (!shown && !visited) return null;
  return (
    <div key="studio" hidden={!shown} className="h-full">
      <Suspense fallback={<div className="p-8 text-body text-ink-muted">Loading Companion Studio…</div>}>
        <CompanionStudioLazy hidden={!shown} />
      </Suspense>
    </div>
  );
}
