import { MODULE_IDS, companionDrawnAt, type KnownSnapshot } from '@nakama/contracts/modules';

/**
 * Desktop mode is on: the companion is drawn on the desktop, not in the OBS scene (the contract's one rule,
 * `companionDrawnAt`). A daemon older than the three facts means it by the desktop profile. False until the daemon
 * has answered. The Studio then shows the primary screen as the stage size and greys the face cam.
 */
export function drawnOnDesktop(snapshot: KnownSnapshot): boolean {
  if (!snapshot) return false;
  if (snapshot.facts) return companionDrawnAt(snapshot.facts) === MODULE_IDS.desktopPresenter;
  return snapshot.profile === 'desktop';
}
