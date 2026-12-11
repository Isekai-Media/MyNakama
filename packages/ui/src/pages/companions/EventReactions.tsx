import { useEffect } from 'react';
import { useSettings } from '../../store/settings.ts';
import { Btn, ListRow, Toggle, type IconName } from '@nakama/kit';
import { DEFAULT_COMPANION_EVENTS, EVENT_CHOICES, EVENT_COOLDOWN_SECONDS, normalizeCompanionEvents } from '../../lib/companionBehaviour.ts';
import { SecondsField } from './MovementSection.tsx';

/** Each stream event's sign in its row. */
const ICONS: Record<(typeof EVENT_CHOICES)[number]['id'], IconName> = { mention: 'chat', follow: 'userPlus', sub_or_gift: 'gift', raid: 'users', cheer: 'star', first_chatter: 'sparkle' };

/**
 * Per stream event, whether the companion reacts and its cooldown: the ONE place a reaction cooldown is edited, the
 * persona editor's Stream tab, beside the chat cooldowns (it sat in the Studio's Stream events section before).
 * The group around it gives the title and says they are the companion's, shared by every persona. Streamer profile only:
 * a desk has no Stream tab. Each saves that event only, at once; an empty cooldown is the companion's own. "Use the
 * defaults" (shown once one is tuned) puts back every event's, and nothing else.
 */
export function EventReactions() {
  const prefs = useSettings((s) => s.snapshot?.settings.companion as { events?: unknown } | undefined);
  const save = useSettings((s) => s.save);
  // The persona page does not read the settings itself: opened straight there, the reactions read them (as the energy
  // row and the wake words do), so a stored cooldown shows and "Use the defaults" knows it is tuned.
  useEffect(() => {
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
  }, []);
  const events = normalizeCompanionEvents(prefs?.events);
  const tuned = EVENT_CHOICES.some((c) => !events[c.id].enabled || events[c.id].cooldownSeconds !== null);
  return (
    <div className="flex flex-col gap-2">
      {tuned && (
        <div className="flex justify-end">
          <Btn variant="quiet" onClick={() => void save({ companion: { events: DEFAULT_COMPANION_EVENTS } })}>
            Use the defaults
          </Btn>
        </div>
      )}
      {EVENT_CHOICES.map((c) => (
        <ListRow
          key={c.id}
          icon={ICONS[c.id]}
          title={c.label}
          detail={c.sentence}
          wrap
          action={
            <>
              <SecondsField
                label="Cooldown"
                value={events[c.id].cooldownSeconds}
                bounds={EVENT_COOLDOWN_SECONDS}
                onSave={(v) => void save({ companion: { events: { [c.id]: { cooldownSeconds: v } } } })}
              />
              <Toggle checked={events[c.id].enabled} label={`React to ${c.label}`} showState={false} onChange={(on) => void save({ companion: { events: { [c.id]: { enabled: on } } } })} />
            </>
          }
        />
      ))}
    </div>
  );
}
