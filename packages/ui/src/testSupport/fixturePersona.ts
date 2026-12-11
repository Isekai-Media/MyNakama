/**
 * The one test persona of the ui tests (2026-12-07, "Nakama ships no starter persona"). Nakama ships no
 * persona: the user makes their own in the first run. Tests that need a persona use this one, with an original
 * name, and it lives in test code only (never in `personas/`, never bundled). The daemon has its twin in
 * `packages/daemon/src/testSupport/fixturePersona.ts`.
 */

/** The main test persona: a multi-word name whose first word has five letters, heard-as ending in a y sound. */
export const FIXTURE_PERSONA = {
  id: 'tovar',
  name: 'Tovar',
  displayName: 'Tovar Quillon',
  heardAs: ['Tovy'],
} as const;

/** The second test persona, for the cases that need two. */
export const SECOND_FIXTURE_PERSONA = {
  id: 'brisa',
  name: 'Brisa',
  displayName: 'Brisa Vantell',
} as const;
