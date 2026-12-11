import type { ComponentType } from 'react';
import type { IconName } from '@nakama/kit';
import { ChatPanel } from './ChatPanel.tsx';
import { GlancePanel, GlanceSummary } from './GlancePanel.tsx';
import { EventsCard, EventsGear } from './panels/EventsCard.tsx';
import { OverlaysPanel } from './overlays/OverlaysPanel.tsx';

/**
 * One Streamer card (2026-11-21: "an at a glance card … a row at the top … takes up the whole width … then the
 * bottom are the other cards"). `top`: the card is the full-width row above the others; every other card is a detail
 * card in the columns under it, which go from three to one. `Summary`: what the card's header says while the card is
 * closed (2026-11-23: "a collapsed version, maybe with just some check marks or just important information").
 * `Aside`: one control in the open card's header (the Events card's gear).
 */
export interface StreamerPanel {
  id: string;
  title: string;
  subtitle?: string;
  icon?: IconName;
  top?: boolean;
  Component: ComponentType;
  Summary?: ComponentType;
  Aside?: ComponentType;
}

export const STREAMER_PANELS: readonly StreamerPanel[] = [
  { id: 'streamer.glance', title: 'At a glance', subtitle: 'Platforms, the daemon, the AI, OBS sources, the build, and where the voice plays.', icon: 'check', top: true, Component: GlancePanel, Summary: GlanceSummary },
  { id: 'streamer.overlays', title: 'Overlays for your scene', subtitle: 'What Nakama puts on your stream: a preview, the look, the link for OBS and where each sits.', icon: 'layers', Component: OverlaysPanel },
  { id: 'streamer.chat', title: 'Chat', subtitle: 'Each line and where your companion routed it.', icon: 'chat', Component: ChatPanel },
  { id: 'streamer.events', title: 'Events and alerts', subtitle: 'Follows, subs, raids and cheers. The gear chooses which ones are read out loud.', icon: 'star', Component: EventsCard, Aside: EventsGear },
];
