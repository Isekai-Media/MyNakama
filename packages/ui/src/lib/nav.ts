/** The app's left panel, as data (shell/AppNav.tsx hands it to the kit's NavRail). */
import type { IconName } from '@nakama/kit';
import type { ModuleNeed } from '@nakama/contracts/modules';
import { MEMORY_PATH, MEMORY_SECTION_LABEL } from '../pages/memory/label.ts';
import { STREAMER_HUB } from './profile.ts';

/** `needs`: the module(s) the entry asks for (shell/useModule.ts); absent = every profile. */
export interface NavItem extends ModuleNeed {
  to: string;
  label: string;
  /** The kit icon beside the label. */
  icon: IconName;
  hint?: string;
}

export const NAV: readonly NavItem[] = [
  { to: '/', label: 'Overview', icon: 'home' },
  { to: '/personas', label: 'Personas', icon: 'users' },
  { to: '/streamer', label: 'Streamer', icon: 'broadcast', needs: STREAMER_HUB },
  { to: '/companions', label: 'Companions', icon: 'paw' },
  { to: MEMORY_PATH, label: MEMORY_SECTION_LABEL, icon: 'layers' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

/** The entry an address belongs to: the home entry only at the root, otherwise the entry whose path the address is
 *  or sits under (the longest one wins). An address under no entry lights none. */
export function activeNav(pathname: string, items: readonly Pick<NavItem, 'to'>[]): string | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  let best: string | null = null;
  for (const { to } of items) {
    const hit = to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`);
    if (hit && (best === null || to.length > best.length)) best = to;
  }
  return best;
}
