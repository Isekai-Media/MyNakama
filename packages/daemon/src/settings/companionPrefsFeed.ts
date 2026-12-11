/**
 * Every renderer hears the companion prefs (size, energy, range, frame cap) resolved for the profile, on the avatar channel:
 * the route greets each new renderer, and this feed sends again on a prefs change and on a profile change (an unset
 * energy follows the profile).
 */
import type { EventBus } from '../core/eventBus.js';
import { companionPrefsCommand, type CompanionPreferences, type CompanionPrefsCommand } from './companionPrefs.js';
import type { NakamaProfile } from './profile.js';

const FEED_EVENTS = new Set(['companion.prefs', 'profile.changed']);

export function feedCompanionPrefs(
  bus: EventBus,
  send: (cmd: CompanionPrefsCommand) => void,
  read: () => { prefs: CompanionPreferences; profile: NakamaProfile | null },
): () => void {
  return bus.subscribe((e) => {
    if (!FEED_EVENTS.has(e.type)) return;
    const { prefs, profile } = read();
    send(companionPrefsCommand(prefs, profile));
  });
}
