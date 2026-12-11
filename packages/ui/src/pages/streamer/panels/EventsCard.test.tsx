import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('./EventsPanel.tsx', () => ({ EventsPanel: () => <p data-face="events" /> }));
vi.mock('./ReadAloudPanel.tsx', () => ({ ReadAloudPanel: () => <p data-face="read-aloud" /> }));
import { EVENTS_GEAR_BACK, EVENTS_GEAR_OPEN, EventsCard, EventsGear, useEventsView } from './EventsCard.tsx';

// The gear turns only this card into its read-out-loud settings, and back.
afterEach(() => useEventsView.setState({ settings: false }));
const face = () => renderToStaticMarkup(<EventsCard />);
const gear = () => renderToStaticMarkup(<EventsGear />);

it('opens on the events, and the gear names what a press does', () => {
  expect(face()).toContain('data-face="events"');
  expect(face()).not.toContain('read-aloud');
  expect(gear()).toContain(`aria-label="${EVENTS_GEAR_OPEN}"`);
  expect(gear()).toContain('aria-pressed="false"');
});

it('a press turns the card to its settings face; the next press returns to the events', () => {
  expect(EVENTS_GEAR_BACK).toBe('Back to events');
  useEventsView.getState().toggle();
  expect(useEventsView.getState().settings).toBe(true);
  useEventsView.getState().toggle();
  expect(useEventsView.getState().settings).toBe(false);
});
