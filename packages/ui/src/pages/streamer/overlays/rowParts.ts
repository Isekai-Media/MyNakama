import type { ComponentType } from 'react';

/**
 * What one overlay brings to its row in the Overlays area, besides its registry entry (`@nakama/contracts/overlays`):
 * its source link, its live preview and its look. The row itself (name, Copy, where it sits) is the same for all.
 */
export interface OverlayRowParts {
  /** A hook: the overlay's source link for OBS, on the daemon's own address; null until it is known. */
  useLink: () => string | null;
  Preview: ComponentType<{ link: string | null }>;
  /** Its look settings, or the way to where they live. */
  Look: ComponentType;
}
