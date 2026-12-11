import { shownSurfaces, type KnownSnapshot, type ModuleNeed } from '@nakama/contracts/modules';

/** One Settings tab: its label, its address under /settings, and the module(s) it needs (absent: every profile). */
interface SettingsTab extends ModuleNeed {
  id: string;
  label: string;
  to: string;
  /** Active only on exactly this address (General, whose address is the parent of the others). */
  end?: boolean;
}

/** The Settings tabs, in order: General, Desktop, Streamer last. A new tab is one entry here and one
 *  route in App.tsx. Every user has the Streamer tab: for one not set up it holds only "Set up streamer mode"
 *  (SettingsLayout and streamerSetupPlace.ts), once set up the full streamer settings. */
export const SETTINGS_TABS: readonly SettingsTab[] = [
  { id: 'general', label: 'General', to: '/settings', end: true },
  { id: 'desktop', label: 'Desktop', to: '/settings/desktop' },
  { id: 'streamer', label: 'Streamer', to: '/settings/streamer' },
];

/** The tabs this install shows, from the daemon's answer: none that needs a module before it has answered. */
export function visibleTabs(snapshot: KnownSnapshot): SettingsTab[] {
  return shownSurfaces(SETTINGS_TABS, snapshot);
}
