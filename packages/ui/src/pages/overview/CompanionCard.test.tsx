/** The Overview's "Your companion" picture: the same rule as the side rail, so the two always agree. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { CompanionCard } from './CompanionCard.tsx';
import { AppNav } from '../../shell/AppNav.tsx';
import { factsSnapshot, profileSnapshot } from '../../shell/moduleSnapshot.fixture.ts';
import type { PersonaRuntimeState } from '../../api/events.ts';
import type { SpeciesSnapshot } from '../../api/species.ts';
import type { PersonaConfig } from '@nakama/contracts/personas';

// A store read during renderToStaticMarkup is its initial state, so the ones the card and the rail read are served from here.
const mocks = vi.hoisted(() => ({ species: null as unknown, runtime: {} as Record<string, unknown>, personas: {} as Record<string, unknown>, defaultPersona: undefined as string | null | undefined, setUp: false }));
vi.mock('../personas/defaultPersona.ts', () => ({ useDefaultPersona: () => ({ id: mocks.defaultPersona, pending: false, error: null, make: async () => undefined }) }));
vi.mock('../../store/species.ts', () => {
  const useSpecies = Object.assign((pick: (s: unknown) => unknown) => pick({ snapshot: mocks.species }), { getState: () => ({ snapshot: mocks.species, load: async () => undefined }) });
  return { useSpecies };
});
vi.mock('../../store/runtime.ts', () => ({ useRuntime: (pick: (s: unknown) => unknown) => pick({ byId: mocks.runtime }) }));
vi.mock('../../store/personas.ts', () => ({ usePersonas: (pick: (s: unknown) => unknown) => pick(mocks.personas) }));
vi.mock('../../store/profile.ts', async (original) => {
  const real = await original<typeof import('../../store/profile.ts')>();
  return { ...real, useProfile: (pick: (s: unknown) => unknown) => real.useProfile((s) => pick({ ...s, profile: 'desktop', snapshot: mocks.setUp ? factsSnapshot({ streamerSetUp: true, streamingNow: false }) : profileSnapshot('desktop') })) };
});

const chosen = (id: string | null) => {
  mocks.species = id === null ? null : ({ chosen: id, species: [{ id: 'fox', name: 'Fox' }, { id: 'dragon', name: 'Dragon' }] } as unknown as SpeciesSnapshot);
};
const persona = { id: 'tovar', name: 'tovar', displayName: 'Tovar', enabled: true } as unknown as PersonaConfig;
const running = (state: PersonaRuntimeState | null) => { mocks.runtime = state ? { tovar: { state } } : {}; };
const personas = (list: PersonaConfig[]) => {
  mocks.personas = { order: list.map((p) => p.id), byId: Object.fromEntries(list.map((p) => [p.id, p])), loading: false, error: null, refresh: async () => undefined, update: async () => persona };
};
const card = (connected = true) => renderToStaticMarkup(<MemoryRouter><CompanionCard connected={connected} className="" /></MemoryRouter>);
const nav = () => renderToStaticMarkup(<MemoryRouter><AppNav /></MemoryRouter>);
/** What a rendered picture says: its presence and the image it draws (or the placeholder). */
const picture = (html: string) => ({
  presence: /data-presence="(\w+)"/.exec(html)?.[1],
  image: /assets\/companions\/([\w-]+\.webp)/.exec(html)?.[1] ?? (html.includes('data-placeholder="true"') ? 'placeholder' : undefined),
});

beforeEach(() => {
  chosen('dragon');
  running(null);
  personas([persona]);
  mocks.defaultPersona = undefined;
  mocks.setUp = false;
});

describe('the Overview companion card picture', () => {
  it('is the chosen companion asleep while it is stopped, and awake once it runs', () => {
    for (const state of [null, 'stopped', 'spawning', 'error'] as const) {
      running(state);
      expect(picture(card()), String(state)).toEqual({ presence: 'asleep', image: 'dragon-upgraded-resting.webp' });
    }
    running('running');
    const html = card();
    expect(picture(html)).toEqual({ presence: 'awake', image: 'dragon-upgraded-hero.webp' });
    expect(html).toContain('>Awake<');
    expect(html).not.toMatch(/on air|off air/i);
  });

  it('agrees with the side rail in every state', () => {
    for (const id of ['dragon', 'fox', 'newcomer']) {
      chosen(id);
      for (const state of [null, 'running'] as const) {
        running(state);
        expect(picture(card()), `${id} ${state}`).toEqual(picture(nav()));
      }
    }
  });

  it('gives an unknown companion the placeholder, and waits while the daemon is away', () => {
    chosen('newcomer');
    expect(picture(card()).image).toBe('placeholder');
    personas([]);
    chosen(null);
    expect(card(false)).toContain('Waiting for Nakama');
  });
});

describe('under the companion', () => {
  it('offers "Open chat" (the companion\'s CLI page) for everyone, and no streaming switch for a non-streamer', () => {
    const html = card();
    expect(html).toContain('data-companion-doors');
    expect(html).toContain('>Open chat</button>');
    expect(html).not.toContain('Open stream chat');
    expect(html).not.toContain('data-stream-mode');
  });

  it('offers nothing under it while there is no persona', () => {
    personas([]);
    expect(card()).not.toContain('data-companion-doors');
  });
});

describe('Start starts the default persona', () => {
  const named = (id: string) => ({ id, name: id, displayName: id[0]!.toUpperCase() + id.slice(1), enabled: false }) as unknown as PersonaConfig;
  const held = (html: string) => /aria-checked="true"[^>]*>([^<]+)</.exec(html)?.[1];

  it('with several personas, holds the default and its Start names it', () => {
    personas([named('tovar'), named('brisa'), named('marlo')]);
    mocks.defaultPersona = 'brisa';
    const html = card();
    expect(held(html)).toBe('Brisa');
    expect(html).toContain('aria-label="Start Brisa"');
  });

  it('with none marked, holds the first one made (the daemon\'s answer)', () => {
    personas([named('tovar'), named('brisa')]);
    mocks.defaultPersona = 'tovar';
    expect(card()).toContain('aria-label="Start Tovar"');
  });
});

describe('no stream words for a non-streamer', () => {
  it('the subtitle reads for everyone, and names the stream only to a streamer', () => {
    const plain = card();
    expect(plain).toContain('Choose a persona and start your AI companion.');
    expect(plain).not.toMatch(/for the stream/i);
    mocks.setUp = true;
    expect(card()).toContain('Choose a persona and start your AI companion for the stream.');
  });
});
