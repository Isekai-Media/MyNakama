import type { ChatOverlaySettings } from '@nakama/contracts/settings';
import type { ChatWindowSettings } from '@nakama/contracts/settings';
import { chatOverlayOptions, type ChatOverlayOptions } from '../chatOverlayOptions.ts';

/** The desk block on the OBS page's saved shape: kept history, a solid surface, no feather, no fading by age. */
export function deskOverlayShape(desk: Readonly<ChatWindowSettings>): Partial<ChatOverlaySettings> {
  return { mode: 'keep', fontSize: desk.fontSize, lines: desk.lines, surfaceOpacity: 1, feather: 0, fadeByAge: false, showPlatform: true };
}

/** The feed's options, built by the OBS page's own reader. `theme` is the app's `data-theme`. */
export function deskFeedOptions(desk: Readonly<ChatWindowSettings>, width: number, theme: string | undefined): ChatOverlayOptions {
  const query = new URLSearchParams('view=all');
  if (theme === 'light') query.set('theme', 'light');
  return chatOverlayOptions(query, width, deskOverlayShape(desk));
}
