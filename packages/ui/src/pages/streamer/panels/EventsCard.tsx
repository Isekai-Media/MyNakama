import { create } from 'zustand';
import { IconBtn } from '@nakama/kit';
import { EventsPanel } from './EventsPanel.tsx';
import { ReadAloudPanel } from './ReadAloudPanel.tsx';

/** The gear's two words: what a press does from each view. */
export const EVENTS_GEAR_OPEN = 'Choose what is read out loud';
export const EVENTS_GEAR_BACK = 'Back to events';

/** Which face the Events and alerts card shows: its events, or its read-out-loud settings. Not saved: it opens on
 *  the events each time the section opens. */
export const useEventsView = create<{ settings: boolean; toggle: () => void }>((set) => ({
  settings: false,
  toggle: () => set((s) => ({ settings: !s.settings })),
}));

/**
 * The Events and alerts card's body: the stream events, or, while the gear is pressed, the
 * read-out-loud switches in their place, so only this card changes. Each face mounts alone, so the events' reads
 * stop while the settings show.
 */
export function EventsCard() {
  const settings = useEventsView((s) => s.settings);
  return settings ? <ReadAloudPanel /> : <EventsPanel />;
}

/** The small gear in the card's header: a press turns the card to its settings, and the next press back. */
export function EventsGear() {
  const settings = useEventsView((s) => s.settings);
  const toggle = useEventsView((s) => s.toggle);
  return <IconBtn icon="settings" label={settings ? EVENTS_GEAR_BACK : EVENTS_GEAR_OPEN} aria-pressed={settings} onClick={toggle} />;
}
