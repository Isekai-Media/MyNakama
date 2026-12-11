import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useNeedState, type Need } from './useModule.ts';

/**
 * A route's guard for a streamer surface: nothing before the daemon answers (so a desktop user never sees one flash),
 * the page when its module belongs to the profile, and a quiet return home once the answer says it does not.
 */
export function Needs({ need, children }: { need: Need; children: ReactNode }) {
  const state = useNeedState(need);
  if (state === 'waiting') return null;
  if (state === 'hidden') return <Navigate to="/" replace />;
  return <>{children}</>;
}

/**
 * A page's entry point, code-split behind its need: the module is fetched only once the guard says the page belongs,
 * so a desktop window never loads it.
 */
export function lazyBehind(need: Need, load: () => Promise<{ default: ComponentType }>): ComponentType {
  const Page = lazy(load);
  return function GuardedPage() {
    return (
      <Needs need={need}>
        <Suspense fallback={null}>
          <Page />
        </Suspense>
      </Needs>
    );
  };
}

/** A page's entry point, code-split with no guard: for the chrome-less windows (OBS sources, the chat desk) that open
 *  outside the app's Layout, where the profile is never read. The main window never asks for them on a desktop. */
export function lazyPage(load: () => Promise<{ default: ComponentType }>): ComponentType {
  const Page = lazy(load);
  return function LazyPage() {
    return (
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    );
  };
}
