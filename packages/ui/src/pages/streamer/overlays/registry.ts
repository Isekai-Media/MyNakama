import type { OverlayId } from '@nakama/contracts/overlays';
import { CHAT_ROW } from './chatRow.tsx';
import { COMPANION_ROW } from './companionRow.tsx';
import type { OverlayRowParts } from './rowParts.ts';

/**
 * The UI side of the overlay registry: one entry per overlay id, so a new overlay in `OVERLAYS` does not typecheck
 * until it brings its link, its preview and its look here. The Overlays area lists `OVERLAYS` in order and needs no
 * other change (a follow, sub or raid alert is one entry there and one here).
 */
export const OVERLAY_ROWS: { readonly [Id in OverlayId]: OverlayRowParts } = {
  chat: CHAT_ROW,
  companion: COMPANION_ROW,
};
