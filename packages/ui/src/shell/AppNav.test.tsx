/** The side rail's companion picture: shown for every profile, asleep until a persona runs, awake once one does. */
import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AppNav } from './AppNav.tsx';
import { factsSnapshot, profileSnapshot } from './moduleSnapshot.fixture.ts';
import type { SpeciesSnapshot } from '../api/species.ts';

// A store read during renderToStaticMarkup is its initial state, so the two the picture reads are served from here.
const mocks = vi.hoisted(() => ({ profile: 'desktop' as string | null | undefined, snapshot: null as unknown, species: null as unknown, runtime: {} as Record<string, unknown> }));
vi.mock('../store/species.ts', () => {
  const useSpecies = Object.assign((pick: (s: unknown) => unknown) => pick({ snapshot: mocks.species }), { getState: () => ({ snapshot: mocks.species, load: async () => undefined }) });
  return { useSpecies };
});
vi.mock('../store/runtime.ts', () => ({ useRuntime: (pick: (s: unknown) => unknown) => pick({ byId: mocks.runtime }) }));
vi.mock('../store/profile.ts', async (original) => {
  const real = await original<typeof import('../store/profile.ts')>();
  return { ...real, useProfile: (pick: (s: unknown) => unknown) => real.useProfile((s) => pick({ ...s, profile: mocks.profile, snapshot: mocks.snapshot ?? profileSnapshot(mocks.profile as 'desktop') })) };
});

const chosen = (id: string | null) => {
  mocks.species = id === null ? null : ({ chosen: id, species: [{ id: 'fox', name: 'Fox' }] } as unknown as SpeciesSnapshot);
};
const render = () => renderToStaticMarkup(<MemoryRouter><AppNav /></MemoryRouter>);

beforeEach(() => {
  mocks.profile = 'desktop';
  chosen('fox');
  mocks.runtime = {};
  mocks.snapshot = null;
});

it.each([
  ['a non-streamer', factsSnapshot({ streamerSetUp: false, streamingNow: false }), false],
  ['a set-up streamer, streaming off', factsSnapshot({ streamerSetUp: true, streamingNow: false }), true],
  ['a set-up streamer, streaming on', factsSnapshot({ streamerSetUp: true, streamingNow: true }), true],
])('the Streamer entry shows only once streamer is set up (%s)', (_who, snapshot, shown) => {
  mocks.snapshot = snapshot;
  expect(/>Streamer</.test(render())).toBe(shown);
});

it.each(['desktop', 'streamer', null])('shows the companion for every profile, not only a streamer (profile %j)', (profile) => {
  mocks.profile = profile;
  expect(render()).toContain('data-kit="companion-presence"');
});

it('is asleep while no persona runs and awake once one does, in plain words with no on-air wording', () => {
  const asleep = render();
  expect(asleep).toContain('data-presence="asleep"');
  expect(asleep).toContain('darkfox-resting.webp');
  expect(asleep).toContain('>Asleep<');
  mocks.runtime = { tovar: { state: 'running' } };
  const awake = render();
  expect(awake).toContain('data-presence="awake"');
  expect(awake).toContain('darkfox-hero.webp');
  expect(awake).toContain('>Awake<');
  for (const html of [asleep, awake]) expect(html).not.toMatch(/on air|off air/i);
});

it('waits while the daemon has not said which companion, and gives an unknown one the placeholder', () => {
  chosen(null);
  expect(render()).not.toContain('data-kit="companion-presence"');
  chosen('newcomer');
  const html = render();
  expect(html).toContain('data-kit="companion-presence"');
  expect(html).toContain('data-placeholder="true"');
});

it.each([
  ['a non-streamer', factsSnapshot({ streamerSetUp: false, streamingNow: false }), false],
  ['a set-up streamer', factsSnapshot({ streamerSetUp: true, streamingNow: false }), true],
])('the tagline says "stream" only to a streamer (%s)', (_who, snapshot, streamer) => {
  mocks.snapshot = snapshot;
  const html = render();
  expect(html.includes('>AI co-hosts for your stream<')).toBe(streamer);
  expect(html.includes('>Your AI companion<')).toBe(!streamer);
});
