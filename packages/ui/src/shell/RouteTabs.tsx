import type { MouseEvent } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router-dom';
import { TabBar } from '@nakama/kit';

interface RouteTab {
  id: string;
  label: string;
  /** The tab's route. */
  to: string;
  /** In use only on exactly this route (a parent whose children are the other tabs). */
  end?: boolean;
}

/** The tab in use for this address: an exact match first, else the deepest tab whose route the address is under. */
export function activeTab(tabs: readonly RouteTab[], pathname: string): string | null {
  const hits = tabs.filter((t) => matchPath({ path: t.to, end: t.end ?? false }, pathname));
  return hits.sort((a, b) => b.to.length - a.to.length)[0]?.id ?? null;
}

/** A screen's sections as the kit's TabBar, each a route of the app, moving in place (a modified click opens as the
 *  browser would). */
export function RouteTabs({ label, tabs }: { label: string; tabs: readonly RouteTab[] }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const pick = (id: string, e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const tab = tabs.find((t) => t.id === id);
    if (tab) navigate(tab.to);
  };
  return <TabBar label={label} items={tabs.map((t) => ({ id: t.id, label: t.label, href: t.to }))} active={activeTab(tabs, pathname)} onPick={pick} />;
}
