import { useState } from 'react';
import { Tabs, tabId, tabPanelId } from '@nakama/kit';
import { OVERLAYS, type OverlayId } from '@nakama/contracts/overlays';
import { OverlayRow } from './OverlayRow.tsx';
import { OVERLAY_ROWS } from './registry.ts';

/** Which is which, in plain words, so nobody adds the desk to OBS by mistake. */
const OVERLAYS_INTRO = 'Add these to your OBS scene as Browser sources and place them there yourself: Nakama only reads where each one sits, and never moves it.';
export const DESK_IS_NOT_AN_OVERLAY = 'Nakama Chat (the desk you open with “Open stream chat”) is your own working view. It never goes on the stream, and it has no link here.';
/** The tab row's ids: each tab is `tabId(prefix, overlay id)`, the one panel `tabPanelId(prefix)`. */
export const OVERLAY_TABS_ID = 'streamer-overlays';

/**
 * The Streamer section's Overlays card: every overlay Nakama shows on the stream as a tab inside the one card
 * (Chat, Companion, and room for the next ones), straight from the overlay registry (`OVERLAYS`) and
 * its UI parts (`OVERLAY_ROWS`). A new overlay is a new tab with no change here. The desk is never a tab. Only the
 * picked overlay mounts, so one preview loads at a time. `initial`: the tab it opens on (the first by default).
 */
export function OverlaysPanel({ initial }: { initial?: OverlayId } = {}) {
  const [active, setActive] = useState<OverlayId>(initial ?? OVERLAYS[0]!.id);
  const overlay = OVERLAYS.find((o) => o.id === active) ?? OVERLAYS[0]!;
  return (
    <div className="flex flex-col gap-gutter min-w-0">
      <div className="flex flex-col gap-1">
        <p className="type-body">{OVERLAYS_INTRO}</p>
        <p className="type-hint">{DESK_IS_NOT_AN_OVERLAY}</p>
      </div>
      <Tabs label="Overlays" idPrefix={OVERLAY_TABS_ID} active={overlay.id} onPick={setActive}
        items={OVERLAYS.map((o) => ({ id: o.id, label: o.name }))} />
      <div role="tabpanel" id={tabPanelId(OVERLAY_TABS_ID)} aria-labelledby={tabId(OVERLAY_TABS_ID, overlay.id)} className="min-w-0">
        <OverlayRow key={overlay.id} overlay={overlay} parts={OVERLAY_ROWS[overlay.id]} />
      </div>
    </div>
  );
}
