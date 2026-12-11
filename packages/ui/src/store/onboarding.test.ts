/** The first-run store: which of the first run, the Arrive card or the app the window shows. */
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), arrive: vi.fn() }));
vi.mock('../api/onboarding.ts', () => ({ getOnboarding: api.get, arriveOnboarding: api.arrive }));
import { useOnboarding } from './onboarding.ts';

const CARD = { companionName: null, talk: 'type', wakePhrase: null, brain: 'none', tray: true } as const;

beforeEach(() => {
  useOnboarding.setState({ phase: 'loading', completedAt: null, arrival: null });
  api.get.mockReset(); api.arrive.mockReset();
});

it('a card owed at launch (quit before "Got it") shows the card', async () => {
  api.get.mockResolvedValue({ needed: false, completedAt: '2026-12-01T10:00:00.000Z', arrival: CARD, brain: 'none' });
  await useOnboarding.getState().load();
  expect(useOnboarding.getState()).toMatchObject({ phase: 'arrive', arrival: CARD });
});

it('needed wins; nothing owed is the app; an older daemon without the field is the app', async () => {
  api.get.mockResolvedValue({ needed: true, completedAt: null, arrival: null });
  await useOnboarding.getState().load();
  expect(useOnboarding.getState().phase).toBe('active');
  api.get.mockResolvedValue({ needed: false, completedAt: 'x' });
  await useOnboarding.getState().load();
  expect(useOnboarding.getState().phase).toBe('off');
});

it('a finished first run goes to the card when the daemon owes one, else the app', () => {
  useOnboarding.getState().finish({ completedAt: 'a', arrival: CARD });
  expect(useOnboarding.getState().phase).toBe('arrive');
  useOnboarding.getState().finish({ completedAt: 'b', arrival: null });
  expect(useOnboarding.getState()).toMatchObject({ phase: 'off', completedAt: 'b', arrival: null });
});

it('dismissing records the arrival and opens the app; a failed record still lets the user go', async () => {
  useOnboarding.setState({ phase: 'arrive', arrival: CARD });
  api.arrive.mockRejectedValue(new Error('offline'));
  await useOnboarding.getState().arrived();
  expect(api.arrive).toHaveBeenCalledTimes(1);
  expect(useOnboarding.getState()).toMatchObject({ phase: 'off', arrival: null });
});
