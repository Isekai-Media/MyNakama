/**
 * Nakama's overlays for the streamer's OBS scene, declared once: each page a streamer adds
 * as a browser source, by its id. The daemon serves the pages from this list and the OBS read recognises a source as
 * one of them by its address. The desk (`/overlay/chat/desk`) is the streamer's working view and is never an overlay.
 *
 * A new overlay (a follow, sub or raid alert to come) is one entry here, one page and one settings block; its live
 * settings event is `overlaySettingsEvent(id)`, a rule of the id and never a hand-written name.
 */
import type { NakamaSettings } from './settings.js';

interface OverlayDefinition {
  /** The overlay's id: its settings event, its OBS recognition and the place name all key on it. */
  readonly id: string;
  /** The overlay's name, as the streamer reads it. */
  readonly name: string;
  /** Its page on the daemon, `/overlay/<id>` for every new overlay. A source matches on this exact path; the query is ignored. */
  readonly path: `/overlay/${string}`;
  /** The bus events its page hears (each one an open `only=` type on the daemon's socket). */
  readonly listens: readonly string[];
  /** Where its look is saved, in the one settings store. */
  readonly settingsKey: keyof NakamaSettings;
  /** The name the companion's world and the brain's scene fact give its place. */
  readonly place: string;
  /** Whether the companion keeps out of this overlay's box until the streamer says otherwise (`OVERLAY_KEEP_OUT`). */
  readonly keepsOutByDefault: boolean;
}

/**
 * Where each overlay's "the companion keeps out" switch is saved (every overlay is a no-go zone for
 * the companion by default, with one switch per overlay): in the one settings store, under `streamerSetup`, in a record
 * by overlay id. An id the record does not hold takes its overlay's `keepsOutByDefault`. Declared here only: the
 * record's type on the streamer setup, its switch and its reader come later.
 */
export const OVERLAY_KEEP_OUT = {
  settingsKey: 'streamerSetup',
  field: 'overlayKeepOut',
} as const satisfies { readonly settingsKey: keyof NakamaSettings; readonly field: string };

/** The rule for an overlay's live settings event: `<id>.overlay.settings` (the chat's is `chat.overlay.settings`). */
export function overlaySettingsEvent<Id extends string>(id: Id): `${Id}.overlay.settings` {
  return `${id}.overlay.settings`;
}

export const OVERLAYS = [
  {
    id: 'chat', name: 'Chat', path: '/overlay/chat',
    listens: ['chat.message', 'chat.hidden', 'chat.restored', overlaySettingsEvent('chat')],
    settingsKey: 'chatOverlay', place: 'chat', keepsOutByDefault: true,
  },
  {
    id: 'companion', name: 'Companion', path: '/overlay/avatar',
    listens: ['obs.scene'],
    settingsKey: 'streamerSetup', place: 'companion', keepsOutByDefault: true,
  },
] as const satisfies readonly OverlayDefinition[];

export type OverlayId = (typeof OVERLAYS)[number]['id'];

export function isOverlayId(value: unknown): value is OverlayId {
  return OVERLAYS.some(o => o.id === value);
}

export function overlayById(id: OverlayId): OverlayDefinition {
  return OVERLAYS.find(o => o.id === id)!;
}

/** The overlay a page path is, on the exact path (a trailing slash aside); the desk and every other page are none. */
export function overlayAtPath(pathname: string): OverlayId | undefined {
  const path = pathname.replace(/\/+$/, '');
  return OVERLAYS.find(o => o.path === path)?.id;
}
