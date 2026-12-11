/** The one companion-picture rule: the chosen companion, asleep until a persona runs, awake once one does. */
import { describe, expect, it } from 'vitest';
import type { SpeciesSnapshot } from '../api/species.ts';
import type { PersonaRuntimeState } from '../api/events.ts';
import { companionPicture } from './useCompanionPicture.ts';

const species = (chosen: string | null): SpeciesSnapshot => ({
  chosen,
  species: [{ id: 'fox', name: 'Fox' }, { id: 'dragon', name: 'Dragon' }],
} as unknown as SpeciesSnapshot);
const runtime = (...states: PersonaRuntimeState[]) => Object.fromEntries(states.map((state, i) => [`p${i}`, { state }]));

describe('companionPicture', () => {
  it('follows the daemon running state: awake only while a persona is running', () => {
    expect(companionPicture(species('fox'), runtime('running')).awake).toBe(true);
    expect(companionPicture(species('fox'), runtime('stopped', 'running')).awake).toBe(true);
    for (const state of ['stopped', 'spawning', 'error'] as const) expect(companionPicture(species('fox'), runtime(state)).awake, state).toBe(false);
    expect(companionPicture(species('fox'), {}).awake).toBe(false);
  });

  it('shows the chosen companion with its listed name', () => {
    expect(companionPicture(species('dragon'), {})).toEqual({ companion: 'dragon', name: 'Dragon', awake: false });
  });

  it('keeps an unknown companion by id with no name (the art map gives it the placeholder), and waits for the daemon', () => {
    expect(companionPicture(species('newcomer'), runtime('running'))).toEqual({ companion: 'newcomer', name: undefined, awake: true });
    expect(companionPicture(null, {})).toEqual({ companion: null, name: undefined, awake: false });
  });
});
