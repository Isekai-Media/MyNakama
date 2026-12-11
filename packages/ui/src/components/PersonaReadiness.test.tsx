/** The checklist of what a persona needs to work (Nakama ships no starter persona): drawn from the one
 *  definition, a missing row blocks, a recommended one is a note, and an answer that is not a checklist draws nothing. */
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultPersonaConfig, personaReadiness, type PersonaReadiness } from '@nakama/contracts/personas';
import { FIXTURE_PERSONA } from '../testSupport/fixturePersona.ts';
import { isReadiness, PersonaReadinessList, readinessItems, readinessSummary } from './PersonaReadiness.tsx';

const READY: PersonaReadiness = { personaId: 'tovar', ready: true, rows: [
  { id: 'name', state: 'ok', label: 'Name', detail: 'Called Tovar.' },
  { id: 'voice', state: 'recommended', label: 'Voice', detail: 'Pick a voice, or it speaks in the default one.' },
] };
const MISSING: PersonaReadiness = { personaId: 'tovar', ready: false, rows: [
  { id: 'brain', state: 'missing', label: 'Brain', detail: 'No supported AI CLI was found.' },
  { id: 'personality', state: 'missing', label: 'Personality', detail: 'Write a few lines about who it is and how it talks.' },
] };

it('ok rows are ok, missing rows block, recommended rows are a note', () => {
  expect(readinessItems(READY).map((i) => i.state)).toEqual(['ok', 'attention']);
  expect(readinessItems(MISSING).map((i) => i.state)).toEqual(['blocked', 'blocked']);
});

it('the line above the rows says all there, or names what is missing', () => {
  expect(readinessSummary(READY)).toBe('It has everything it needs to work.');
  expect(readinessSummary(MISSING)).toBe('Still missing: Brain, Personality.');
});

it('the list draws its title, its summary and every row with its detail', () => {
  const html = renderToStaticMarkup(<PersonaReadinessList readiness={MISSING} />);
  expect(html).toContain('What it needs to work');
  expect(html).toContain('Still missing: Brain, Personality.');
  expect(html).toContain('No supported AI CLI was found.');
});

it('only a checklist-shaped answer is drawn', () => {
  expect(isReadiness(READY)).toBe(true);
  expect(isReadiness(null)).toBe(false);
  expect(isReadiness({ error: 'not_found' })).toBe(false);
});

// Rider R2 (the read of B1's shots, 2026-12-07; ruling: "the voice option" when the voice stack is installed): the
// same persona draws no Voice row with no engine, and once the engine is installed the row is drawn and counted.
it('the Voice row is drawn only once the voice engine is installed, and then it is one of the rows', () => {
  const persona = defaultPersonaConfig(FIXTURE_PERSONA.id, FIXTURE_PERSONA.name, { cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 20 } });
  const facts = { personality: true, brainRefusal: null, streamer: false };
  const drawn = (voiceInstalled: boolean) => renderToStaticMarkup(<PersonaReadinessList readiness={personaReadiness(persona, { ...facts, voiceInstalled })} />);
  const rows = (html: string) => html.match(/<li /g)?.length ?? 0;

  const without = drawn(false);
  expect(without).not.toContain('>Voice<');
  expect(rows(without)).toBe(3);
  expect(without).toContain('>Ready<');

  const withEngine = drawn(true);
  expect(withEngine).toContain('>Voice<');
  expect(rows(withEngine)).toBe(4);
  expect(withEngine).toContain('Ready, with notes'); // a voice not yet picked is a note, never a blocker
  persona.avatar.voice.voiceId = 'azelma';
  const picked = drawn(true);
  expect(rows(picked)).toBe(4);
  expect(picked).toContain('It speaks in the voice you picked.');
  expect(picked).toContain('>Ready<');
});
