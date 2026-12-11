/** Confirm's checklist (Nakama ships no starter persona): the same rows as the persona page, from the one
 *  definition, on what the flow knows before the save. The brain is judged only once it is known none was found. */
import { expect, it, vi } from 'vitest';
vi.mock('../../PersonaEditor.tsx', () => ({ PersonaVoiceField: () => null }));
vi.mock('../MemoryFields.tsx', () => ({ MemoryLocation: () => null, PersonaMemoryQuestions: () => null }));
import { startDraft, withName, withPersonality } from './draft.ts';
import { draftReadiness, NO_BRAIN_FOUND } from './stepFields.tsx';

const COOLDOWNS = { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 };
const FACTS = { brainsFound: true, voiceInstalled: false, streamer: false };
const states = (r: ReturnType<typeof draftReadiness>) => r.rows.map((row) => [row.id, row.state]);

it('a draft with a name and a personality, on a PC with a brain, is ready', () => {
  const draft = withPersonality(withName(startDraft(COOLDOWNS), 'Tovar'), 'Dry and warm.');
  const r = draftReadiness(draft, FACTS);
  expect(states(r)).toEqual([['name', 'ok'], ['brain', 'ok'], ['personality', 'ok']]);
  expect(r.ready).toBe(true);
});

it('no name and no personality are missing; with no brain found the brain row says so', () => {
  const r = draftReadiness(startDraft(COOLDOWNS), { ...FACTS, brainsFound: false });
  expect(states(r)).toEqual([['name', 'missing'], ['brain', 'missing'], ['personality', 'missing']]);
  expect(r.rows[1]!.detail).toBe(NO_BRAIN_FOUND);
});

it('while the brains are still being read the brain is not judged; voice and the reply action follow the facts', () => {
  const draft = withPersonality(withName(startDraft(COOLDOWNS), 'Tovar'), 'Dry.');
  const r = draftReadiness(draft, { brainsFound: null, voiceInstalled: true, streamer: true });
  expect(states(r)).toEqual([['name', 'ok'], ['brain', 'ok'], ['personality', 'ok'], ['voice', 'recommended'], ['replyAction', 'ok']]);
  // Left blank in the flow, the action is the one the daemon names on create.
  expect(r.rows[4]!.detail).toBe('Streamer.bot posts its replies through the action "Tovar Reply".');
});
